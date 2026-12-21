import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "collectible-cards";
const CACHE_TABLE = "collectible_asset_signed_url_cache";
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const REFRESH_BEFORE_MS = 5 * 60 * 1000;
const MAX_PATHS = 300;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store, private"
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function isSafeAssetPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return false;
  if (value.startsWith("/") || value.includes("\\") || value.split("/").includes("..")) return false;
  return /^[A-Za-z0-9._/-]+$/.test(value) && /\.(?:webp|avif|jpe?g|png)$/i.test(value);
}

function getSourceAssetPath(path: string): string {
  if (path.startsWith("medium/") || path.startsWith("thumbs/")) {
    return path.slice(path.indexOf("/") + 1);
  }
  return path;
}

// These folders are readable by every authenticated user under the current
// Storage RLS policy. All other card assets remain user-scoped unless they are
// the single currently featured card explicitly exposed by latest_special_find.
function isAlwaysSharedAssetPath(path: string): boolean {
  const sourcePath = getSourceAssetPath(path);
  return sourcePath.startsWith("pack/") || sourcePath.startsWith("fighter/");
}

function isSharedAssetPath(path: string, latestSpecialPath: string): boolean {
  const sourcePath = getSourceAssetPath(path);
  return isAlwaysSharedAssetPath(path) || Boolean(latestSpecialPath && sourcePath === latestSpecialPath);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "Metodo non supportato." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");

  if (!supabaseUrl || !anonKey || !serviceRoleKey || !authorization) {
    return jsonResponse({ ok: false, error: "Configurazione di autenticazione non disponibile." }, 500);
  }

  try {
    const body = await request.json();
    if (!Array.isArray(body?.paths) || body.paths.length === 0 || body.paths.length > MAX_PATHS) {
      return jsonResponse({ ok: false, error: "Elenco immagini non valido." }, 400);
    }

    const paths = [...new Set(body.paths.filter(isSafeAssetPath))];
    if (paths.length === 0) {
      return jsonResponse({ urls: [] });
    }

    const requestedForceRefresh = Array.isArray(body?.forceRefreshPaths)
      ? new Set(body.forceRefreshPaths.filter(isSafeAssetPath))
      : new Set<string>();
    const forceRefreshPaths = new Set([...requestedForceRefresh].filter((path) => paths.includes(path)));

    // This client carries the caller's JWT. createSignedUrls therefore applies
    // the existing Storage RLS policies before any shared token is returned.
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user?.id) {
      return jsonResponse({ ok: false, error: "Sessione non valida. Accedi di nuovo." }, 401);
    }

    const { data: signedData, error: signingError } = await userClient.storage
      .from(BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);

    if (signingError) {
      console.error("Storage authorization/signing failed:", signingError.message);
      return jsonResponse({ ok: false, error: "Non è stato possibile autorizzare le immagini richieste." }, 403);
    }

    const signedItems = Array.isArray(signedData) ? signedData : [];
    const freshlySigned = new Map<string, string>();
    signedItems.forEach((item: any, index: number) => {
      const path = item?.path || paths[index];
      if (path && item?.signedUrl && !item?.error) freshlySigned.set(path, item.signedUrl);
    });

    const authorizedPaths = paths.filter((path) => freshlySigned.has(path));
    if (authorizedPaths.length === 0) {
      return jsonResponse({ urls: [] });
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    const sharedCacheScope = "shared";
    const userCacheScope = userData.user.id;
    const { data: cachedRows, error: cacheReadError } = await serviceClient
      .from(CACHE_TABLE)
      .select("asset_path,cache_scope,signed_url,expires_at")
      .in("asset_path", authorizedPaths)
      .in("cache_scope", [sharedCacheScope, userCacheScope]);

    if (cacheReadError) {
      // A cache outage must not block an image that Storage RLS has authorized.
      console.warn("Signed image URL cache read failed:", cacheReadError.message);
    }

    const cacheByKey = new Map(
      (cachedRows || []).map((row: any) => [`${row.asset_path}:${row.cache_scope}`, row])
    );
    const now = Date.now();
    const refreshBefore = now + REFRESH_BEFORE_MS;
    const output = [];
    const rowsToUpsert = [];

    for (const path of authorizedPaths) {
      const freshlySignedUrl = freshlySigned.get(path);
      if (!freshlySignedUrl) continue;

      // Only files in universally readable folders share a CDN token across users.
      // Ownership-protected card art is cached separately for each authenticated user.
      const cacheScope = isAlwaysSharedAssetPath(path) ? sharedCacheScope : userCacheScope;
      const cacheKey = `${path}:${cacheScope}`;
      const cached = cacheByKey.get(cacheKey) as any;
      const cachedExpiry = cached?.expires_at ? Date.parse(cached.expires_at) : 0;
      const forceRefresh = forceRefreshPaths.has(path);

      if (!forceRefresh && cached?.signed_url && cachedExpiry > refreshBefore) {
        output.push({
          path,
          signedUrl: cached.signed_url,
          expiresAt: cached.expires_at
        });
        continue;
      }

      const expiresAt = new Date(now + (SIGNED_URL_TTL_SECONDS - 60) * 1000).toISOString();
      output.push({ path, signedUrl: freshlySignedUrl, expiresAt });
      rowsToUpsert.push({
        asset_path: path,
        cache_scope: cacheScope,
        signed_url: freshlySignedUrl,
        expires_at: expiresAt,
        updated_at: new Date(now).toISOString()
      });
    }

    if (rowsToUpsert.length && !cacheReadError) {
      const { error: cacheWriteError } = await serviceClient
        .from(CACHE_TABLE)
        .upsert(rowsToUpsert, { onConflict: "asset_path,cache_scope" });
      if (cacheWriteError) {
        console.warn("Signed image URL cache write failed:", cacheWriteError.message);
      }
    }

    return jsonResponse({ urls: output });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    console.error("Shared image URL function failed:", message);
    return jsonResponse({ ok: false, error: "Servizio temporaneamente non disponibile." }, 500);
  }
});
