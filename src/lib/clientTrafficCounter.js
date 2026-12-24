const TABLE = "nostratopus_client_traffic";
const STORAGE_PREFIX = "nostratopus:traffic-counter:v1";
const SUPABASE_ORIGIN = new URL(import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co").origin;
const MAX_FALLBACK_RESPONSE_BYTES = 32 * 1024 * 1024;
const FLUSH_INTERVAL_MS = 5 * 60_000;
const encoder = new TextEncoder();

function createUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getOrCreateId(storage, key) {
  try {
    let value = storage.getItem(key);
    if (!value) {
      value = createUuid();
      storage.setItem(key, value);
    }
    return value;
  } catch {
    return createUuid();
  }
}

const deviceId = typeof localStorage !== "undefined"
  ? getOrCreateId(localStorage, `${STORAGE_PREFIX}:device`)
  : "device-unavailable";
// A fresh page-instance ID avoids collisions when a browser duplicates a tab
// (sessionStorage can be cloned by some browsers during tab duplication).
const tabId = createUuid();
const queueKey = `${STORAGE_PREFIX}:queue:${tabId}`;

function loadQueue() {
  if (typeof localStorage === "undefined") return { ownerUserId: null, counterEpoch: null, buckets: {} };
  try {
    const saved = JSON.parse(localStorage.getItem(queueKey) || "null");
    if (saved && typeof saved === "object" && saved.buckets && typeof saved.buckets === "object") {
      return {
        ownerUserId: typeof saved.ownerUserId === "string" ? saved.ownerUserId : null,
        counterEpoch: typeof saved.counterEpoch === "string" ? saved.counterEpoch : null,
        buckets: saved.buckets
      };
    }
  } catch {
    // A corrupt local queue must never prevent the application from starting.
  }
  return { ownerUserId: null, counterEpoch: null, buckets: {} };
}

let queue = loadQueue();
let supabaseClient = null;
let currentUserId = null;
let flushPromise = null;
let saveTimer = null;
let flushTimer = null;
let heartbeatTimer = null;
let initialized = false;
const dirtyKeys = new Set(Object.keys(queue.buckets));

function saveQueueNow() {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(queueKey, JSON.stringify(queue));
  } catch {
    // Local persistence is best-effort; the live counter still works in memory.
  }
}

function scheduleSave() {
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    saveQueueNow();
  }, 2000);
}

function hourStartIso(timestamp = Date.now()) {
  const hour = new Date(timestamp);
  hour.setMinutes(0, 0, 0);
  return hour.toISOString();
}

function serviceForUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== SUPABASE_ORIGIN) return "";
    if (url.pathname === `/rest/v1/${TABLE}` ||
        url.pathname.startsWith(`/rest/v1/${TABLE}/`) ||
        url.pathname === "/rest/v1/rpc/nostratopus_admin_client_traffic_summary" ||
        url.pathname === "/rest/v1/rpc/nostratopus_client_traffic_epoch" ||
        url.pathname === "/rest/v1/rpc/nostratopus_submit_client_traffic" ||
        url.pathname === "/rest/v1/rpc/nostratopus_admin_client_traffic_reset") return "";
    if (url.pathname.startsWith("/rest/v1") || url.pathname.startsWith("/graphql/v1")) return "database";
    if (url.pathname.startsWith("/storage/v1")) return "storage";
    if (url.pathname.startsWith("/auth/v1")) return "auth";
    if (url.pathname.startsWith("/functions/v1")) return "functions";
    if (url.pathname.startsWith("/realtime/v1")) return "realtime";
    return "other";
  } catch {
    return "";
  }
}

function bodyByteLength(body) {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return encoder.encode(body).byteLength;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (typeof Blob !== "undefined" && body instanceof Blob) return body.size;
  if (body instanceof URLSearchParams) return encoder.encode(body.toString()).byteLength;
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    // Field contents are exact; multipart boundaries and headers are estimated.
    let bytes = 0;
    body.forEach((value, key) => {
      bytes += encoder.encode(key).byteLength + 128;
      bytes += typeof value === "string" ? encoder.encode(value).byteLength : value.size;
      if (typeof value !== "string" && value.name) bytes += encoder.encode(value.name).byteLength;
    });
    return bytes;
  }
  return null;
}

