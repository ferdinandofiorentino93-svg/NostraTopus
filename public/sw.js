const PRIVATE_IMAGE_CACHE = "nostratopus:private-image-bytes:v1";
const STATIC_ASSET_CACHE = "nostratopus:static-assets:v1";
const STATIC_ASSET_CACHE_MAX_ENTRIES = 100;
const PRIVATE_IMAGE_CACHE_TRIM_INTERVAL_MS = 60 * 1000;
const privateImageCacheAccessedAt = new Map();
const privateImageCacheLastTrimAt = new Map();
const PRIVATE_IMAGE_STORAGE_ORIGIN = "https://fwnayovvcdqrxtlkpevf.supabase.co";
const PRIVATE_IMAGE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PRIVATE_IMAGE_CACHE_MAX_BYTES = 220 * 1024 * 1024;
// The current collectible-cards bucket contains about 397 image objects
// across originals, medium renditions, and thumbnails. Keep enough entries for
// the full current image set plus modest catalog growth; the 220 MiB byte cap
// and per-user LRU eviction remain the hard storage safeguards.
const PRIVATE_IMAGE_CACHE_MAX_ENTRIES = 450;
const privateImageCacheUsers = new Map();
const PRIVATE_IMAGE_CACHE_ACTIVE_USER_KEY = new Request(new URL(
  "__nostratopus_private_images__/__metadata__/active-user",
  self.registration.scope
).href, { method: "GET" });
const PRIVATE_IMAGE_CACHE_PROXY_ORIGIN_KEY = new Request(new URL(
  "__nostratopus_private_images__/__metadata__/proxy-origin",
  self.registration.scope
).href, { method: "GET" });
let privateImageCacheProxyOrigin = "";
const PRIVATE_IMAGE_VIRTUAL_PATH = "__nostratopus_private_images__/asset/";

function getPrivateImageCacheClientKey(clientId) {
  return new Request(new URL(
    "__nostratopus_private_images__/__metadata__/clients/" + encodeURIComponent(clientId),
    self.registration.scope
  ).href, { method: "GET" });
}

function getPrivateImageCacheKeyForPath(path, userId) {
  if (!path || !userId) return null;
  return new Request(new URL(
    "__nostratopus_private_images__/__cache__/" +
      encodeURIComponent(userId) + "/" + encodeURIComponent(path),
    self.registration.scope
  ).href, { method: "GET" });
}

function getLegacyPrivateImageCacheKeyForPath(path, userId) {
  if (!path || !userId) return null;
  return new Request(new URL(
    "__nostratopus_private_images__/" + encodeURIComponent(userId) + "/" + path,
    self.registration.scope
  ).href, { method: "GET" });
}

async function setPrivateImageCacheUser(clientId, userId) {
  const cache = await caches.open(PRIVATE_IMAGE_CACHE);
  if (clientId) {
    privateImageCacheUsers.set(clientId, userId);
    await cache.put(getPrivateImageCacheClientKey(clientId), new Response(userId));
  }
  // The installed Android app has one active authenticated account. This
  // durable fallback is needed because WebView client IDs change on relaunch.
  await cache.put(PRIVATE_IMAGE_CACHE_ACTIVE_USER_KEY, new Response(userId));
}

async function setPrivateImageCacheProxyOrigin(origin) {
  const parsed = new URL(origin);
  if (parsed.protocol !== "https:" || parsed.origin !== origin || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    throw new Error("Invalid image cache proxy origin");
  }
  privateImageCacheProxyOrigin = parsed.origin;
  const cache = await caches.open(PRIVATE_IMAGE_CACHE);
  await cache.put(PRIVATE_IMAGE_CACHE_PROXY_ORIGIN_KEY, new Response(parsed.origin));
}

async function getPrivateImageCacheProxyOrigin() {
  if (privateImageCacheProxyOrigin) return privateImageCacheProxyOrigin;
  try {
    const cache = await caches.open(PRIVATE_IMAGE_CACHE);
    const saved = await cache.match(PRIVATE_IMAGE_CACHE_PROXY_ORIGIN_KEY);
    const origin = saved ? await saved.text() : "";
    const parsed = origin ? new URL(origin) : null;
    if (parsed?.protocol === "https:" && parsed.origin === origin && parsed.pathname === "/") {
      privateImageCacheProxyOrigin = parsed.origin;
    }
  } catch { /* Direct Supabase image delivery remains available. */ }
  return privateImageCacheProxyOrigin;
}

