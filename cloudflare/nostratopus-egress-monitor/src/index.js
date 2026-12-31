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

function getSourceNetwork(request) {
  const raw = String(request.headers.get("CF-Connecting-IP") || "").trim().toLowerCase();
  if (!raw) return "unknown";

  const ipv4 = raw.match(/^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/);
  if (ipv4 && ipv4.slice(1).every((part) => Number(part) >= 0 && Number(part) <= 255)) {
    return `${Number(ipv4[1])}.${Number(ipv4[2])}.${Number(ipv4[3])}.0/24`;
  }

  if (raw.includes(":") && /^[0-9a-f:]+$/.test(raw)) {
    const [leftPart, rightPart = ""] = raw.split("::");
    const left = leftPart.split(":").filter(Boolean);
    const right = rightPart.split(":").filter(Boolean);
    const missing = Math.max(0, 8 - left.length - right.length);
    const groups = [...left, ...Array(missing).fill("0"), ...right];
    if (groups.length === 8) return `${groups.slice(0, 4).join(":")}::/64`;
    return `${raw.slice(0, 24)}::/64`;
  }

  return "unknown";
}

function getSecurityCategory(service, pathname, status) {
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";

  if (service === "auth" && [400, 401, 403].includes(status)) {
    if (/\\/(token|verify|signup|otp|recover|resend|user)(?:\\/|$)/i.test(pathname)) {
      return "auth_failure";
    }
  }

  if ([401, 403].includes(status)) return "access_denied";
  return null;
}

function getSecurityRoute(service, pathname) {
  if (service === "auth") {
    if (pathname.includes("/token")) return "auth_token";
    if (pathname.includes("/verify")) return "auth_verify";
    if (pathname.includes("/signup")) return "auth_signup";
    return "auth_other";
  }
  if (service === "database") return pathname.includes("/rpc/") ? "database_rpc" : "database_rest";
  if (service === "functions") return "functions";
  if (service === "storage") return "storage";
  if (service === "realtime") return "realtime";
  return "other";
}

function recordSecurity(env, ctx, request, service, status) {
  if (!env.EGRESS_STORE) return;
  const pathname = new URL(request.url).pathname;
  const category = getSecurityCategory(service, pathname, status);
  if (!category) return;

  try {
    const stub = getEgressStore(env);
    const task = stub.fetch("https://egress-store.internal/security-record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceKey: getSourceNetwork(request),
        service,
        route: getSecurityRoute(service, pathname),
        category,
        status,
        method: request.method
      })
    });
    ctx.waitUntil(task.catch(() => {
      console.warn("nt_security_event_write_failed");
    }));
  } catch {
    // Security telemetry is best-effort and must never fail an app request.
  }
}

