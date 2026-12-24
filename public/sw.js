const PRIVATE_IMAGE_CACHE = "nostratopus:private-image-bytes:v1";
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
      .filter((name) => name.toLowerCase().includes("nostratopus") && name !== PRIVATE_IMAGE_CACHE)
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

  if (message.type === "STORE_DECRYPTED_CARD_IMAGES" &&
      typeof message.userId === "string" &&
      Array.isArray(message.images)) {
    event.waitUntil((async () => {
      try {
        const activeUser = await getPrivateImageCacheUser(clientId);
        if (!activeUser || activeUser !== message.userId) {
          event.ports?.[0]?.postMessage({ ok: false, stored: 0 });
          return;
        }

        const cache = await caches.open(PRIVATE_IMAGE_CACHE);
        const allowedTypes = new Set(["image/webp", "image/avif", "image/jpeg", "image/png"]);
        const allowedExtensions = [".webp", ".avif", ".jpg", ".jpeg", ".png"];
        const maxBytesPerImage = 20 * 1024 * 1024;
        const maxTotalBytes = 32 * 1024 * 1024;
        let stored = 0;
        let totalBytes = 0;

        for (const image of message.images.slice(0, 5)) {
          const path = typeof image?.path === "string" ? image.path : "";
          const contentType = typeof image?.contentType === "string"
            ? image.contentType.split(";")[0].trim().toLowerCase()
            : "";
          const source = image?.bytes;
          const body = source instanceof ArrayBuffer
            ? source
            : ArrayBuffer.isView(source)
              ? source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
              : null;
          const segments = path.split("/");
          const safePath = path.startsWith("game-q4/") &&
            !path.startsWith("/") &&
            !path.includes("?") &&
            !path.includes("#") &&
            !path.includes(String.fromCharCode(92)) &&
            segments.every((part) => part && part !== "." && part !== "..") &&
            allowedExtensions.some((extension) => path.toLowerCase().endsWith(extension));

          if (!safePath ||
              !allowedTypes.has(contentType) ||
              !body ||
              body.byteLength === 0 ||
              body.byteLength > maxBytesPerImage ||
              totalBytes + body.byteLength > maxTotalBytes) {
            continue;
          }

          const key = getPrivateImageCacheKeyForPath(path, activeUser);
          if (!key) continue;

          const now = Date.now();
          const headers = new Headers({
            "Content-Type": contentType,
            "Cache-Control": "private, max-age=2592000"
          });
          headers.set("x-nt-cache-size", String(body.byteLength));
          headers.set("x-nt-cache-stored-at", String(now));
          headers.set("x-nt-cache-accessed-at", String(now));
          await cache.put(key, new Response(body, { status: 200, headers }));

          totalBytes += body.byteLength;
          stored += 1;
        }

        await trimPrivateImageCache(cache, activeUser);
        event.ports?.[0]?.postMessage({ ok: true, stored });
      } catch {
        event.ports?.[0]?.postMessage({ ok: false, stored: 0 });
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
      // Migrate entries created by the previous cache-key format on first use.
      await cache.put(key, cached.clone());
      if (legacyKey) await cache.delete(legacyKey);
    }
  }
  if (!cached) return new Response("Image not present in local cache", {
    status: 504,
    headers: { "Cache-Control": "no-store", "X-NostraTopus-Image-Cache": "MISS" }
  });

  const body = await cached.clone().arrayBuffer();
  const headers = new Headers(cached.headers);
  headers.set("x-nt-cache-accessed-at", String(Date.now()));
  headers.set("X-NostraTopus-Image-Cache", "HIT");
  const refreshed = new Response(body, {
    status: cached.status,
    statusText: cached.statusText,
    headers
  });
  await cache.put(key, refreshed.clone());
  return refreshed;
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
    const accessedAt = Number(response.headers.get("x-nt-cache-accessed-at")) || storedAt;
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

async function handlePrivateImageRequest(request, userId, onMeasured) {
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
      // Refresh LRU metadata without making another Supabase request.
      const body = await cached.clone().arrayBuffer();
      const headers = new Headers(cached.headers);
      headers.set("x-nt-cache-accessed-at", String(Date.now()));
      const refreshed = new Response(body, {
        status: cached.status,
        statusText: cached.statusText,
        headers
      });
      await cache.put(key, refreshed.clone());
      return refreshed;
    }
    await cache.delete(key);
  }

  // Supabase signed Storage URLs support CORS. Fetch as CORS so the worker can
  // inspect and bound the local cache size. If CORS is unavailable, fall back
  // to the browser's original image request without caching it.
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
    if (response.ok && contentLength > 0) onMeasured(contentLength);
    return response;
  }

  const copy = response.clone();
  const body = await copy.arrayBuffer();
  if (response.ok && body.byteLength > 0) onMeasured(body.byteLength);
  if (body.byteLength > PRIVATE_IMAGE_CACHE_MAX_BYTES) return response;

  const headers = new Headers(response.headers);
  const now = Date.now();
  headers.set("x-nt-cache-size", String(body.byteLength));
  headers.set("x-nt-cache-stored-at", String(now));
  headers.set("x-nt-cache-accessed-at", String(now));

  try {
    await cache.put(key, new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers
    }));
    await trimPrivateImageCache(cache, userId);
  } catch {
    // Quota exhaustion or a browser storage restriction must not break images.
  }

  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.destination !== "image") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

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
    return handlePrivateImageRequest(request, userId, onMeasured);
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
