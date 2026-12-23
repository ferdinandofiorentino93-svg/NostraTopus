import { EgressStore } from "./egress-store.js";
export { EgressStore };

const SUPABASE_ORIGIN = "https://fwnayovvcdqrxtlkpevf.supabase.co";
const API_PREFIXES = [
  "/auth/v1",
  "/rest/v1",
  "/storage/v1",
  "/functions/v1",
  "/realtime/v1",
  "/graphql/v1"
];
const ALLOWED_METHODS = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";
const EXPOSED_HEADERS = [
  "content-range",
  "range",
  "x-sb-error-code",
  "x-supabase-api-version",
  "x-total-count",
  "retry-after",
  "x-request-id"
];

function corsHeaders(headers, request) {
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  const requestedHeaders = request.headers.get("Access-Control-Request-Headers");
  if (requestedHeaders) headers.set("Access-Control-Allow-Headers", requestedHeaders);
  const previousExpose = headers.get("Access-Control-Expose-Headers") || "";
  const exposed = new Set([
    ...previousExpose.split(",").map((value) => value.trim()).filter(Boolean),
    ...EXPOSED_HEADERS
  ]);
  headers.set("Access-Control-Expose-Headers", [...exposed].join(", "));
  headers.set("Vary", "Origin, Access-Control-Request-Headers, Access-Control-Request-Method");
  return headers;
}

function jsonResponse(body, status, request) {
  const headers = corsHeaders(new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }), request);
  return new Response(JSON.stringify(body), { status, headers });
}

function getService(pathname) {
  if (pathname.startsWith("/rest/v1") || pathname.startsWith("/graphql/v1")) return "database";
  if (pathname.startsWith("/storage/v1")) return "storage";
  if (pathname.startsWith("/auth/v1")) return "auth";
  if (pathname.startsWith("/functions/v1")) return "functions";
  if (pathname.startsWith("/realtime/v1")) return "realtime";
  return "other";
}

function getCacheClass(service, headers) {
  // Supabase's non-Storage API responses are not CDN-cached egress.
  if (service !== "storage") return "uncached";
  const status = String(headers.get("cf-cache-status") || "").trim().toUpperCase();
  if (status === "HIT") return "cached";
  if (["MISS", "DYNAMIC", "BYPASS", "EXPIRED", "STALE", "REVALIDATED"].includes(status)) return "uncached";
  return "unknown";
}

function recordUsage(env, ctx, metric) {
  if (!env.EGRESS_STORE) return;
  try {
    const id = env.EGRESS_STORE.idFromName("nostratopus-production");
    const stub = env.EGRESS_STORE.get(id);
    const task = stub.fetch("https://egress-store.internal/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(metric)
    });
    ctx.waitUntil(task.catch(() => {
      console.warn("nt_egress_store_write_failed");
    }));
  } catch {
    // Metrics are best-effort and must never break the application request.
  }
}

function byteLengthOfMessage(data) {
  if (typeof data === "string") return new TextEncoder().encode(data).byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.size;
  return 0;
}

function safeClose(target, event) {
  if (!target || target.readyState === WebSocket.CLOSED) return;
  const code = Number(event?.code);
  const validCode = Number.isInteger(code) && code >= 1000 && code <= 4999 &&
    ![1004, 1005, 1006, 1015].includes(code);
  const reason = typeof event?.reason === "string"
    ? event.reason.slice(0, 100)
    : "";
  try {
    if (validCode) target.close(code, reason);
    else target.close();
  } catch {
    try { target.close(); } catch { /* Already closed. */ }
  }
}

