import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "collectible-cards";
const CACHE_TABLE = "collectible_asset_signed_url_cache";
const SIGNED_URL_TTL_SECONDS = 24 * 60 * 60;
const MARKET_SIGNED_URL_TTL_SECONDS = 24 * 60 * 60;
const REFRESH_BEFORE_MS = 5 * 60 * 1000;
const MAX_PATHS = 300;

type InFlightBatchPayload = { status: number; statusText: string; headers: [string, string][]; body: ArrayBuffer };
const inFlightBatches = new Map<string, Promise<InFlightBatchPayload>>();
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "3600",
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
  if (path.startsWith("game-q4/")) return path.slice("game-q4/".length);
  if (path.startsWith("game-q10/")) return path.slice("game-q10/".length);
  if (path.startsWith("game/")) return path.slice("game/".length);
  if (path.startsWith("medium/")) return path.slice("medium/".length);
  if (path.startsWith("thumbs/")) return path.slice("thumbs/".length);
  if (path.startsWith("goat-thumbs/")) return path.slice("goat-thumbs/".length);
  return path;
}

/**
 * Authorize only the exact requested object paths through the caller's
 * Storage RLS policies. Unlike Storage list(), this does not scan and sort
 * every object in each requested folder. Signed URLs are only used as proof
 * of access here; the shared cache is checked after authorization.
 */
type AuthorizedUserImage = { signedUrl: string; expiresAt: string };
type RlsAuthorizationResult = {
  paths: Set<string>;
  signedUrls: Map<string, AuthorizedUserImage>;
};

