import { getImageCacheTtlSeconds, isAllowedCollectibleImagePath } from "./cache-utils.js";

const EXPECTED_SUPABASE_ORIGIN = "https://fwnayovvcdqrxtlkpevf.supabase.co";

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, range, if-none-match",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Content-Type-Options": "nosniff"
  };
}
function noStore(body, status = 200, extra = {}) {
  return new Response(body, { status, headers: { ...corsHeaders(), "Cache-Control": "no-store", ...extra } });
}
function getSupabaseOrigin(env) {
  try {
    const configured = new URL(env.SUPABASE_URL || "");
    return configured.origin === EXPECTED_SUPABASE_ORIGIN && configured.pathname === "/" ? configured.origin : "";
  } catch { return ""; }
}

function getEgressGatewayOrigin(env) {
  try {
    const configured = new URL(env.EGRESS_GATEWAY_URL || "");
    if (!["http:", "https:"].includes(configured.protocol) ||
        configured.pathname !== "/" || configured.search || configured.hash) return "";
    return configured.origin;
  } catch {
    return "";
  }
}

const egressReadinessCaches = new Map();

async function isRequestGovernorReady(gatewayOrigin) {
  if (!gatewayOrigin) return false;
  const ttlMs = 30_000;
  let cache = egressReadinessCaches.get(gatewayOrigin);
  if (!cache) {
    cache = { checkedAt: 0, ready: false, pending: null };
    egressReadinessCaches.set(gatewayOrigin, cache);
  }
  if (Date.now() - cache.checkedAt < ttlMs) return cache.ready;
  if (cache.pending) return cache.pending;

  cache.pending = (async () => {
    try {
      const healthRequest = new Request(new URL("/healthz", gatewayOrigin), {
        method: "GET",
        headers: { Accept: "application/json" },
        ...(typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
          ? { signal: AbortSignal.timeout(1500) }
          : {})
      });
      const response = await fetch(healthRequest);
      if (!response.ok) return false;
      const health = await response.json();
      return health?.ok === true && health?.requestGovernor === true;
    } catch {
      return false;
    }
  })();

  try {
    cache.ready = await cache.pending;
    cache.checkedAt = Date.now();
    return cache.ready;
  } finally {
    cache.pending = null;
  }
}
function wrapOrigin(response, ttl, headOnly) {
  const headers = new Headers(response.headers);
  headers.delete("Set-Cookie");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
  headers.set("Cross-Origin-Resource-Policy", "cross-origin");
  headers.set("X-Content-Type-Options", "nosniff");
  if (ttl > 0) {
    headers.delete("Expires");
    headers.delete("Pragma");
    headers.delete("CDN-Cache-Control");
    headers.delete("Cloudflare-CDN-Cache-Control");
    headers.set("Cache-Control", `public, max-age=${ttl}, s-maxage=${ttl}`);
  } else {
    headers.set("Cache-Control", "no-store");
  }

  return new Response(headOnly ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/healthz" && request.method === "GET") {
      return noStore(JSON.stringify({ ok: true, service: "nostratopus-image-cache", cache: "workers-cache-tiered" }), 200,
        { "Content-Type": "application/json; charset=utf-8" });
    }
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return noStore("Method not allowed", 405, { Allow: "GET, HEAD, OPTIONS" });
    }
    if (!isAllowedCollectibleImagePath(url.pathname)) return noStore("Not found", 404);
    if (Array.from(url.searchParams.keys()).length !== 1 || !url.searchParams.has("token")) {
      return noStore("Invalid signed image URL", 400);
    }

    const token = url.searchParams.get("token") || "";
    const cacheTtl = request.method === "GET" && !request.headers.has("Range") ? getImageCacheTtlSeconds(token) : 0;
    const origin = getSupabaseOrigin(env);
    if (!origin) return noStore("Image origin is not configured", 500);

    const configuredGatewayOrigin = getEgressGatewayOrigin(env);
    const gatewayReady = await isRequestGovernorReady(configuredGatewayOrigin);
    const gatewayOrigin = gatewayReady ? configuredGatewayOrigin : "";
    const upstreamOrigin = gatewayOrigin || origin;
    const upstreamUrl = new URL(url.pathname + url.search, upstreamOrigin);
    const headers = new Headers();
    for (const name of ["Accept", "Range", "If-None-Match"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    const makeUpstreamRequest = (target) => new Request(target, {
      method: request.method,
      headers,
      redirect: "follow"
    });

    let upstream;
    let queueWasBusy = false;
    try {
      upstream = await fetch(makeUpstreamRequest(upstreamUrl));

      // A queue response means this image miss was not sent to Supabase.
      // Retry once after a short pause; never cache the busy response.
      if (
        upstream.status === 503 &&
        upstream.headers.get("X-NostraTopus-Queue") === "busy"
      ) {
        queueWasBusy = true;
        const retryAfter = Number(upstream.headers.get("Retry-After")) || 1;
        try { await upstream.body?.cancel(); } catch { /* response may be drained */ }
        await new Promise((resolve) => setTimeout(resolve, Math.max(250, Math.min(1500, retryAfter * 1000))));
        upstream = await fetch(makeUpstreamRequest(upstreamUrl));
      }
    } catch {
      // If the gateway itself is unreachable, keep images available by falling
      // back to the canonical origin. A previously observed queue rejection is
      // never bypassed, even if its one retry loses network connectivity.
      if (queueWasBusy) {
        return noStore("Image service is busy. Please retry shortly.", 503, {
          "Retry-After": "1",
          "X-NostraTopus-Queue": "busy"
        });
      }
      if (!gatewayOrigin) return noStore("Image origin temporarily unavailable", 502);
      try {
        const directUrl = new URL(url.pathname + url.search, origin);
        upstream = await fetch(makeUpstreamRequest(directUrl));
      } catch {
        return noStore("Image origin temporarily unavailable", 502);
      }
    }
    const isFullImage = upstream.status === 200 &&
      (upstream.headers.get("Content-Type") || "").toLowerCase().startsWith("image/");
    const safeTtl = cacheTtl > 0 && isFullImage && !upstream.headers.has("Set-Cookie") ? cacheTtl : 0;
    return wrapOrigin(upstream, safeTtl, request.method === "HEAD");
  }
};