async function getPrivateImageCacheUser(clientId) {
  if (clientId) {
    const inMemoryUserId = privateImageCacheUsers.get(clientId);
    if (inMemoryUserId) return inMemoryUserId;
  }

  try {
    const cache = await caches.open(PRIVATE_IMAGE_CACHE);
    if (clientId) {
      const saved = await cache.match(getPrivateImageCacheClientKey(clientId));
      const clientUserId = saved ? await saved.text() : "";
      if (clientUserId) {
        privateImageCacheUsers.set(clientId, clientUserId);
        return clientUserId;
      }
    }
    const activeUser = await cache.match(PRIVATE_IMAGE_CACHE_ACTIVE_USER_KEY);
    const userId = activeUser ? await activeUser.text() : "";
    if (userId && clientId) privateImageCacheUsers.set(clientId, userId);
    return userId || null;
  } catch {
    return null;
  }
}

// Intentionally keep the default waiting lifecycle: a new app version must not
// take control while a player is in the middle of a local match.

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Preserve the private image cache across app updates. Remove only obsolete
    // app caches, never caches belonging to unrelated sites or applications.
    const cacheNames = await caches.keys();
    await Promise.all(cacheNames
      .filter((name) => name.toLowerCase().includes("nostratopus") && name !== PRIVATE_IMAGE_CACHE && name !== STATIC_ASSET_CACHE)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const message = event.data || {};
  const clientId = event.source?.id;

  if (message.type === "SET_IMAGE_CACHE_USER" && typeof message.userId === "string" && message.userId) {
    event.waitUntil((async () => {
      try {
        await setPrivateImageCacheUser(clientId, message.userId);
        event.ports?.[0]?.postMessage({ ok: true });
      } catch {
        event.ports?.[0]?.postMessage({ ok: false });
      }
    })());
    return;
  }

  if (message.type === "SET_IMAGE_CACHE_PROXY_ORIGIN" && typeof message.origin === "string") {
    event.waitUntil((async () => {
      try {
        await setPrivateImageCacheProxyOrigin(message.origin);
        event.ports?.[0]?.postMessage({ ok: true });
      } catch {
        event.ports?.[0]?.postMessage({ ok: false });
      }
    })());
    return;
  }

  if (message.type === "GET_CACHED_IMAGE_PATHS" && typeof message.userId === "string" && Array.isArray(message.paths)) {
    event.waitUntil((async () => {
      try {
        const activeUser = await getPrivateImageCacheUser(clientId);
        if (!activeUser || activeUser !== message.userId) {
          event.ports?.[0]?.postMessage({ ok: false, cachedPaths: [] });
          return;
        }
        const cache = await caches.open(PRIVATE_IMAGE_CACHE);
        const cachedPaths = [];
        for (const path of message.paths) {
          if (typeof path !== "string" || !path) continue;
          const key = getPrivateImageCacheKeyForPath(path, activeUser);
          const legacyKey = getLegacyPrivateImageCacheKeyForPath(path, activeUser);
          if ((key && await cache.match(key)) || (legacyKey && await cache.match(legacyKey))) cachedPaths.push(path);
        }
        event.ports?.[0]?.postMessage({ ok: true, cachedPaths });
      } catch {
        event.ports?.[0]?.postMessage({ ok: false, cachedPaths: [] });
      }
    })());
    return;
  }

  if (message.type === "CLEAR_IMAGE_CACHE_USER" && typeof message.userId === "string" && message.userId) {
    if (clientId) privateImageCacheUsers.delete(clientId);
    event.waitUntil((async () => {
      try {
        const cache = await caches.open(PRIVATE_IMAGE_CACHE);
        if (clientId) await cache.delete(getPrivateImageCacheClientKey(clientId));
        const activeUser = await cache.match(PRIVATE_IMAGE_CACHE_ACTIVE_USER_KEY);
        if (activeUser && (await activeUser.text()) === message.userId) {
          await cache.delete(PRIVATE_IMAGE_CACHE_ACTIVE_USER_KEY);
        }
        await clearPrivateImageCacheForUser(message.userId);
        event.ports?.[0]?.postMessage({ ok: true });
      } catch {
        event.ports?.[0]?.postMessage({ ok: false });
      }
    })());
  }
});