async function proxyRealtime(request, upstreamUrl, env, ctx) {
  const upstreamRequest = new Request(upstreamUrl, request);
  const upstreamResponse = await fetch(upstreamRequest);
  const upstreamSocket = upstreamResponse.webSocket;

  if (!upstreamSocket) {
    const service = "realtime";
    return countedResponse(upstreamResponse, request, env, ctx, service);
  }

  const [client, server] = Object.values(new WebSocketPair());
  upstreamSocket.binaryType = "arraybuffer";
  server.binaryType = "arraybuffer";
  upstreamSocket.accept({ allowHalfOpen: true });
  server.accept({ allowHalfOpen: true });

  // Messages sent by Supabase towards the app are Realtime Egress.
  let pendingRealtimeBytes = 0;
  let pendingRealtimeMessages = 0;
  let lastRealtimeFlushAt = Date.now();
  const flushRealtime = () => {
    if (!pendingRealtimeMessages) return;
    const bytes = pendingRealtimeBytes;
    const requestCount = pendingRealtimeMessages;
    pendingRealtimeBytes = 0;
    pendingRealtimeMessages = 0;
    lastRealtimeFlushAt = Date.now();
    recordUsage(env, ctx, {
      service: "realtime",
      cacheClass: "uncached",
      status: 101,
      bytes,
      requestCount
    });
  };

  upstreamSocket.addEventListener("message", (event) => {
    pendingRealtimeBytes += byteLengthOfMessage(event.data);
    pendingRealtimeMessages += 1;
    // Batch counters to avoid one Durable Object write for every frame.
    if (pendingRealtimeMessages >= 32 || pendingRealtimeBytes >= 65536 || Date.now() - lastRealtimeFlushAt >= 5 * 60 * 1000) flushRealtime();
    try {
      if (server.readyState === WebSocket.OPEN) server.send(event.data);
    } catch {
      safeClose(upstreamSocket, { code: 1011, reason: "Downstream forwarding failed" });
    }
  });

  // Client-to-Supabase messages are ingress and are deliberately not counted.
  server.addEventListener("message", (event) => {
    try {
      if (upstreamSocket.readyState === WebSocket.OPEN) upstreamSocket.send(event.data);
    } catch {
      safeClose(server, { code: 1011, reason: "Upstream forwarding failed" });
    }
  });

  upstreamSocket.addEventListener("close", (event) => {
    flushRealtime();
    safeClose(server, event);
  });
  server.addEventListener("close", (event) => {
    flushRealtime();
    safeClose(upstreamSocket, event);
  });
  upstreamSocket.addEventListener("error", () => {
    flushRealtime();
    safeClose(server, { code: 1011, reason: "Realtime upstream error" });
  });
  server.addEventListener("error", () => {
    flushRealtime();
    safeClose(upstreamSocket, { code: 1011, reason: "Realtime client error" });
  });

  const handshakeHeaders = new Headers();
  const negotiatedProtocol = upstreamResponse.headers.get("Sec-WebSocket-Protocol");
  if (negotiatedProtocol) handshakeHeaders.set("Sec-WebSocket-Protocol", negotiatedProtocol);
  return new Response(null, { status: 101, webSocket: client, headers: handshakeHeaders });
}

function countedResponse(upstream, request, env, ctx, service) {
  const headers = corsHeaders(new Headers(upstream.headers), request);
  const cacheClass = getCacheClass(service, upstream.headers);
  const status = upstream.status;

  if (!upstream.body || request.method === "HEAD") {
    recordUsage(env, ctx, { service, cacheClass, status, bytes: 0 });
    return new Response(null, {
      status,
      statusText: upstream.statusText,
      headers
    });
  }

  const reader = upstream.body.getReader();
  let bytes = 0;
  let finalized = false;
  const finalize = () => {
    if (finalized) return;
    finalized = true;
    recordUsage(env, ctx, { service, cacheClass, status, bytes });
  };

  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          finalize();
          return;
        }
        bytes += value.byteLength;
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        finalize();
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        finalize();
      }
    }
  });

  return new Response(body, {
    status,
    statusText: upstream.statusText,
    headers
  });
}

async function verifyAdmin(request, env, ctx) {
  const authorization = request.headers.get("Authorization") || "";
  const apikey = request.headers.get("apikey") || "";
  if (!/^Bearer\s+\S+/i.test(authorization) || !apikey) {
    return { ok: false, status: 401 };
  }

  try {
    const response = await fetch(new URL("/rest/v1/rpc/is_admin", SUPABASE_ORIGIN), {
      method: "POST",
      headers: {
        apikey,
        Authorization: authorization,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: "{}"
    });
    const responseBytes = Number(response.headers.get("content-length")) || new TextEncoder().encode(await response.clone().text()).byteLength;
    // The authorization RPC itself is a tiny uncached Supabase response.
    recordUsage(env, ctx, { service: "database", cacheClass: "uncached", status: response.status, bytes: responseBytes });
    if (!response.ok) return { ok: false, status: 401 };
    const isAdmin = await response.json();
    return isAdmin === true ? { ok: true } : { ok: false, status: 403 };
  } catch {
    return { ok: false, status: 503 };
  }
}

async function ingestExternalMetric(request, env) {
  const expectedToken = String(env.METRICS_INGEST_TOKEN || "");
  const suppliedToken = request.headers.get("x-nt-metrics-token") || "";
  if (!expectedToken || suppliedToken.length !== expectedToken.length) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401, request);
  }
  let mismatch = 0;
  for (let index = 0; index < expectedToken.length; index += 1) {
    mismatch |= expectedToken.charCodeAt(index) ^ suppliedToken.charCodeAt(index);
  }
  if (mismatch !== 0) return jsonResponse({ ok: false, error: "Unauthorized" }, 401, request);
  let payload;
  try { payload = await request.json(); }
  catch { return jsonResponse({ ok: false, error: "Invalid JSON" }, 400, request); }
  const id = env.EGRESS_STORE.idFromName("nostratopus-production");
  const stub = env.EGRESS_STORE.get(id);
  const response = await stub.fetch("https://egress-store.internal/record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const result = await response.text();
  return new Response(result, {
    status: response.status,
    headers: corsHeaders(new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }), request)
  });
}
function buildMetricsResponse(storeData, range, request) {
  const totals = {
    requests: 0,
    responseBytes: 0,
    cachedBytes: 0,
    uncachedBytes: 0,
    unknownCacheBytes: 0
  };
  const services = new Map();

  for (const row of storeData.byService || []) {
    totals.requests += row.requests;
    totals.responseBytes += row.responseBytes;
    if (row.cacheClass === "cached") totals.cachedBytes += row.responseBytes;
    else if (row.cacheClass === "uncached") totals.uncachedBytes += row.responseBytes;
    else totals.unknownCacheBytes += row.responseBytes;

    const current = services.get(row.service) || {
      service: row.service,
      requests: 0,
      responseBytes: 0,
      cachedBytes: 0,
      uncachedBytes: 0,
      unknownCacheBytes: 0
    };
    current.requests += row.requests;
    current.responseBytes += row.responseBytes;
    if (row.cacheClass === "cached") current.cachedBytes += row.responseBytes;
    else if (row.cacheClass === "uncached") current.uncachedBytes += row.responseBytes;
    else current.unknownCacheBytes += row.responseBytes;
    services.set(row.service, current);
  }

  return jsonResponse({
    ok: true,
    measuredAt: new Date().toISOString(),
    range,
    window: {
      start: new Date(storeData.from).toISOString(),
      end: new Date(storeData.to).toISOString()
    },
    totals,
    byService: [...services.values()].sort((a, b) => b.responseBytes - a.responseBytes),
    byHour: storeData.byHour || [],
    measurement: {
      unit: "response_body_bytes",
      scope: "Supabase-origin HTTP response bodies and Realtime server-to-client message payloads routed through the NostraTopus gateway and image Worker",
      note: "The counter measures response payload bytes, not HTTP headers, TLS framing or WebSocket protocol overhead. Compare with Supabase Usage for billing totals."
    }
  }, 200, request);
}

