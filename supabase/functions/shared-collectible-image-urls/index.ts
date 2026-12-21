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

    // Determine the marketplace exception before signing. Service-role signing
    // is used only for paths confirmed to belong to a currently visible listing.
    const marketPaths = await getCurrentlyListedImagePaths(serviceClient, paths);
    const userPaths = paths.filter((path) => !marketPaths.has(path));

    const freshlySigned = new Map<string, string>();

    if (userPaths.length > 0) {
      const { data: userSignedData, error: userSigningError } = await userClient.storage
        .from(BUCKET)
        .createSignedUrls(userPaths, SIGNED_URL_TTL_SECONDS);

      if (userSigningError) {
        // A failure in the user's private paths must not block a verified
        // marketplace image from being returned.
        console.warn("Storage user authorization/signing failed:", userSigningError.message);
      }

      (Array.isArray(userSignedData) ? userSignedData : []).forEach((item: any, index: number) => {
        const path = item?.path || userPaths[index];
        if (path && item?.signedUrl && !item?.error) freshlySigned.set(path, item.signedUrl);
      });
    }

    if (marketPaths.size > 0) {
      const marketPathList = [...marketPaths];
      const { data: marketSignedData, error: marketSigningError } = await serviceClient.storage
        .from(BUCKET)
        .createSignedUrls(marketPathList, MARKET_SIGNED_URL_TTL_SECONDS);

      if (marketSigningError) {
        console.warn("Storage marketplace image signing failed:", marketSigningError.message);
      }

      (Array.isArray(marketSignedData) ? marketSignedData : []).forEach((item: any, index: number) => {
        const path = item?.path || marketPathList[index];
        if (path && item?.signedUrl && !item?.error) freshlySigned.set(path, item.signedUrl);
      });
    }

    const authorizedPaths = paths.filter((path) => freshlySigned.has(path));
    if (authorizedPaths.length === 0) return jsonResponse({ urls: [] });

    // Card images share one signed URL across users, but each caller must first
    // pass their own Storage RLS check above. A signed URL is a bearer credential:
    // anyone who obtains it can use it, and CDN-cached bytes may remain available
    // beyond token expiry. This is an explicit cache-reuse tradeoff, not permanent
    // per-request ownership enforcement.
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
    const rowsToUpsert = [];

    for (const path of authorizedPaths) {
      const freshlySignedUrl = freshlySigned.get(path);
      if (!freshlySignedUrl) continue;

      const cacheScope = scopeForPath(path);
      const cacheKey = `${path}:${cacheScope}`;
      const cached = cacheByKey.get(cacheKey) as any;
      const cachedExpiry = cached?.expires_at ? Date.parse(cached.expires_at) : 0;
      const forceRefresh = forceRefreshPaths.has(path);

      const pathRefreshBefore = now + (marketPaths.has(path) ? 60_000 : REFRESH_BEFORE_MS);
      if (!forceRefresh && cached?.signed_url && cachedExpiry > pathRefreshBefore) {
        output.push({
          path,
          signedUrl: cached.signed_url,
          expiresAt: cached.expires_at
        });
        continue;
      }

      const ttlSeconds = marketPaths.has(path)
        ? MARKET_SIGNED_URL_TTL_SECONDS
        : SIGNED_URL_TTL_SECONDS;
      const expiresAt = new Date(now + (ttlSeconds - 60) * 1000).toISOString();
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