const EXPOSED_HEADERS = [
  "content-range",
  "range",
  "x-sb-error-code",
  "x-supabase-api-version",
  "x-total-count",
  "retry-after",
  "x-request-id",
  "x-nostratopus-queue"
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

function jsonResponse(body, status, request, additionalHeaders = {}) {
  const headers = corsHeaders(new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...additionalHeaders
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

const LOW_PRIORITY_FUNCTIONS = new Set([
  "admin-temp-image-export",
  "build-encrypted-card-pack",
  "convert-cardbacks-webp",
  "issue-collectible-pack-unlock-tokens",
  "issue-encrypted-card-image-tokens",
  "shared-collectible-image-urls",
  "test-encrypted-card-pack-flow",
  "topoloni-goat-thumbnail-urls"
]);

function getRequestPriority(service, request, pathname) {
  if (service === "auth") return 0;
  if (service === "storage" && ["GET", "HEAD"].includes(request.method)) return 2;

  if (service === "functions") {
    const functionName = pathname.split("/")[3] || "";
    if (LOW_PRIORITY_FUNCTIONS.has(functionName)) return 2;
  }

  // Interactive writes and game actions get first access to the shared pool.
  if (!["GET", "HEAD"].includes(request.method)) return 0;
  return 1;
}

function getEgressStore(env) {
  if (!env.EGRESS_STORE) return null;
  const id = env.EGRESS_STORE.idFromName("nostratopus-production");
  return env.EGRESS_STORE.get(id);
}

async function acquireRequestSlot(request, service, pathname, env) {
  try {
    const stub = getEgressStore(env);
    if (!stub) return { ok: true, leaseId: null, bypassed: true };

    const response = await stub.fetch("https://egress-store.internal/acquire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service,
        priority: getRequestPriority(service, request, pathname),
        waitMs: 2200
      })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || data?.ok !== true) {
      return {
        ok: false,
        code: String(data?.code || "NT_QUEUE_BUSY"),
        retryAfterSeconds: Number(data?.retryAfterSeconds) || 1
      };
    }
    return {
      ok: true,
      leaseId: typeof data.leaseId === "string" ? data.leaseId : null
    };
  } catch (error) {
    // The governor must never become a single point of failure for the app.
    console.warn("nt_request_governor_unavailable_fail_open", String(error?.message || error));
    return { ok: true, leaseId: null, bypassed: true };
  }
}

function startLeaseHeartbeat(env, ctx, leaseId) {
  if (!leaseId || !env.EGRESS_STORE) return () => {};

  const stub = getEgressStore(env);
  let stopped = false;
  let timer = null;
  let finish;
  const task = new Promise((resolve) => { finish = resolve; });

  const schedule = () => {
    timer = setTimeout(async () => {
      timer = null;
      if (stopped) {
        finish();
        return;
      }
      try {
        await stub.fetch("https://egress-store.internal/renew", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leaseId })
        });
      } catch {
        // The DO lease expires automatically if renewal cannot be delivered.
      }
      if (stopped) finish();
      else schedule();
    }, 30_000);
  };

  schedule();
  ctx.waitUntil(task);
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
    finish();
  };
}

async function releaseRequestSlot(env, leaseId) {
  if (!leaseId || !env.EGRESS_STORE) return;
  try {
    const stub = getEgressStore(env);
    await stub.fetch("https://egress-store.internal/release", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaseId })
    });
  } catch {
    // Expiring leases recover automatically if a release cannot be delivered.
  }
}