function recordTraffic({ service, direction, source, bytes, requests = 1 }) {
  if (!Number.isFinite(bytes) || bytes < 0 || !service || !direction || !source) return;
  const hourStart = hourStartIso();
  const key = [hourStart, service, direction, source].join("|");
  const current = queue.buckets[key] || {
    hourStart,
    service,
    direction,
    source,
    bytes: 0,
    requests: 0
  };
  current.bytes += Math.floor(bytes);
  current.requests += Math.max(0, Math.floor(requests));
  queue.buckets[key] = current;
  dirtyKeys.add(key);
  scheduleSave();

}

function measureResponseBytes(response, service) {
  const rawLength = response.headers.get("content-length");
  if (rawLength !== null && rawLength.trim() !== "") {
    const length = Number(rawLength);
    if (Number.isFinite(length) && length >= 0) {
      recordTraffic({ service, direction: "download", source: "api", bytes: length });
      return;
    }
  }

  if (!response.body || response.status === 204 || response.status === 304) {
    recordTraffic({ service, direction: "download", source: "api", bytes: 0 });
    return;
  }

  const contentType = response.headers.get("content-type") || "";
  if (/text\/event-stream/i.test(contentType)) return;

  // API/JSON bodies are normally small. Measure a clone in the background so
  // the SDK receives the original Response immediately and is never delayed.
  try {
    void response.clone().arrayBuffer().then((body) => {
      if (body.byteLength <= MAX_FALLBACK_RESPONSE_BYTES) {
        recordTraffic({ service, direction: "download", source: "api", bytes: body.byteLength });
      }
    }).catch(() => undefined);
  } catch {
    // Some streaming responses cannot be cloned safely.
  }
}

function websocketPayloadBytes(data) {
  if (typeof data === "string") return encoder.encode(data).byteLength;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  if (typeof Blob !== "undefined" && data instanceof Blob) return data.size;
  return null;
}

let webSocketCounterInstalled = false;

export function installTrafficWebSocketCounter() {
  if (webSocketCounterInstalled || typeof window === "undefined" || typeof window.WebSocket !== "function") return;
  const NativeWebSocket = window.WebSocket;

  class NostraTopusCountingWebSocket extends NativeWebSocket {
    constructor(url, protocols) {
      super(url, protocols);
      let isSupabaseRealtime = false;
      try {
        const parsed = new URL(url);
        const supabaseHost = new URL(SUPABASE_ORIGIN).hostname;
        isSupabaseRealtime = parsed.hostname === supabaseHost &&
          parsed.pathname.startsWith("/realtime/v1/");
      } catch {
        isSupabaseRealtime = false;
      }
      if (!isSupabaseRealtime) return;

      this.addEventListener("message", (event) => {
        const bytes = websocketPayloadBytes(event.data);
        if (bytes !== null) {
          recordTraffic({ service: "realtime", direction: "download", source: "api", bytes });
        }
      });

      const originalSend = this.send.bind(this);
      this.send = (data) => {
        const bytes = websocketPayloadBytes(data);
        const result = originalSend(data);
        if (bytes !== null) {
          recordTraffic({ service: "realtime", direction: "upload", source: "api", bytes });
        }
        return result;
      };
    }
  }

  Object.setPrototypeOf(NostraTopusCountingWebSocket, NativeWebSocket);
  try {
    Object.defineProperty(window, "WebSocket", {
      configurable: true,
      writable: true,
      value: NostraTopusCountingWebSocket
    });
    webSocketCounterInstalled = window.WebSocket === NostraTopusCountingWebSocket;
  } catch {
    // Older WebViews may expose a non-writable WebSocket property.
    // The rest of the counter must continue working without Realtime tracking.
    webSocketCounterInstalled = false;
  }
}

export function createTrafficCountingFetch(nativeFetch = fetch) {
  return async function nostratopusTrafficFetch(input, init) {
    let service = "";
    let uploadBytes = null;
    try {
      const url = input instanceof Request ? input.url : String(input);
      service = serviceForUrl(url);
      if (service) {
        const body = init?.body !== undefined ? init.body : null;
        uploadBytes = bodyByteLength(body);
        if (uploadBytes === null && input instanceof Request) {
          const contentLength = input.headers.get("content-length");
          if (contentLength !== null && contentLength.trim() !== "") {
            const parsed = Number(contentLength);
            if (Number.isFinite(parsed) && parsed >= 0) uploadBytes = parsed;
          }
        }
      }
    } catch {
      service = "";
    }

    const response = await nativeFetch(input, init);
    if (service) {
      if (uploadBytes !== null && uploadBytes > 0) {
        recordTraffic({ service, direction: "upload", source: "api", bytes: uploadBytes });
      }
      measureResponseBytes(response, service);
    }
    return response;
  };
}

