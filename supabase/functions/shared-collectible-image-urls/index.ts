import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "collectible-cards";
const CACHE_TABLE = "collectible_asset_signed_url_cache";
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const MARKET_SIGNED_URL_TTL_SECONDS = 10 * 60;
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
  if (value.startsWith("/") || value.includes(String.fromCharCode(92)) || value.split("/").includes("..")) {
    return false;
  }
  const lowerPath = value.toLowerCase();
  const supportedExtension = [".webp", ".avif", ".jpg", ".jpeg", ".png"]
    .some((extension) => lowerPath.endsWith(extension));
  return /^[A-Za-z0-9._/-]+$/.test(value) && supportedExtension;
}

// These folders have a blanket authenticated-user read policy in Storage.
function isAlwaysSharedAssetPath(path: string): boolean {
  return path.startsWith("pack/") || path.startsWith("fighter/");
}

function getOriginalCardPath(path: string): string {
  if (path.startsWith("medium/")) return path.slice("medium/".length);
  if (path.startsWith("thumbs/")) return path.slice("thumbs/".length);
  return path;
}

/**
 * Storage list uses the caller's SELECT policies on storage.objects. Group paths
 * by folder so we can authorize a batch without minting a fresh signed URL for
 * every user on every cache hit. Listing errors are returned separately so the
 * caller can safely fall back to createSignedUrls for those paths.
 */
async function getRlsAuthorizedPaths(
  userClient: any,
  requestedPaths: string[]
): Promise<{ authorizedPaths: Set<string>; fallbackPaths: Set<string> }> {
  const pathsByFolder = new Map<string, Array<{ path: string; fileName: string }>>();

  for (const path of requestedPaths) {
    const separator = path.lastIndexOf("/");
    const folder = separator >= 0 ? path.slice(0, separator) : "";
    const fileName = separator >= 0 ? path.slice(separator + 1) : path;
    const entries = pathsByFolder.get(folder) || [];
    entries.push({ path, fileName });
    pathsByFolder.set(folder, entries);
  }

  const folderResults = await Promise.all(
    [...pathsByFolder.entries()].map(async ([folder, entries]) => {
      const visibleNames = new Set<string>();
      let offset = 0;

      while (true) {
        const { data, error } = await userClient.storage.from(BUCKET).list(folder, {
          limit: 1000,
          offset,
          sortBy: { column: "name", order: "asc" }
        });

        if (error) {
          console.warn("Storage RLS listing failed for folder:", folder, error.message);
          return { entries, visibleNames, failed: true };
        }

        const page = Array.isArray(data) ? data : [];
        page.forEach((item: any) => {
          // Folder entries have no object id. Only exact file objects authorize a path.
          if (item?.id && typeof item.name === "string") visibleNames.add(item.name);
        });

        if (entries.every((entry) => visibleNames.has(entry.fileName)) || page.length < 1000) {
          break;
        }
        offset += page.length;
      }

      return { entries, visibleNames, failed: false };
    })
  );

  const authorizedPaths = new Set<string>();
  const fallbackPaths = new Set<string>();

  for (const result of folderResults) {
    for (const entry of result.entries) {
      if (result.failed) fallbackPaths.add(entry.path);
      else if (result.visibleNames.has(entry.fileName)) authorizedPaths.add(entry.path);
    }
  }

  return { authorizedPaths, fallbackPaths };
}

/**
 * Market images are visible to every signed-in player in the public Bacheca.
 * We deliberately grant this narrow exception only while the matching card
 * is part of an active auction or active trade listing. Other card images
 * must still pass the caller's existing Storage RLS policies.
 */