async function getMetrics(request, env, ctx) {
  const authorization = await verifyAdmin(request, env, ctx);
  if (!authorization.ok) {
    return jsonResponse(
      { ok: false, error: authorization.status === 503 ? "Admin verification temporarily unavailable" : "Forbidden" },
      authorization.status,
      request
    );
  }

  const url = new URL(request.url);
  const range = url.searchParams.get("range") || "24h";
  const rangeMs = new Map([
    ["1h", 60 * 60 * 1000],
    ["24h", 24 * 60 * 60 * 1000],
    ["7d", 7 * 24 * 60 * 60 * 1000],
    ["30d", 30 * 24 * 60 * 60 * 1000]
  ]).get(range);

  if (!rangeMs) return jsonResponse({ ok: false, error: "Unsupported range" }, 400, request);

  const now = Date.now();
  const to = Math.floor(now / 3_600_000) * 3_600_000 + 3_600_000;
  const from = to - rangeMs;
  const id = env.EGRESS_STORE.idFromName("nostratopus-production");
  const stub = env.EGRESS_STORE.get(id);
  const response = await stub.fetch(
    `https://egress-store.internal/query?from=${from}&to=${to}`
  );
  if (!response.ok) {
    return jsonResponse({ ok: false, error: "Unable to read metrics store" }, 503, request);
  }
  const storeData = await response.json();
  return buildMetricsResponse(storeData, range, request);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/healthz" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "nostratopus-egress-monitor",
        mode: "supabase-egress-proxy",
        metricsStore: Boolean(env.EGRESS_STORE)
      }, 200, request);
    }

    if (url.pathname === "/_nt/metrics") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405, request);
      }
      return getMetrics(request, env, ctx);
    }

    if (url.pathname === "/_internal/record") {
      if (request.method !== "POST") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405, request);
      }
      return ingestExternalMetric(request, env);
    }

    if (request.method === "OPTIONS") {
      const headers = corsHeaders(new Headers({
        "Access-Control-Max-Age": "86400",
        "Cache-Control": "no-store"
      }), request);
      return new Response(null, { status: 204, headers });
    }

    if (!["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(request.method)) {
      return jsonResponse({ ok: false, error: "Method not allowed" }, 405, request);
    }

    if (!API_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`))) {
      return jsonResponse({ ok: false, error: "Not found" }, 404, request);
    }

    const upstreamUrl = new URL(url.pathname + url.search, SUPABASE_ORIGIN);
    const service = getService(url.pathname);

    try {
      if (service === "realtime" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
        return await proxyRealtime(request, upstreamUrl, env, ctx);
      }

      const upstreamRequest = new Request(upstreamUrl, request);
      const upstream = await fetch(upstreamRequest);
      return countedResponse(upstream, request, env, ctx, service);
    } catch {
      return jsonResponse({ ok: false, error: "Supabase upstream temporarily unavailable" }, 502, request);
    }
  }
};