async function readCurrentCounterEpoch() {
  if (!supabaseClient) return null;
  const { data, error } = await supabaseClient.rpc("nostratopus_client_traffic_epoch");
  if (error) throw error;
  return typeof data?.epoch === "string" && data.epoch ? data.epoch : null;
}

function replaceQueueForEpoch(userId, epoch) {
  queue = { ownerUserId: userId, counterEpoch: epoch, buckets: {} };
  dirtyKeys.clear();
  scheduleSave();
}

async function flushTraffic() {
  if (!supabaseClient || !currentUserId || flushPromise) return;
  if (queue.ownerUserId && queue.ownerUserId !== currentUserId) {
    // Never attribute another account's unsent measurements to the current user.
    replaceQueueForEpoch(currentUserId, null);
  }

  let currentEpoch;
  try {
    currentEpoch = await readCurrentCounterEpoch();
  } catch (error) {
    console.warn("Contatore traffico NostraTopus: impossibile verificare la generazione corrente.", error?.message || error);
    return;
  }
  if (!currentEpoch) return;
  if (queue.counterEpoch !== currentEpoch) {
    // Drop every pending hourly bucket from the previous generation. Inactive
    // devices cannot replay pre-reset bytes after the admin presses Reset.
    replaceQueueForEpoch(currentUserId, currentEpoch);
    return;
  }
  if (dirtyKeys.size === 0) return;

  queue.ownerUserId = currentUserId;
  const keys = [...dirtyKeys];
  const snapshot = keys.map((key) => ({ key, ...queue.buckets[key] })).filter((item) => item.hourStart);
  if (!snapshot.length) return;

  const rows = snapshot.map((item) => ({
    device_id: deviceId,
    tab_id: tabId,
    hour_start: item.hourStart,
    service: item.service,
    direction: item.direction,
    source: item.source,
    bytes: Math.min(Math.floor(item.bytes), 1_000_000_000_000),
    request_count: Math.min(Math.floor(item.requests), 1_000_000_000),
    updated_at: new Date().toISOString()
  }));

  flushPromise = (async () => {
    const { data, error } = await supabaseClient.rpc("nostratopus_submit_client_traffic", {
      p_epoch: currentEpoch,
      p_rows: rows
    });
    if (error) throw error;
    if (data?.stale_epoch) {
      const refreshedEpoch = await readCurrentCounterEpoch();
      if (refreshedEpoch) replaceQueueForEpoch(currentUserId, refreshedEpoch);
      return;
    }
    if (data?.ok !== true) throw new Error("Il server non ha accettato il batch del contatore.");

    snapshot.forEach((item) => {
      const current = queue.buckets[item.key];
      if (current &&
          current.bytes === item.bytes &&
          current.requests === item.requests) {
        dirtyKeys.delete(item.key);
      }
    });

    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    Object.entries(queue.buckets).forEach(([key, item]) => {
      if (Date.parse(item.hourStart) < cutoff && !dirtyKeys.has(key)) {
        delete queue.buckets[key];
      }
    });
    scheduleSave();
  })().catch((error) => {
    console.warn("Contatore traffico NostraTopus: sincronizzazione rinviata.", error?.message || error);
  }).finally(() => {
    flushPromise = null;
  });

  return flushPromise;
}

function handleServiceWorkerMessage(event) {
  const message = event.data || {};
  if (message.type !== "NT_CLIENT_TRAFFIC" || !message.measurement) return;
  const { bytes, service = "storage", direction = "download", source = "image" } = message.measurement;
  recordTraffic({ service, direction, source, bytes });
}