async function getRlsAuthorizedPaths(
  userClient: any,
  requestedPaths: string[]
): Promise<RlsAuthorizationResult> {
  if (requestedPaths.length === 0) {
    return { paths: new Set<string>(), signedUrls: new Map<string, AuthorizedUserImage>() };
  }

  // Admins already have an explicit Storage policy for every object in this
  // bucket. Resolve that privilege once instead of evaluating Storage RLS.
  const { data: isAdmin, error: adminError } = await userClient.rpc("is_admin");
  if (!adminError && isAdmin === true) {
    return { paths: new Set<string>(requestedPaths), signedUrls: new Map<string, AuthorizedUserImage>() };
  }
  if (adminError) {
    console.warn("Could not verify admin image access; falling back to Storage RLS:", adminError.message);
  }

  // The RLS-authorized URLs are already valid bearer URLs. Reuse these exact
  // URLs for delivery and cache them instead of signing the same paths again
  // with the service role. This removes a second Storage API round-trip for
  // every private image batch while preserving the caller's RLS check.
  const { data, error } = await userClient.storage
    .from(BUCKET)
    .createSignedUrls(requestedPaths, SIGNED_URL_TTL_SECONDS);

  if (error) {
    console.warn("Storage RLS exact-path authorization failed:", error.message);
    return { paths: new Set<string>(), signedUrls: new Map<string, AuthorizedUserImage>() };
  }

  const authorizedPaths = new Set<string>();
  const signedUrls = new Map<string, AuthorizedUserImage>();
  const expiresAt = new Date(Date.now() + (SIGNED_URL_TTL_SECONDS - 60) * 1000).toISOString();
  (Array.isArray(data) ? data : []).forEach((item: any) => {
    if (
      typeof item?.path === "string" &&
      requestedPaths.includes(item.path) &&
      typeof item?.signedUrl === "string" &&
      item.signedUrl.length > 0 &&
      !item?.error
    ) {
      authorizedPaths.add(item.path);
      signedUrls.set(item.path, { signedUrl: item.signedUrl, expiresAt });
    }
  });

  return { paths: authorizedPaths, signedUrls };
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
    const requestStartedAt = performance.now();
    const timings: Record<string, number> = {};
    let stageStartedAt = performance.now();
    const body = await request.json();
    if (!Array.isArray(body?.paths) || body.paths.length === 0 || body.paths.length > MAX_PATHS) {
      return jsonResponse({ ok: false, error: "Elenco immagini non valido." }, 400);
    }

    const accessScope = body?.accessScope === "market" || body?.accessScope === "private"
      ? body.accessScope
      : "auto";
    const requireShared = body?.requireShared === true;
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
    const authorizationToken = authorization.replace(/^Bearer\s+/i, "");
    const authScopeKey = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(authorizationToken)
    ).then((value) => Array.from(new Uint8Array(value)).map((byte) => byte.toString(16).padStart(2, "0")).join(""));
    // verify_jwt=true rejects missing or invalid user JWTs at the Supabase gateway
    // before this handler runs. The caller JWT is still forwarded to PostgREST and
    // Storage below, where maintenance checks and Storage RLS enforce user access.
    // Avoiding auth.getUser() removes an unnecessary Auth network round-trip.
    stageStartedAt = performance.now();

    // Central maintenance gate: user-facing image signing runs with service privileges,
    // so it must independently enforce the same admin-only maintenance switch as RLS.
    const { data: maintenanceAllowed, error: maintenanceError } = await userClient.rpc("nostratopus_access_allowed");
    timings.maintenance_gate_ms = Math.round(performance.now() - stageStartedAt);
    stageStartedAt = performance.now();
    if (maintenanceError || maintenanceAllowed !== true) {
      console.warn(JSON.stringify({ event: "shared_image_url_timing", result: "maintenance_rejected", path_count: paths.length, ...timings }));
      return jsonResponse({
        ok: false,
        error: "NostraTopus è in manutenzione. L'accesso è riservato all'amministratore."
      }, 503);
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    // The access scope is only an optimization hint. Every market path is still
    // checked against an active listing, and every private path is still checked
    // through the caller's Storage RLS policies before a URL can be returned.
    let marketPaths = new Set<string>();
    let authorizedUserPaths = new Set<string>();
    let authorizedUserSignedUrls = new Map<string, AuthorizedUserImage>();
    if (accessScope === "market") {
      marketPaths = await getCurrentlyListedImagePaths(serviceClient, paths);
    } else if (accessScope === "private") {
      const authorization = await getRlsAuthorizedPaths(userClient, paths);
      authorizedUserPaths = authorization.paths;
      authorizedUserSignedUrls = authorization.signedUrls;
    } else {
      const [listedPaths, authorization] = await Promise.all([
        getCurrentlyListedImagePaths(serviceClient, paths),
        getRlsAuthorizedPaths(userClient, paths)
      ]);
      marketPaths = listedPaths;
      authorizedUserPaths = authorization.paths;
      authorizedUserSignedUrls = authorization.signedUrls;
    }

    timings.authorization_ms = Math.round(performance.now() - stageStartedAt);
    stageStartedAt = performance.now();
    const authorizedPaths = paths.filter(
      (path) => marketPaths.has(path) || authorizedUserPaths.has(path)
    );
    if (authorizedPaths.length === 0) {
      console.info(JSON.stringify({ event: "shared_image_url_timing", result: "no_authorized_paths", path_count: paths.length, market_count: marketPaths.size, rls_count: authorizedUserPaths.size, ...timings, total_ms: Math.round(performance.now() - requestStartedAt) }));
      return jsonResponse({ urls: [] });
    }

    // Each private card image has one shared URL after the caller passes RLS.
    // URLs are bearer credentials; anyone who obtains one can use it, and
    // CDN-cached bytes may remain available beyond token expiry.
    const sharedCacheScope = "shared";
    const marketCacheScope = "market";
    const scopeForPath = (path: string) =>
      marketPaths.has(path) ? marketCacheScope : sharedCacheScope;

    // Coalesce only the shared-cache read, privileged signing and cache write
    // for concurrent requests from the same session with identical authorized
    // paths and behavior flags. The maintenance gate and caller-side Storage/RLS
    // checks above still run independently for every invocation; this map is not
    // an authorization cache and never skips those checks.
    const normalizedBatchKey = [...authorizedPaths].sort().join("\n");
    const normalizedMarketKey = [...marketPaths].sort().join("\n");
    const normalizedForceRefreshKey = [...forceRefreshPaths].filter((path) => authorizedPaths.includes(path)).sort().join("\n");
    const cacheBatchKey = [
      authScopeKey,
      accessScope,
      requireShared ? "required" : "optional",
      normalizedBatchKey,
      normalizedMarketKey,
      normalizedForceRefreshKey
    ].join(":");
    const pendingBatch = inFlightBatches.get(cacheBatchKey);
    if (pendingBatch) {
      const payload = await pendingBatch;
      return new Response(payload.body.slice(0), {
        status: payload.status,
        statusText: payload.statusText,
        headers: payload.headers
      });
    }
    const processAuthorizedBatch = async () => {
    const { data: cachedRows, error: cacheReadError } = await serviceClient
      .from(CACHE_TABLE)
      .select("asset_path,cache_scope,signed_url,expires_at")
      .in("asset_path", authorizedPaths)
      .in("cache_scope", [sharedCacheScope, marketCacheScope]);

    timings.cache_read_ms = Math.round(performance.now() - stageStartedAt);
    stageStartedAt = performance.now();
    let cacheHitCount = 0;
    if (cacheReadError) {
      console.warn("Signed image URL cache read failed:", cacheReadError.message);
      if (requireShared) return jsonResponse({ ok: false, error: "Cache condivisa immagini non disponibile." }, 503);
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
        cacheHitCount += 1;
        output.push({
          path,
          signedUrl: cached.signed_url,
          expiresAt: cached.expires_at
        });
      } else if (marketPaths.has(path)) {
        marketPathsToSign.push(path);
      } else {
        const alreadyAuthorizedUrl = authorizedUserSignedUrls.get(path);
        if (alreadyAuthorizedUrl) {
          output.push({
            path,
            signedUrl: alreadyAuthorizedUrl.signedUrl,
            expiresAt: alreadyAuthorizedUrl.expiresAt
          });
          if (!cacheReadError) {
            rowsToUpsert.push({
              asset_path: path,
              cache_scope: sharedCacheScope,
              signed_url: alreadyAuthorizedUrl.signedUrl,
              expires_at: alreadyAuthorizedUrl.expiresAt,
              updated_at: new Date(now).toISOString()
            });
          }
        } else {
          sharedPathsToSign.push(path);
        }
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
        if (requireShared) throw new Error("Firma centralizzata immagini non disponibile.");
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
    if (!requireShared && unsignedSharedPaths.length > 0) {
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

    timings.sign_and_fallback_ms = Math.round(performance.now() - stageStartedAt);
    stageStartedAt = performance.now();
    let canonicalWrittenRows: any[] = [];
    if (rowsToUpsert.length && !cacheReadError) {
      const { data: writtenRows, error: cacheWriteError } = await serviceClient
        .from(CACHE_TABLE)
        .upsert(rowsToUpsert, { onConflict: "asset_path,cache_scope" })
        .select("asset_path,cache_scope,signed_url,expires_at");
      if (cacheWriteError) {
        console.warn("Signed image URL cache write failed:", cacheWriteError.message);
        if (requireShared) return jsonResponse({ ok: false, error: "Impossibile salvare la URL condivisa." }, 503);
      } else {
        canonicalWrittenRows = writtenRows || [];
      }
    }

    if (requireShared) {
      // Warm-cache requests already have the canonical rows from the first SELECT.
      // Only refreshed/missing entries need rows returned from the UPSERT.
      const canonicalByKey = new Map(
        (cachedRows || []).map((row: any) => [`${row.asset_path}:${row.cache_scope}`, row])
      );
      canonicalWrittenRows.forEach((row: any) => {
        canonicalByKey.set(`${row.asset_path}:${row.cache_scope}`, row);
      });
      const canonicalOutput: Array<{ path: string; signedUrl: string; expiresAt: string }> = [];
      for (const path of authorizedPaths) {
        const row = canonicalByKey.get(`${path}:${scopeForPath(path)}`) as any;
        const expiry = row?.expires_at ? Date.parse(row.expires_at) : 0;
        const refreshBefore = Date.now() + (marketPaths.has(path) ? 60_000 : REFRESH_BEFORE_MS);
        if (row?.signed_url && Number.isFinite(expiry) && expiry > refreshBefore) {
          canonicalOutput.push({ path, signedUrl: String(row.signed_url), expiresAt: String(row.expires_at) });
        }
      }
      const missingPathCount = authorizedPaths.length - canonicalOutput.length;
      output.splice(0, output.length, ...canonicalOutput);
      if (missingPathCount > 0) {
        console.info(JSON.stringify({
          event: "shared_image_url_partial_batch",
          authorized_count: authorizedPaths.length,
          available_count: canonicalOutput.length,
          missing_path_count: missingPathCount
        }));
      }
    }

    timings.cache_write_ms = Math.round(performance.now() - stageStartedAt);
    console.info(JSON.stringify({
      event: "shared_image_url_timing",
      result: output.length < authorizedPaths.length ? "partial" : "ok",
      missing_path_count: authorizedPaths.length - output.length,
      access_scope: accessScope,
      path_count: paths.length,
      authorized_count: authorizedPaths.length,
      market_count: marketPaths.size,
      rls_count: authorizedUserPaths.size,
      cache_hit_count: cacheHitCount,
      cache_miss_count: sharedPathsToSign.length + marketPathsToSign.length,
      cache_read_failed: Boolean(cacheReadError),
      ...timings,
      total_ms: Math.round(performance.now() - requestStartedAt)
    }));
    return jsonResponse({ urls: output });
    };

    const batchPromise = processAuthorizedBatch().then(async (response) => ({
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers.entries()],
      body: await response.arrayBuffer()
    }));
    inFlightBatches.set(cacheBatchKey, batchPromise);
    try {
      const payload = await batchPromise;
      return new Response(payload.body.slice(0), {
        status: payload.status,
        statusText: payload.statusText,
        headers: payload.headers
      });
    } finally {
      if (inFlightBatches.get(cacheBatchKey) === batchPromise) {
        inFlightBatches.delete(cacheBatchKey);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    console.error("Shared image URL function failed:", message);
    return jsonResponse({ ok: false, error: "Servizio temporaneamente non disponibile." }, 500);
  }
});