function getPrivateImageCacheKey(requestUrl, userId) {
  if (!userId) return null;

  const url = new URL(requestUrl);
  const prefix = "/storage/v1/object/sign/collectible-cards/";
  if (!url.pathname.startsWith(prefix)) return null;

  let relativePath = url.pathname.slice(prefix.length);
  try { relativePath = decodeURIComponent(relativePath); } catch { return null; }
  if (!relativePath || !/\.(?:webp|avif|jpe?g|png)$/i.test(relativePath)) return null;

  // The key deliberately excludes the short-lived signed token.
  return getPrivateImageCacheKeyForPath(relativePath, userId);
}

function getVirtualPrivateImagePath(requestUrl) {
  const url = new URL(requestUrl);
  const prefix = new URL(PRIVATE_IMAGE_VIRTUAL_PATH, self.registration.scope).pathname;
  if (!url.pathname.startsWith(prefix)) return null;
  const encodedPath = url.pathname.slice(prefix.length);
  if (!encodedPath) return null;
  try { return decodeURIComponent(encodedPath); } catch { return null; }
}

async function handleLocalPrivateImageRequest(request, userId) {
  if (!userId) return new Response("Offline image unavailable", { status: 504 });
  const path = getVirtualPrivateImagePath(request.url);
  const key = path && getPrivateImageCacheKeyForPath(path, userId);
  if (!key) return new Response("Invalid offline image path", { status: 400 });

  const cache = await caches.open(PRIVATE_IMAGE_CACHE);
  let cached = await cache.match(key);
  if (!cached) {
    const legacyKey = getLegacyPrivateImageCacheKeyForPath(path, userId);
    cached = legacyKey ? await cache.match(legacyKey) : null;
    if (cached) {
      await cache.put(key, cached.clone());
      if (legacyKey) await cache.delete(legacyKey);
    }
  }
  if (!cached) return new Response("Image not present in local cache", {
    status: 504,
    headers: { "Cache-Control": "no-store", "X-NostraTopus-Image-Cache": "MISS" }
  });

  privateImageCacheAccessedAt.set(key.url, Date.now());
  return cached;
}

async function clearPrivateImageCacheForUser(userId) {
  const cache = await caches.open(PRIVATE_IMAGE_CACHE);
  const prefixes = [
    new URL(
      "__nostratopus_private_images__/__cache__/" + encodeURIComponent(userId) + "/",
      self.registration.scope
    ).pathname,
    new URL(
      "__nostratopus_private_images__/" + encodeURIComponent(userId) + "/",
      self.registration.scope
    ).pathname
  ];
  const keys = await cache.keys();
  await Promise.all(keys
    .filter((key) => prefixes.some((prefix) => new URL(key.url).pathname.startsWith(prefix)))
    .map((key) => cache.delete(key)));

  // Remove durable client-to-account records belonging to this account too.
  for (const key of await cache.keys()) {
    const path = new URL(key.url).pathname;
    if (!path.includes("/__metadata__/clients/")) continue;
    const saved = await cache.match(key);
    if (saved && (await saved.text()) === userId) await cache.delete(key);
  }
}

async function updatePrivateImageCacheUsage(cache, key, response) {
  try {
    const body = await response.clone().arrayBuffer();
    const headers = new Headers(response.headers);
    headers.set("x-nt-cache-size", String(body.byteLength));
    headers.set("x-nt-cache-stored-at", String(Date.now()));
    headers.set("x-nt-cache-accessed-at", String(Date.now()));
    await cache.put(key, new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers
    }));
  } catch {
    // If a browser cannot persist an image, the network response still works.
  }
}

async function trimPrivateImageCache(cache, userId) {
  const prefixes = [
    new URL(
      "__nostratopus_private_images__/__cache__/" + encodeURIComponent(userId) + "/",
      self.registration.scope
    ).pathname,
    new URL(
      "__nostratopus_private_images__/" + encodeURIComponent(userId) + "/",
      self.registration.scope
    ).pathname
  ];
  const keys = await cache.keys();
  const entries = [];

  for (const key of keys) {
    if (!prefixes.some((prefix) => new URL(key.url).pathname.startsWith(prefix))) continue;
    const response = await cache.match(key);
    if (!response) continue;
    const size = Number(response.headers.get("x-nt-cache-size")) || 0;
    const storedAt = Number(response.headers.get("x-nt-cache-stored-at")) || 0;
    const accessedAt = privateImageCacheAccessedAt.get(key.url) || Number(response.headers.get("x-nt-cache-accessed-at")) || storedAt;
    entries.push({ key, size, storedAt, accessedAt });
  }

  const now = Date.now();
  for (const entry of entries) {
    if (!entry.storedAt || now - entry.storedAt > PRIVATE_IMAGE_CACHE_TTL_MS) {
      await cache.delete(entry.key);
    }
  }

  const retained = entries
    .filter((entry) => entry.storedAt && now - entry.storedAt <= PRIVATE_IMAGE_CACHE_TTL_MS)
    .sort((a, b) => a.accessedAt - b.accessedAt);
  let totalBytes = retained.reduce((sum, entry) => sum + entry.size, 0);
  let totalEntries = retained.length;

  while (totalBytes > PRIVATE_IMAGE_CACHE_MAX_BYTES || totalEntries > PRIVATE_IMAGE_CACHE_MAX_ENTRIES) {
    const oldest = retained.shift();
    if (!oldest) break;
    await cache.delete(oldest.key);
    totalBytes -= oldest.size;
    totalEntries -= 1;
  }
}