async function flushOrphanedTabQueues(userId, currentEpoch) {
  if (!supabaseClient || !userId || typeof localStorage === "undefined") return;
  const keys = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith(`${STORAGE_PREFIX}:queue:`) && key !== queueKey) keys.push(key);
    }
  } catch {
    return;
  }

  for (const key of keys) {
    const savedTabId = key.slice(`${STORAGE_PREFIX}:queue:`.length);
    if (!savedTabId) continue;
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(key) || "null");
    } catch {
      localStorage.removeItem(key);
      continue;
    }

    if (!saved?.buckets || typeof saved.buckets !== "object") {
      localStorage.removeItem(key);
      continue;
    }
    if (!currentEpoch || saved.counterEpoch !== currentEpoch) {
      // Old or legacy queues are intentionally discarded after a counter reset.
      localStorage.removeItem(key);
      continue;
    }
    const lastHeartbeatAt = Number(saved.lastHeartbeatAt) || 0;
    const queueStillActive = saved.active !== false &&
      lastHeartbeatAt > 0 &&
      Date.now() - lastHeartbeatAt < 90_000;
    if (queueStillActive) continue;
    if (!saved.ownerUserId || saved.ownerUserId !== userId) {
      // Do not attribute data accumulated by a previous account to this user.
      localStorage.removeItem(key);
      continue;
    }

    const rows = Object.values(saved.buckets).filter((item) =>
      item?.hourStart && item?.service && item?.direction && item?.source
    ).map((item) => ({
      device_id: deviceId,
      tab_id: savedTabId,
      hour_start: item.hourStart,
      service: item.service,
      direction: item.direction,
      source: item.source,
      bytes: Math.min(Math.max(0, Math.floor(Number(item.bytes) || 0)), 1_000_000_000_000),
      request_count: Math.min(Math.max(0, Math.floor(Number(item.requests) || 0)), 1_000_000_000),
      updated_at: new Date().toISOString()
    }));

    if (!rows.length) {
      localStorage.removeItem(key);
      continue;
    }

    try {
      const { data, error } = await supabaseClient.rpc("nostratopus_submit_client_traffic", {
        p_epoch: currentEpoch,
        p_rows: rows
      });
      if (!error && (data?.ok === true || data?.stale_epoch === true)) localStorage.removeItem(key);
    } catch {
      // Keep the orphaned queue and retry next time the app opens.
    }
  }
}

export function configureClientTrafficCounter(client) {
  if (!client || initialized) return;
  initialized = true;
  supabaseClient = client;

  if (typeof navigator !== "undefined" && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", handleServiceWorkerMessage);
  }

  // Do not compete with authentication and the first screen for network time.
  // Both the auth event and getSession can report the same initial user, so share
  // one delayed counter initialization instead of issuing duplicate epoch RPCs.
  let initializationTimer = null;
  let queuedInitializationUserId = null;
  const scheduleTrafficInitialization = (userId) => {
    if (!userId) return;
    queuedInitializationUserId = userId;
    if (initializationTimer !== null) return;

    initializationTimer = window.setTimeout(async () => {
      initializationTimer = null;
      const targetUserId = queuedInitializationUserId;
      queuedInitializationUserId = null;
      if (!targetUserId || currentUserId !== targetUserId) return;

      try {
        const epoch = await readCurrentCounterEpoch();
        if (epoch && queue.counterEpoch !== epoch) replaceQueueForEpoch(targetUserId, epoch);
        if (epoch) await flushOrphanedTabQueues(targetUserId, epoch);
        await flushTraffic();
      } catch (error) {
        console.warn("Contatore traffico NostraTopus: inizializzazione rinviata.", error?.message || error);
      }
    }, 1800);
  };

  client.auth.onAuthStateChange((_event, session) => {
    const nextUserId = session?.user?.id || null;
    if (nextUserId && queue.ownerUserId && queue.ownerUserId !== nextUserId) {
      queue = { ownerUserId: nextUserId, counterEpoch: null, buckets: {} };
      dirtyKeys.clear();
    }
    if (nextUserId) queue.ownerUserId = nextUserId;
    currentUserId = nextUserId;
    scheduleSave();
    scheduleTrafficInitialization(nextUserId);
  });

  void client.auth.getSession().then(({ data, error }) => {
    if (error) return;
    currentUserId = data?.session?.user?.id || null;
    if (currentUserId && queue.ownerUserId && queue.ownerUserId !== currentUserId) {
      queue = { ownerUserId: currentUserId, counterEpoch: null, buckets: {} };
      dirtyKeys.clear();
    }
    if (currentUserId) {
      queue.ownerUserId = currentUserId;
      scheduleTrafficInitialization(currentUserId);
    }
    scheduleSave();
  }).catch(() => undefined);

  window.addEventListener("online", () => void flushTraffic());
  heartbeatTimer = window.setInterval(() => {
    queue.lastHeartbeatAt = Date.now();
    queue.active = true;
    saveQueueNow();
  }, 30_000);
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      queue.active = false;
      queue.lastHeartbeatAt = 0;
      saveQueueNow();
      void flushTraffic();
    }
  });
  flushTimer = window.setInterval(() => void flushTraffic(), FLUSH_INTERVAL_MS);
  queue.active = true;
  queue.lastHeartbeatAt = Date.now();
  saveQueueNow();
}
