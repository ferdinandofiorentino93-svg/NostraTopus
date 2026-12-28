const SUPABASE_API_PREFIXES = [
  // Keep Auth on the user's direct connection so Supabase IP-based limits
  // continue to see the real client IP rather than the shared gateway.
  "/rest/v1",
  "/storage/v1",
  "/functions/v1",
  "/realtime/v1",
  "/graphql/v1"
];

function isSupabaseApiPath(pathname) {
  return SUPABASE_API_PREFIXES.some((prefix) =>
    pathname === prefix || pathname.startsWith(prefix + "/")
  );
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Transparently routes Supabase SDK API requests through the shared NostraTopus
 * gateway without changing the Supabase client's base URL. Keeping that base
 * URL intact is important because Storage signed URLs must continue to point
 * directly at Supabase and remain compatible with the private image cache.
 */
export function createEgressGatewayFetch(
  nativeFetch = fetch,
  supabaseOrigin,
  gatewayUrl,
  options = {}
) {
  let supabaseBase;
  let gatewayBase;
  try {
    supabaseBase = new URL(supabaseOrigin);
    gatewayBase = new URL(gatewayUrl);
    if (!["http:", "https:"].includes(supabaseBase.protocol) ||
        !["http:", "https:"].includes(gatewayBase.protocol) ||
        gatewayBase.pathname !== "/" ||
        gatewayBase.search ||
        gatewayBase.hash) {
      return nativeFetch;
    }
  } catch {
    return nativeFetch;
  }

  const maxQueueRetries = Number.isInteger(options.maxQueueRetries)
    ? Math.max(0, Math.min(1, options.maxQueueRetries))
    : 1;
  const retryDelay = typeof options.retryDelay === "function"
    ? options.retryDelay
    : async (retryAfterSeconds) => {
        const boundedSeconds = Math.max(0.25, Math.min(1.5, retryAfterSeconds));
        await wait(Math.round(boundedSeconds * 1000));
      };
  const readinessTtlMs = Number.isFinite(options.readinessTtlMs)
    ? Math.max(1000, Math.min(60_000, options.readinessTtlMs))
    : 30_000;
  let readiness = { checkedAt: 0, ready: false, pending: null };

  async function isGatewayReady() {
    if (Date.now() - readiness.checkedAt < readinessTtlMs) return readiness.ready;
    if (readiness.pending) return readiness.pending;

    readiness.pending = (async () => {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      const timeout = controller ? setTimeout(() => controller.abort(), 1500) : null;
      try {
        const healthUrl = new URL("/healthz", gatewayBase.origin);
        const healthResponse = await nativeFetch(new Request(healthUrl, {
          method: "GET",
          headers: { Accept: "application/json" },
          ...(controller ? { signal: controller.signal } : {})
        }));
        if (!healthResponse.ok) return false;
        const health = await healthResponse.json();
        return health?.ok === true && health?.requestGovernor === true;
      } catch {
        return false;
      } finally {
        if (timeout !== null) clearTimeout(timeout);
      }
    })();

    try {
      readiness.ready = await readiness.pending;
      readiness.checkedAt = Date.now();
      return readiness.ready;
    } finally {
      readiness.pending = null;
    }
  }

  return async function egressGatewayFetch(input, init) {
    let sourceRequest;
    try {
      sourceRequest = new Request(input, init);
    } catch {
      return nativeFetch(input, init);
    }

    const sourceUrl = new URL(sourceRequest.url);
    if (sourceUrl.origin !== supabaseBase.origin || !isSupabaseApiPath(sourceUrl.pathname)) {
      return nativeFetch(sourceRequest);
    }

    // Do not add a proxy hop until the Worker confirms the shared governor is
    // deployed. A stale/older Worker therefore leaves current traffic direct.
    if (!(await isGatewayReady())) return nativeFetch(sourceRequest);

    const targetUrl = new URL(sourceUrl.href);
    targetUrl.protocol = gatewayBase.protocol;
    targetUrl.hostname = gatewayBase.hostname;
    targetUrl.port = gatewayBase.port;
    targetUrl.username = gatewayBase.username;
    targetUrl.password = gatewayBase.password;

    // Keep an untouched request template so a queue-only 503 can be retried
    // safely. The gateway rejects a queued request before forwarding it to
    // Supabase, so retrying this specific response cannot repeat a mutation.
    // If the gateway itself cannot be reached, fail open to the canonical
    // Supabase origin so the proxy never becomes a single point of failure.
    const send = async (allowDirectFallback = true) => {
      try {
        return await nativeFetch(new Request(targetUrl.href, sourceRequest.clone()));
      } catch (gatewayError) {
        // Once the gateway has explicitly rejected a request for saturation,
        // never bypass that decision with a direct-origin retry.
        if (!allowDirectFallback) throw gatewayError;
        try {
          return await nativeFetch(sourceRequest.clone());
        } catch {
          throw gatewayError;
        }
      }
    };
    let response = await send(true);

    for (let attempt = 0; attempt < maxQueueRetries; attempt += 1) {
      if (
        response.status !== 503 ||
        response.headers.get("X-NostraTopus-Queue") !== "busy"
      ) {
        break;
      }

      const retryAfterSeconds = Number(response.headers.get("Retry-After")) || 1;
      try {
        await response.body?.cancel();
      } catch {
        // The small queue response may already have been consumed by a runtime.
      }
      await retryDelay(retryAfterSeconds);
      response = await send(false);
    }

    return response;
  };
}