async function reportClientTraffic(clientId, bytes) {
  if (!clientId || !Number.isFinite(bytes) || bytes <= 0) return;
  try {
    const client = await self.clients.get(clientId);
    client?.postMessage({
      type: "NT_CLIENT_TRAFFIC",
      measurement: {
        service: "storage",
        direction: "download",
        source: "image",
        bytes
      }
    });
  } catch {
    // Metrics are best-effort and must never affect image delivery.
  }
}

async function trimStaticAssetCache(cache) {
  try {
    const keys = await cache.keys();
    while (keys.length > STATIC_ASSET_CACHE_MAX_ENTRIES) {
      const oldest = keys.shift();
      if (oldest) await cache.delete(oldest);
    }
  } catch {
    // Static caching is an optimization; quota errors must never affect navigation.
  }
}

function isCacheableAppAsset(request, url) {
  if (request.method !== "GET" || url.origin !== self.location.origin) return false;
  const assetsPrefix = new URL("assets/", self.registration.scope).pathname;
  return ["script", "style", "font"].includes(request.destination)
    || url.pathname.startsWith(assetsPrefix);
}

async function handleAppAssetRequest(event, request) {
  const cache = await caches.open(STATIC_ASSET_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type !== "opaque") {
    event.waitUntil((async () => {
      try {
        await cache.put(request, response.clone());
        await trimStaticAssetCache(cache);
      } catch {
        // The network response is already available; caching is best-effort.
      }
    })());
  }
  return response;
}

async function handlePublicImageRequest(request, onMeasured) {
  let response;
  try {
    response = await fetch(new Request(request.url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      redirect: "follow"
    }));
  } catch {
    // Preserve normal image delivery if the origin does not allow CORS reads.
    return fetch(request);
  }
  if (!response.ok || response.type === "opaque" || request.method === "HEAD") return response;

  const contentLength = Number(response.headers.get("content-length")) || 0;
  if (contentLength > 0) {
    onMeasured(contentLength);
    return response;
  }

  try {
    void response.clone().arrayBuffer().then((body) => {
      if (body.byteLength > 0 && body.byteLength <= PRIVATE_IMAGE_CACHE_MAX_BYTES) onMeasured(body.byteLength);
    }).catch(() => undefined);
  } catch {
    // Some streaming responses cannot be cloned.
  }
  return response;
}

