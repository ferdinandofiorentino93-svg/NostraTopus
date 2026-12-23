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
function recordUsage(env, ctx, metric) {
  if (!env.EGRESS_MONITOR || !env.EGRESS_METRICS_TOKEN) return;
  try {
    const task = env.EGRESS_MONITOR.fetch("https://egress-monitor.internal/_internal/record", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-nt-metrics-token": env.EGRESS_METRICS_TOKEN
      },
      body: JSON.stringify(metric)
    });
    ctx.waitUntil(task.catch(() => console.warn("nt_egress_image_metric_write_failed")));
  } catch {
    // Metrics are best-effort and must never break image delivery.
  }
}

function wrapOrigin(response, ttl, headOnly, env, ctx) {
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
  const cacheStatus = String(response.headers.get("cf-cache-status") || "").toUpperCase();
  const cacheClass = cacheStatus === "HIT"
    ? "cached"
    : ["MISS", "DYNAMIC", "BYPASS", "EXPIRED", "STALE", "REVALIDATED"].includes(cacheStatus)
      ? "uncached"
      : "unknown";
  const bodyReader = !headOnly && response.body ? response.body.getReader() : null;
  let bodyBytes = 0;
  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    recordUsage(env, ctx, {
      service: "storage",
      cacheClass,
      status: response.status,
      bytes: bodyBytes
    });
  };
  if (!bodyReader) {
    finalize();
    return new Response(null, { status: response.status, statusText: response.statusText, headers });
  }
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await bodyReader.read();
        if (done) {
          controller.close();
          finalize();
          return;
        }
        bodyBytes += value.byteLength;
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        finalize();
      }
    },
    async cancel(reason) {
      try { await bodyReader.cancel(reason); } finally { finalize(); }
    }
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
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

    const upstreamUrl = new URL(url.pathname + url.search, origin);
    const headers = new Headers();
    for (const name of ["Accept", "Range", "If-None-Match"]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    let upstream;
    try {
      upstream = await fetch(new Request(upstreamUrl, { method: request.method, headers, redirect: "follow" }));
    } catch {
      return noStore("Image origin temporarily unavailable", 502);
    }
    const isFullImage = upstream.status === 200 &&
      (upstream.headers.get("Content-Type") || "").toLowerCase().startsWith("image/");
    const safeTtl = cacheTtl > 0 && isFullImage && !upstream.headers.has("Set-Cookie") ? cacheTtl : 0;
    return wrapOrigin(upstream, safeTtl, request.method === "HEAD", env, ctx);
  }
};