async function getCurrentlyListedImagePaths(serviceClient: any, requestedPaths: string[]): Promise<Set<string>> {
  const originalPaths = [...new Set(
    requestedPaths
      .filter((path) => !isAlwaysSharedAssetPath(path))
      .map(getOriginalCardPath)
  )];
  if (originalPaths.length === 0) return new Set<string>();

  const { data: cards, error: cardsError } = await serviceClient
    .from("collectible_cards")
    .select("id,storage_path")
    .in("storage_path", originalPaths);

  if (cardsError || !cards?.length) {
    if (cardsError) console.warn("Could not verify listed card images:", cardsError.message);
    return new Set<string>();
  }

  const cardIdByOriginalPath = new Map<string, string>(
    cards.filter((card: any) => card.id && card.storage_path)
      .map((card: any) => [String(card.storage_path), String(card.id)] as [string, string])
  );
  const cardIds: string[] = [...new Set<string>([...cardIdByOriginalPath.values()])];
  if (cardIds.length === 0) return new Set<string>();

  const nowIso = new Date().toISOString();
  const [auctionResult, tradeResult] = await Promise.all([
    serviceClient
      .from("collectible_auctions")
      .select("card_id")
      .in("card_id", cardIds)
      .eq("status", "active")
      .gt("ends_at", nowIso),
    serviceClient
      .from("collectible_trade_listings")
      .select("card_id")
      .in("card_id", cardIds)
      .eq("status", "active")
  ]);

  if (auctionResult.error) {
    console.warn("Could not verify active auctions for card images:", auctionResult.error.message);
  }
  if (tradeResult.error) {
    console.warn("Could not verify active trade listings for card images:", tradeResult.error.message);
  }

  const listedCardIds = new Set<string>([
    ...(auctionResult.data || []).map((row: any) => row.card_id),
    ...(tradeResult.data || []).map((row: any) => row.card_id)
  ]);

  const listedOriginalPaths = new Set<string>();
  for (const [path, cardId] of cardIdByOriginalPath.entries()) {
    if (listedCardIds.has(cardId)) listedOriginalPaths.add(path);
  }

  return new Set(
    requestedPaths.filter((path) => listedOriginalPaths.has(getOriginalCardPath(path)))
  );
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

    const rawPaths = body.paths as unknown[];
    const paths: string[] = [...new Set(rawPaths.filter(isSafeAssetPath))];
    if (paths.length === 0) return jsonResponse({ urls: [] });

    const rawForceRefreshPaths = Array.isArray(body?.forceRefreshPaths)
      ? body.forceRefreshPaths as unknown[]
      : [];
    const requestedForceRefresh = new Set<string>(rawForceRefreshPaths.filter(isSafeAssetPath));
    const forceRefreshPaths = new Set<string>(
      [...requestedForceRefresh].filter((path: string) => paths.includes(path))
    );

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user?.id) {
      return jsonResponse({ ok: false, error: "Sessione non valida. Accedi di nuovo." }, 401);
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    // Marketplace paths are authorized by an active listing; all other paths
    // are checked against the caller's Storage SELECT/RLS policies via list().
    const marketPaths = await getCurrentlyListedImagePaths(serviceClient, paths);
    const userPaths = paths.filter((path) => !marketPaths.has(path));
    const rlsResult = await getRlsAuthorizedPaths(userClient, userPaths);
    const authorizedUserPaths = new Set<string>(rlsResult.authorizedPaths);

    // Fallback only if Storage listing itself fails. createSignedUrls still
    // applies the caller's RLS policies, but a normal cache hit does not mint
    // an otherwise-unused per-user signed URL.
    if (rlsResult.fallbackPaths.size > 0) {
      const fallbackPaths = [...rlsResult.fallbackPaths];
      const { data: fallbackData, error: fallbackError } = await userClient.storage
        .from(BUCKET)
        .createSignedUrls(fallbackPaths, SIGNED_URL_TTL_SECONDS);

      if (fallbackError) {
        console.warn("Storage RLS signing fallback failed:", fallbackError.message);
      }

      (Array.isArray(fallbackData) ? fallbackData : []).forEach((item: any, index: number) => {
        const fallbackPath = item?.path || fallbackPaths[index];
        if (fallbackPath && item?.signedUrl && !item?.error) {
          authorizedUserPaths.add(fallbackPath);
        }
      });
    }

    const authorizedPaths = paths.filter(
      (path) => marketPaths.has(path) || authorizedUserPaths.has(path)
    );
    if (authorizedPaths.length === 0) return jsonResponse({ urls: [] });

    // Each private card image has one shared URL after the caller passes RLS.
    // URLs are bearer credentials; anyone who obtains one can use it, and
    // CDN-cached bytes may remain available beyond token expiry.
    const sharedCacheScope = "shared";
    const marketCacheScope = "market";
    const scopeForPath = (path: string) =>
      marketPaths.has(path) ? marketCacheScope : sharedCacheScope;

    const { data: cachedRows, error: cacheReadError } = await serviceClient
      .from(CACHE_TABLE)
      .select("asset_path,cache_scope,signed_url,expires_at")
      .in("asset_path", authorizedPaths)
      .in("cache_scope", [sharedCacheScope, marketCacheScope]);

    if (cacheReadError) {
      // A cache outage must not block an image already authorized above.
      console.warn("Signed image URL cache read failed:", cacheReadError.message);
    }

    const cacheByKey = new Map(
      (cachedRows || []).map((row: any) => [`${row.asset_path}:${row.cache_scope}`, row])
    );
    const now = Date.now();
    const output = [];
    const rowsToUpsert: Array<{
      asset_path: string;
      cache_scope: string;
      signed_url: string;
      expires_at: string;
      updated_at: string;
    }> = [];
    const sharedPathsToSign = [];
    const marketPathsToSign = [];

    for (const path of authorizedPaths) {
      const cacheScope = scopeForPath(path);
      const cacheKey = `${path}:${cacheScope}`;
      const cached = cacheByKey.get(cacheKey) as any;
      const cachedExpiry = cached?.expires_at ? Date.parse(cached.expires_at) : 0;
      const forceRefresh = forceRefreshPaths.has(path);
      const refreshBefore = now + (marketPaths.has(path) ? 60_000 : REFRESH_BEFORE_MS);

      if (!forceRefresh && cached?.signed_url && cachedExpiry > refreshBefore) {
        output.push({
          path,
          signedUrl: cached.signed_url,
          expiresAt: cached.expires_at
        });
      } else if (marketPaths.has(path)) {
        marketPathsToSign.push(path);
      } else {
        sharedPathsToSign.push(path);
      }
    }

    async function signAndStore(
      pathsToSign: string[],
      ttlSeconds: number,
      cacheScope: string
    ): Promise<Set<string>> {
      const signedPaths = new Set<string>();
      if (pathsToSign.length === 0) return signedPaths;

      const { data, error } = await serviceClient.storage
        .from(BUCKET)
        .createSignedUrls(pathsToSign, ttlSeconds);

      if (error) {
        console.warn("Service-role image signing failed:", error.message);
        return signedPaths;
      }

      (Array.isArray(data) ? data : []).forEach((item: any, index: number) => {
        const signedPath = item?.path || pathsToSign[index];
        if (!signedPath || !item?.signedUrl || item?.error) return;

        signedPaths.add(signedPath);
        const expiresAt = new Date(now + (ttlSeconds - 60) * 1000).toISOString();
        output.push({ path: signedPath, signedUrl: item.signedUrl, expiresAt });

        if (!cacheReadError) {
          rowsToUpsert.push({
            asset_path: signedPath,
            cache_scope: cacheScope,
            signed_url: item.signedUrl,
            expires_at: expiresAt,
            updated_at: new Date(now).toISOString()
          });
        }
      });

      return signedPaths;
    }

    const [signedSharedPaths] = await Promise.all([
      signAndStore(sharedPathsToSign, SIGNED_URL_TTL_SECONDS, sharedCacheScope),
      signAndStore(marketPathsToSign, MARKET_SIGNED_URL_TTL_SECONDS, marketCacheScope)
    ]);

    // If privileged signing is temporarily unavailable, fall back to a
    // caller-authorized token for private assets. It will still be cached in
    // the shared scope only after the caller passed RLS, when DB cache is healthy.
    const unsignedSharedPaths = sharedPathsToSign.filter((path) => !signedSharedPaths.has(path));
    if (unsignedSharedPaths.length > 0) {
      const { data: fallbackData, error: fallbackError } = await userClient.storage
        .from(BUCKET)
        .createSignedUrls(unsignedSharedPaths, SIGNED_URL_TTL_SECONDS);

      if (fallbackError) {
        console.warn("Caller-authorized image signing fallback failed:", fallbackError.message);
      }

      (Array.isArray(fallbackData) ? fallbackData : []).forEach((item: any, index: number) => {
        const fallbackPath = item?.path || unsignedSharedPaths[index];
        if (!fallbackPath || !item?.signedUrl || item?.error) return;

        const expiresAt = new Date(now + (SIGNED_URL_TTL_SECONDS - 60) * 1000).toISOString();
        output.push({ path: fallbackPath, signedUrl: item.signedUrl, expiresAt });

        if (!cacheReadError) {
          rowsToUpsert.push({
            asset_path: fallbackPath,
            cache_scope: sharedCacheScope,
            signed_url: item.signedUrl,
            expires_at: expiresAt,
            updated_at: new Date(now).toISOString()
          });
        }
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