async function handlePrivateImageRequest(event, request, userId, onMeasured) {
  const key = getPrivateImageCacheKey(request.url, userId);
  if (!key) return handlePublicImageRequest(request, onMeasured);

  const cache = await caches.open(PRIVATE_IMAGE_CACHE);
  let cached = await cache.match(key);
  if (!cached) {
    const path = new URL(request.url).pathname.slice(
      new URL("/storage/v1/object/sign/collectible-cards/", request.url).pathname.length
    );
    let decodedPath = path;
    try { decodedPath = decodeURIComponent(path); } catch { decodedPath = ""; }
    const legacyKey = decodedPath ? getLegacyPrivateImageCacheKeyForPath(decodedPath, userId) : null;
    cached = legacyKey ? await cache.match(legacyKey) : null;
    if (cached) {
      await cache.put(key, cached.clone());
      if (legacyKey) await cache.delete(legacyKey);
    }
  }

  if (cached) {
    const storedAt = Number(cached.headers.get("x-nt-cache-stored-at")) || 0;
    if (storedAt && Date.now() - storedAt <= PRIVATE_IMAGE_CACHE_TTL_MS) {
      privateImageCacheAccessedAt.set(key.url, Date.now());
      return cached;
    }
    await cache.delete(key);
  }

  let response;
  try {
    response = await fetch(new Request(request.url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      redirect: "follow"
    }));
  } catch {
    return fetch(request);
  }

  if (!response.ok || response.type === "opaque" || !response.headers.get("content-type")?.startsWith("image/")) {
    return response;
  }

  const contentLength = Number(response.headers.get("content-length")) || 0;
  if (contentLength > PRIVATE_IMAGE_CACHE_MAX_BYTES) {
    if (contentLength > 0) onMeasured(contentLength);
    return response;
  }

  // Return the network image as soon as it arrives. Copying its bytes into
  // CacheStorage and enforcing quotas happen off the rendering critical path.
  event.waitUntil((async () => {
    try {
      const body = await response.clone().arrayBuffer();
      if (body.byteLength <= 0 || body.byteLength > PRIVATE_IMAGE_CACHE_MAX_BYTES) return;
      if (!contentLength) onMeasured(body.byteLength);

      const headers = new Headers(response.headers);
      const now = Date.now();
      headers.set("x-nt-cache-size", String(body.byteLength));
      headers.set("x-nt-cache-stored-at", String(now));
      headers.set("x-nt-cache-accessed-at", String(now));
      await cache.put(key, new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers
      }));
      privateImageCacheAccessedAt.set(key.url, now);

      const lastTrim = privateImageCacheLastTrimAt.get(userId) || 0;
      if (now - lastTrim >= PRIVATE_IMAGE_CACHE_TRIM_INTERVAL_MS) {
        privateImageCacheLastTrimAt.set(userId, now);
        await trimPrivateImageCache(cache, userId);
      }
    } catch {
      // Storage quota or low-memory conditions must never prevent an image from displaying.
    }
  })());

  if (contentLength > 0) onMeasured(contentLength);
  return response;
}
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Vite emits fingerprinted /assets/* files. Keep those responses locally so
  // installed NostraTopus opens quickly on repeat visits, while index.html and
  // Supabase/API requests always use the network for current data and updates.
  if (isCacheableAppAsset(request, url)) {
    event.respondWith(handleAppAssetRequest(event, request));
    return;
  }

  if (request.destination !== "image") return;

  const virtualPrefix = new URL(PRIVATE_IMAGE_VIRTUAL_PATH, self.registration.scope).pathname;
  if (url.origin === self.location.origin && url.pathname.startsWith(virtualPrefix)) {
    event.respondWith((async () => {
      const userId = await getPrivateImageCacheUser(event.clientId);
      return handleLocalPrivateImageRequest(request, userId);
    })());
    return;
  }

  const storageObjectPath = /^\/storage\/v1\/object\/(?:sign|public)\//.test(url.pathname);
  if (!storageObjectPath) return;

  event.respondWith((async () => {
    const proxyOrigin = await getPrivateImageCacheProxyOrigin();
    if (url.origin !== PRIVATE_IMAGE_STORAGE_ORIGIN && url.origin !== proxyOrigin) return fetch(request);

    const onMeasured = (bytes) => {
      event.waitUntil(reportClientTraffic(event.clientId, bytes));
    };
    const isPrivateCollectibleImage = url.pathname.startsWith("/storage/v1/object/sign/collectible-cards/");
    if (!isPrivateCollectibleImage) {
      return handlePublicImageRequest(request, onMeasured);
    }

    const userId = await getPrivateImageCacheUser(event.clientId);
    if (!userId) return handlePublicImageRequest(request, onMeasured);
    return handlePrivateImageRequest(event, request, userId, onMeasured);
  })());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data ? event.data.text() : "" };
  }

  const title = payload.title || "NostraTopus";
  const options = {
    body: payload.body || "È arrivata una nuova attività nel circolo.",
    icon: new URL("nostratopus-icon-v2-192.png?v=2", self.registration.scope).href,
    badge: new URL("nostratopus-icon-v2-192.png?v=2", self.registration.scope).href,
    image: payload.image || undefined,
    tag: payload.tag || "nostratopus-notification",
    renotify: false,
    data: {
      url: payload.url || self.registration.scope
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = new URL(
    event.notification.data?.url || self.registration.scope,
    self.registration.scope
  ).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({
      type: "window",
      includeUncontrolled: true
    });

    for (const client of windows) {
      if (new URL(client.url).origin === new URL(targetUrl).origin) {
        await client.navigate(targetUrl);
        return client.focus();
      }
    }

    return self.clients.openWindow(targetUrl);
  })());
});
