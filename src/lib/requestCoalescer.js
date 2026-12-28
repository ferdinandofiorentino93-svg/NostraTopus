const MAX_PENDING_READS = 256;
const COALESCED_PREFIX = "/rest/v1";

function isSafeReadRequest(request) {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const url = new URL(request.url);
  return url.pathname === COALESCED_PREFIX ||
    url.pathname.startsWith(COALESCED_PREFIX + "/");
}

function requestKey(request) {
  const headers = [...request.headers.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, value]) => [name, value]);
  return JSON.stringify([request.method, request.url, headers]);
}

/**
 * Shares only the in-flight response for identical REST GET/HEAD calls.
 * It never caches completed responses and never coalesces writes or functions.
 * The Authorization header is part of the key, preventing cross-session reuse.
 */
export function createRequestCoalescer(nativeFetch = fetch) {
  const pending = new Map();

  return async function coalescedFetch(input, init) {
    let request;
    try {
      request = new Request(input, init);
    } catch {
      return nativeFetch(input, init);
    }

    if (!isSafeReadRequest(request) || pending.size >= MAX_PENDING_READS) {
      return nativeFetch(request);
    }

    const key = requestKey(request);
    const existing = pending.get(key);
    if (existing) {
      const result = await existing;
      return result.template.clone();
    }

    const task = (async () => {
      const response = await nativeFetch(request);
      // Keep a separate, never-consumed branch for all concurrent followers.
      const template = response.clone();
      return { response, template };
    })();

    pending.set(key, task);
    try {
      const result = await task;
      return result.response;
    } finally {
      if (pending.get(key) === task) pending.delete(key);
    }
  };
}
