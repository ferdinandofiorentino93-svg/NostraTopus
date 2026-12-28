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
    const send = async () => {
      try {
        return await nativeFetch(new Request(targetUrl.href, sourceRequest.clone()));
      } catch (gatewayError) {
        try {
          return await nativeFetch(sourceRequest.clone());
        } catch {
          throw gatewayError;
        }
      }
    };
    let response = await send();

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
      response = await send();
    }

    return response;
  };
}