function queueBusyResponse(request, code, retryAfterSeconds = 1) {
  const retryAfter = String(Math.max(1, Math.min(5, Math.floor(retryAfterSeconds))));
  return jsonResponse({
    ok: false,
    error: "NostraTopus sta gestendo un picco di richieste. Riprova tra poco.",
    code
  }, 503, request, {
    "Retry-After": retryAfter,
    "X-NostraTopus-Queue": "busy"
  });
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

async function countedResponse(upstream, request, env, ctx, service, onFinish = null) {
  recordSecurity(env, ctx, request, service, upstream.status);
  const headers = corsHeaders(new Headers(upstream.headers), request);
  const cacheClass = getCacheClass(service, upstream.headers);
  const status = upstream.status;

  if (!upstream.body || request.method === "HEAD") {
    recordUsage(env, ctx, { service, cacheClass, status, bytes: 0 });
    if (onFinish) await onFinish();
    return new Response(null, {
      status,
      statusText: upstream.statusText,
      headers
    });
  }

  const reader = upstream.body.getReader();
  let bytes = 0;
  let finalized = false;
  const finalize = async () => {
    if (finalized) return;
    finalized = true;
    recordUsage(env, ctx, { service, cacheClass, status, bytes });
    if (onFinish) await onFinish();
  };

  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
          await finalize();
          return;
        }
        bytes += value.byteLength;
        controller.enqueue(value);
      } catch (error) {
        controller.error(error);
        await finalize();
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        await finalize();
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


async function getSecurityMetrics(request, env, ctx) {
  const authorization = await verifyAdmin(request, env, ctx);
  if (!authorization.ok) {
    return jsonResponse(
      { ok: false, error: authorization.status === 503 ? "Admin verification temporarily unavailable" : "Forbidden" },
      authorization.status,
      request
    );
  }

  if (!env.EGRESS_STORE) {
    return jsonResponse({ ok: false, error: "Security monitor storage unavailable" }, 503, request);
  }

  const url = new URL(request.url);
  const range = url.searchParams.get("range") || "24h";
  const rangeMs = new Map([
    ["1h", 60 * 60 * 1000],
    ["24h", 24 * 60 * 60 * 1000],
    ["7d", 7 * 24 * 60 * 60 * 1000]
  ]).get(range);
  if (!rangeMs) return jsonResponse({ ok: false, error: "Unsupported range" }, 400, request);

  const to = Date.now();
  const from = to - rangeMs;
  const stub = getEgressStore(env);
  const response = await stub.fetch(
    `https://egress-store.internal/security-query?from=${from}&to=${to}`
  );
  if (!response.ok) {
    return jsonResponse({ ok: false, error: "Unable to read security events" }, 503, request);
  }

  const data = await response.json();
  return jsonResponse({
    ...data,
    measuredAt: new Date().toISOString(),
    range,
    window: {
      start: new Date(from).toISOString(),
      end: new Date(to).toISOString()
    },
    coverage: {
      source: "Cloudflare Egress Gateway",
      ipPrecision: "IPv4 /24 and IPv6 /64 network prefixes only",
      retentionDays: 7,
      storesCredentialsOrRequestBodies: false,
      automaticBlocking: false
    }
  }, 200, request);
}

function buildMetricsResponse(storeData, range, request, requestGovernor = null) {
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
    requestGovernor,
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
  let requestGovernor = null;
  try {
    const governorResponse = await stub.fetch("https://egress-store.internal/status");
    if (governorResponse.ok) requestGovernor = await governorResponse.json();
  } catch {
    // Metrics remain available even if queue status cannot be read.
  }
  return buildMetricsResponse(storeData, range, request, requestGovernor);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/healthz" && request.method === "GET") {
      return jsonResponse({
        ok: true,
        service: "nostratopus-egress-monitor",
        mode: "supabase-egress-proxy",
        metricsStore: Boolean(env.EGRESS_STORE),
        requestGovernor: true,
        requestLimits: {
          maxActive: 24,
          maxBulkActive: 8,
          maxWaiting: 120
        }
      }, 200, request);
    }

    if (url.pathname === "/_nt/security") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405, request);
      }
      return getSecurityMetrics(request, env, ctx);
    }

    if (url.pathname === "/_nt/metrics") {
      if (request.method !== "GET") {
        return jsonResponse({ ok: false, error: "Method not allowed" }, 405, request);
      }
      return getMetrics(request, env, ctx);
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

    if (service === "realtime" && request.headers.get("Upgrade")?.toLowerCase() === "websocket") {
      try {
        return await proxyRealtime(request, upstreamUrl, env, ctx);
      } catch {
        return jsonResponse({ ok: false, error: "Supabase Realtime temporarily unavailable" }, 502, request);
      }
    }

    // Realtime WebSockets and its HTTP companion endpoints remain outside
    // the HTTP concurrency pool; long-lived connections must not hold leases.
    const admission = service === "realtime"
      ? { ok: true, leaseId: null }
      : await acquireRequestSlot(request, service, url.pathname, env);
    if (!admission.ok) {
      return queueBusyResponse(request, admission.code, admission.retryAfterSeconds);
    }

    const leaseId = admission.leaseId;
    const stopHeartbeat = startLeaseHeartbeat(env, ctx, leaseId);
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      stopHeartbeat();
      await releaseRequestSlot(env, leaseId);
    };

    try {
      const upstreamRequest = new Request(upstreamUrl, request);
      // OAuth authorization is a browser navigation: preserve Supabase's
      // 302 Location so the provider can set cookies on its own origin.
      const redirectMode = service === "auth" && url.pathname.endsWith("/authorize")
        ? "manual"
        : "follow";
      const upstream = await fetch(new Request(upstreamRequest, { redirect: redirectMode }));
      return await countedResponse(upstream, request, env, ctx, service, release);
    } catch {
      await release();
      return jsonResponse({ ok: false, error: "Supabase upstream temporarily unavailable" }, 502, request);
    }
  }
};
