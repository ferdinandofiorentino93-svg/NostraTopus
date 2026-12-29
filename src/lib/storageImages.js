import { supabase, supabaseEgressGatewayUrl } from "./supabase";
import { getEncryptedCardImageUrls, clearEncryptedCardImageUrlCache } from "./encryptedCardPack";
import { getTopoloniGoatThumbnailPath } from "./topoloniGoatImages";

const BUCKET = "collectible-cards";
const SIGNED_URL_TTL_SECONDS = 24 * 60 * 60;
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;
const PERSISTENT_CACHE_PREFIX = "nostratopus:signed-image-url:v1:";
const PRIVATE_IMAGE_VIRTUAL_PATH = "__nostratopus_private_images__/asset/";
const SUPABASE_IMAGE_ORIGIN = new URL(import.meta.env.VITE_SUPABASE_URL || "https://fwnayovvcdqrxtlkpevf.supabase.co").origin;
const SUPABASE_IMAGE_ORIGINS = new Set([SUPABASE_IMAGE_ORIGIN, supabaseEgressGatewayUrl ? new URL(supabaseEgressGatewayUrl).origin : ""].filter(Boolean));
const IMAGE_CACHE_WORKER_ORIGIN = (() => {
  const configured = String(import.meta.env.VITE_IMAGE_CACHE_WORKER_URL || "").trim();
  if (!configured) return "";
  try {
    const url = new URL(configured);
    return url.protocol === "https:" && url.pathname === "/" && !url.search && !url.hash ? url.origin : "";
  } catch { return ""; }
})();
const SIGNED_IMAGE_PATH_PREFIX = "/storage/v1/object/sign/collectible-cards/";

async function applyImageDeliveryProxy(urls) {
  if (!IMAGE_CACHE_WORKER_ORIGIN || !urls || typeof urls !== "object") return urls;
  const proxied = { ...urls };
  let changed = false;
  Object.entries(proxied).forEach(([path, value]) => {
    if (typeof value !== "string" || !value) return;
    try {
      const url = new URL(value);
      if (!SUPABASE_IMAGE_ORIGINS.has(url.origin) ||
          !url.pathname.startsWith(SIGNED_IMAGE_PATH_PREFIX) ||
          Array.from(url.searchParams.keys()).length !== 1 ||
          !url.searchParams.has("token")) return;
      proxied[path] = IMAGE_CACHE_WORKER_ORIGIN + url.pathname + url.search;
      changed = true;
    } catch { /* Leave local/offline virtual URLs untouched. */ }
  });
  if (changed) void setServiceWorkerImageCacheProxyOrigin(IMAGE_CACHE_WORKER_ORIGIN);
  return proxied;
}

export function getThumbnailPath(path) {
  if (typeof path !== "string" || !path.trim()) return "";
  return "thumbs/" + path.replace(/^\/+/, "");
}

export function getMediumImagePath(path) {
  if (typeof path !== "string" || !path.trim()) return "";
  return "medium/" + path;
}

export function getGameImagePath(path, quality = "q4") {
  if (typeof path !== "string" || !path.trim()) return "";
  const folder = quality === "q4" ? "game-q4/" : quality === "q10" ? "game-q10/" : "game/";
  return folder + path.replace(/^\/+/, "");
}

export function getGoatThumbnailPath(path) {
  if (typeof path !== "string" || !path.trim()) return "";
  return "goat-thumbs/" + path.trim();
}

/**
 * Topoloni Goat uses only the central shared URL cache. Signed URLs are
 * bearer credentials, so this cache is deliberately memory-only and scoped
 * by access mode. It is shared by all components during the current app run.
 */
const SHARED_URL_REFRESH_BEFORE_MS = 5 * 60 * 1000;
const SHARED_URL_CACHE_MAX_ENTRIES = 600;
const SHARED_URL_BATCH_SIZE = 32;
const SHARED_IMAGE_SIGNING_RETRY_BASE_MS = 2_000;
const SHARED_IMAGE_SIGNING_RETRY_MAX_MS = 15_000;
let sharedImageSigningRetryAfter = 0;
let sharedImageSigningFailureDelay = SHARED_IMAGE_SIGNING_RETRY_BASE_MS;
const sharedImageUrlCache = new Map();
const sharedImageUrlPending = new Map();

function canRequestSharedImageUrls() {
  return Date.now() >= sharedImageSigningRetryAfter;
}

function recordSharedImageSigningFailure() {
  sharedImageSigningRetryAfter = Date.now() + sharedImageSigningFailureDelay;
  sharedImageSigningFailureDelay = Math.min(
    sharedImageSigningFailureDelay * 2,
    SHARED_IMAGE_SIGNING_RETRY_MAX_MS
  );
}

function recordSharedImageSigningSuccess() {
  sharedImageSigningRetryAfter = 0;
  sharedImageSigningFailureDelay = SHARED_IMAGE_SIGNING_RETRY_BASE_MS;
}

function sharedImageCacheKey(path, accessScope, userId) {
  return (userId || "anonymous") + ":" + accessScope + ":" + path;
}

function readSharedImageUrl(path, accessScope, userId) {
  const key = sharedImageCacheKey(path, accessScope, userId);
  const cached = sharedImageUrlCache.get(key);
  if (!cached) return "";
  if (cached.expiresAt - Date.now() <= SHARED_URL_REFRESH_BEFORE_MS) {
    sharedImageUrlCache.delete(key);
    return "";
  }
  sharedImageUrlCache.delete(key);
  sharedImageUrlCache.set(key, cached);
  return cached.url;
}

function storeSharedImageUrl(path, url, expiresAt, accessScope, userId) {
  const parsedExpiry = Date.parse(expiresAt || "");
  const safeExpiry = Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 55 * 60 * 1000;
  if (safeExpiry - Date.now() <= SHARED_URL_REFRESH_BEFORE_MS) return;
  const key = sharedImageCacheKey(path, accessScope, userId);
  sharedImageUrlCache.delete(key);
  sharedImageUrlCache.set(key, { url, expiresAt: safeExpiry });
  while (sharedImageUrlCache.size > SHARED_URL_CACHE_MAX_ENTRIES) {
    sharedImageUrlCache.delete(sharedImageUrlCache.keys().next().value);
  }
}

/** Explicit invalidation for admin workflows that replace an image in Storage. */
export function clearSharedImageUrlCache(paths, options = {}) {
  const scope = options?.accessScope === "market" ? "market" : "private";
  const userId = options?.userId || null;
  if (!Array.isArray(paths) || paths.length === 0) {
    if (options?.accessScope) {
      for (const key of sharedImageUrlCache.keys()) {
        if (key.includes(":" + scope + ":") && (!userId || key.startsWith(userId + ":"))) {
          sharedImageUrlCache.delete(key);
        }
      }
    } else {
      sharedImageUrlCache.clear();
    }
    return;
  }
  paths.forEach((path) => {
    if (typeof path === "string" && path.trim()) {
      if (userId) sharedImageUrlCache.delete(sharedImageCacheKey(path, scope, userId));
      else {
        for (const key of sharedImageUrlCache.keys()) {
          if (key.endsWith(":" + scope + ":" + path)) sharedImageUrlCache.delete(key);
        }
      }
    }
  });
}

async function requestSharedImageUrlBatch(paths, accessScope, userId) {
  if (!canRequestSharedImageUrls()) return {};
  try {
    const { data, error } = await supabase.functions.invoke(
      "shared-collectible-image-urls",
      { body: { paths, accessScope, requireShared: true } }
    );
    if (error) throw error;
    if (!Array.isArray(data?.urls)) throw new Error("Risposta della cache condivisa non valida.");
    const urls = {};
    data.urls.forEach((item) => {
      if (paths.includes(item?.path) && typeof item?.signedUrl === "string" && item.signedUrl) {
        urls[item.path] = item.signedUrl;
        storeSharedImageUrl(item.path, item.signedUrl, item.expiresAt, accessScope, userId);
      }
    });
    recordSharedImageSigningSuccess();
    return urls;
  } catch (error) {
    recordSharedImageSigningFailure();
    console.warn("Miniature TCG temporaneamente non disponibili; nuovi tentativi messi in pausa:", error?.message || error);
    return {};
  }
}

/**
 * Load compact Topoloni Goat card art through a purpose-built authorization
 * endpoint. The server verifies the player's allowed card set once, then signs
 * compact goat-thumbs assets in one batch; it does not decrypt the full Q4 pack.
 */
export async function getGoatThumbnailUrls(cards) {
  if (!supabase || !Array.isArray(cards) || cards.length === 0) return {};
  const userId = await getCurrentUserId();
  if (!userId) return {};

  const uniqueCards = new Map();
  cards.forEach((card) => {
    const id = String(card?.id || card?.cardId || "").trim();
    const path = getTopoloniGoatThumbnailPath(card);
    if (id && path && !uniqueCards.has(id)) uniqueCards.set(id, { id, path });
  });
  if (!uniqueCards.size) return {};

  const result = {};
  const pendingResults = [];
  const cardsToRequest = [];

  uniqueCards.forEach((card) => {
    const cacheKey = sharedImageCacheKey(card.path, "private", userId);
    const cachedUrl = readSharedImageUrl(card.path, "private", userId);
    if (cachedUrl) {
      result[card.path] = cachedUrl;
      return;
    }
    const pending = sharedImageUrlPending.get(cacheKey);
    if (pending) {
      pendingResults.push(pending.then((url) => {
        if (url) result[card.path] = url;
      }));
      return;
    }
    cardsToRequest.push(card);
  });

  if (cardsToRequest.length) {
    const batchRequest = (async () => {
      const { data, error } = await supabase.functions.invoke(
        "topoloni-goat-thumbnail-urls",
        { body: { cardIds: cardsToRequest.map((card) => card.id) } }
      );
      if (error) throw error;
      if (!data?.ok || !Array.isArray(data?.urls)) {
        throw new Error(data?.error || "Risposta delle miniature Topoloni Goat non valida.");
      }

      const expectedPathById = new Map(cardsToRequest.map((card) => [card.id, card.path]));
      const urls = {};
      data.urls.forEach((item) => {
        const cardId = String(item?.cardId || "");
        const expectedPath = expectedPathById.get(cardId);
        if (!expectedPath || item?.path !== expectedPath ||
            typeof item?.signedUrl !== "string" || !item.signedUrl) return;
        urls[expectedPath] = item.signedUrl;
        storeSharedImageUrl(expectedPath, item.signedUrl, item.expiresAt, "private", userId);
      });
      return urls;
    })().catch((error) => {
      console.warn("Miniature compatte Topoloni Goat non disponibili:", error?.message || error);
      return {};
    });

    cardsToRequest.forEach((card) => {
      const cacheKey = sharedImageCacheKey(card.path, "private", userId);
      let pathPromise;
      pathPromise = batchRequest.then((urls) => urls[card.path] || "").finally(() => {
        if (sharedImageUrlPending.get(cacheKey) === pathPromise) sharedImageUrlPending.delete(cacheKey);
      });
      sharedImageUrlPending.set(cacheKey, pathPromise);
      pendingResults.push(pathPromise.then((url) => {
        if (url) result[card.path] = url;
      }));
    });
  }

  await Promise.all(pendingResults);
  return applyImageDeliveryProxy(result);
}

export async function getSharedImageUrls(paths, options = {}) {
  if (!supabase || !Array.isArray(paths) || paths.length === 0) return {};
  const uniquePaths = [...new Set(paths.filter((path) => typeof path === "string" && path.trim()))];
  if (!uniquePaths.length) return {};

  const accessScope = ["private", "market", "beauty"].includes(options?.accessScope) ? options.accessScope : "private";
  const q4Paths = uniquePaths.filter((path) => path.startsWith("game-q4/"));
  const otherPaths = uniquePaths.filter((path) => !path.startsWith("game-q4/"));
  const result = q4Paths.length
    ? await getEncryptedCardImageUrls(supabase, q4Paths, { accessScope })
    : {};

  if (!otherPaths.length) return result;

  const userId = await getCurrentUserId();
  if (!userId) return result;
  const pendingResults = [];
  const pathsToRequest = [];

  otherPaths.forEach((path) => {
    const cachedUrl = readSharedImageUrl(path, accessScope, userId);
    if (cachedUrl) {
      result[path] = cachedUrl;
      return;
    }
    const pending = sharedImageUrlPending.get(sharedImageCacheKey(path, accessScope, userId));
    if (pending) {
      pendingResults.push(pending.then((url) => {
        if (url) result[path] = url;
      }));
    } else {
      pathsToRequest.push(path);
    }
  });

  const batches = [];
  for (let offset = 0; offset < pathsToRequest.length; offset += SHARED_URL_BATCH_SIZE) {
    batches.push(pathsToRequest.slice(offset, offset + SHARED_URL_BATCH_SIZE));
  }
  const batchResolvers = batches.map(() => {
    let resolveBatch;
    const promise = new Promise((resolve) => { resolveBatch = resolve; });
    return { promise, resolve: resolveBatch };
  });

  batches.forEach((batch, batchIndex) => {
    batch.forEach((path) => {
      const key = sharedImageCacheKey(path, accessScope, userId);
      let pathPromise;
      pathPromise = batchResolvers[batchIndex].promise
        .then((urls) => urls[path] || "")
        .finally(() => {
          if (sharedImageUrlPending.get(key) === pathPromise) sharedImageUrlPending.delete(key);
        });
      sharedImageUrlPending.set(key, pathPromise);
      pendingResults.push(pathPromise.then((url) => {
        if (url) result[path] = url;
      }));
    });
  });

  let nextBatchIndex = 0;
  const workers = Array.from({ length: Math.min(3, batches.length) }, async () => {
    while (nextBatchIndex < batches.length) {
      const batchIndex = nextBatchIndex++;
      try {
        const urls = await requestSharedImageUrlBatch(batches[batchIndex], accessScope, userId);
        batchResolvers[batchIndex].resolve(urls);
      } catch {
        batchResolvers[batchIndex].resolve({});
      }
    }
  });
  void Promise.all(workers);

  await Promise.all(pendingResults);
  const legacyUrls = await applyImageDeliveryProxy(
    Object.fromEntries(otherPaths.filter((path) => result[path]).map((path) => [path, result[path]]))
  );
  return { ...result, ...legacyUrls };
}

const signedUrlCache = new Map();
const pendingUrlRequests = new Map();
const pathGenerations = new Map();
let cacheGeneration = 0;
let activeUserId;
let currentUserIdPromise = null;

function scopedCacheKey(path, userId) {
  return `${userId || "anonymous"}:${path}`;
}

function pendingCacheKey(path, userId, accessScope) {
  return `${scopedCacheKey(path, userId)}:${accessScope}`;
}

function persistentCacheKey(userId, path) {
  return `${PERSISTENT_CACHE_PREFIX}${userId}:${encodeURIComponent(path)}`;
}

function readPersistentUrl(path, userId) {
  if (!userId || typeof window === "undefined") return null;

  try {
    const key = persistentCacheKey(userId, path);
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;

    const cached = JSON.parse(raw);
    if (
      !cached?.url
      || !Number.isFinite(cached.expiresAt)
      || cached.expiresAt - Date.now() <= REFRESH_BEFORE_EXPIRY_MS
    ) {
      window.localStorage.removeItem(key);
      return null;
    }

    return cached;
  } catch {
    // Storage can be unavailable in private browsing or under strict policies.
    return null;
  }
}

function persistUrl(path, cached, userId) {
  if (!userId || typeof window === "undefined") return;

  try {
    window.localStorage.setItem(
      persistentCacheKey(userId, path),
      JSON.stringify(cached)
    );
  } catch {
    // The in-memory cache remains available when persistent storage is full or blocked.
  }
}

function removePersistentUrl(path, userId) {
  if (!userId || typeof window === "undefined") return;

  try {
    window.localStorage.removeItem(persistentCacheKey(userId, path));
  } catch {
    // Ignore storage access failures and continue with the in-memory cache.
  }
}

function clearPersistentUserCache(userId) {
  if (!userId || typeof window === "undefined") return;

  const prefix = `${PERSISTENT_CACHE_PREFIX}${userId}:`;
  try {
    for (let index = window.localStorage.length - 1; index >= 0; index -= 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(prefix)) window.localStorage.removeItem(key);
    }
  } catch {
    // A logout must never be blocked by local storage being unavailable.
  }
}

async function postImageCacheMessage(message) {
  if (typeof navigator === "undefined" || !navigator.serviceWorker || typeof MessageChannel === "undefined") {
    return { ok: false };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller && registration.active) {
      // The first Android launch can install the worker after the WebView page
      // has started. Wait for clients.claim() so the initial image downloads
      // are intercepted and persisted, instead of only cached in page memory.
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          navigator.serviceWorker.removeEventListener("controllerchange", finish);
          resolve();
        };
        const timeout = window.setTimeout(finish, 4000);
        navigator.serviceWorker.addEventListener("controllerchange", finish, { once: true });
        if (navigator.serviceWorker.controller) finish();
      });
    }
    const worker = navigator.serviceWorker.controller || registration.active;
    if (!worker) return { ok: false };

    // Wait for the worker to finish its CacheStorage operation before continuing.
    return await new Promise((resolve) => {
      const channel = new MessageChannel();
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeout);
        channel.port1.close();
        resolve(value || { ok: false });
      };
      const timeout = window.setTimeout(() => finish({ ok: false, timeout: true }), 5000);
      channel.port1.onmessage = (event) => finish(event.data);
      try {
        worker.postMessage(message, [channel.port2]);
      } catch {
        finish({ ok: false });
      }
    });
  } catch {
    // Local image caching is an enhancement; it must never block the app.
    return { ok: false };
  }
}

async function setServiceWorkerImageCacheUser(userId) {
  if (!userId) return { ok: false };
  return postImageCacheMessage({ type: "SET_IMAGE_CACHE_USER", userId });
}

let configuredImageCacheProxyOrigin = "";
async function setServiceWorkerImageCacheProxyOrigin(origin) {
  if (!origin || configuredImageCacheProxyOrigin === origin) return { ok: true };
  const result = await postImageCacheMessage({ type: "SET_IMAGE_CACHE_PROXY_ORIGIN", origin });
  if (result?.ok) configuredImageCacheProxyOrigin = origin;
  return result;
}

async function getPersistentImageUrls(paths, userId) {
  if (!userId || !Array.isArray(paths) || paths.length === 0) return {};
  const uniquePaths = [...new Set(paths.filter((path) => typeof path === "string" && path.trim()))];
  if (!uniquePaths.length) return {};

  const response = await postImageCacheMessage({
    type: "GET_CACHED_IMAGE_PATHS",
    userId,
    paths: uniquePaths
  });
  if (!response?.ok || !Array.isArray(response.cachedPaths) || response.cachedPaths.length === 0) {
    return {};
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const baseUrl = registration?.scope || new URL("./", window.location.href).href;
    return Object.fromEntries(response.cachedPaths.map((path) => [
      path,
      new URL(PRIVATE_IMAGE_VIRTUAL_PATH + encodeURIComponent(path), baseUrl).href
    ]));
  } catch {
    return {};
  }
}

function clearServiceWorkerImageCacheUser(userId) {
  if (!userId) return;
  void postImageCacheMessage({ type: "CLEAR_IMAGE_CACHE_USER", userId });
}

async function getCurrentUserId() {
  if (activeUserId !== undefined) return activeUserId;
  if (!supabase) {
    activeUserId = null;
    return null;
  }

  if (!currentUserIdPromise) {
    currentUserIdPromise = (async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (activeUserId === undefined) {
          activeUserId = data?.session?.user?.id || null;
        }
      } catch {
        if (activeUserId === undefined) activeUserId = null;
      }

      return activeUserId;
    })();
  }

  try {
    return await currentUserIdPromise;
  } finally {
    currentUserIdPromise = null;
  }
}


function getCachedUrl(path, userId) {
  const cacheKey = scopedCacheKey(path, userId);
  const cached = signedUrlCache.get(cacheKey);
  if (cached) {
    if (cached.expiresAt - Date.now() > REFRESH_BEFORE_EXPIRY_MS) {
      return cached.url;
    }
    signedUrlCache.delete(cacheKey);
  }

  const persisted = readPersistentUrl(path, userId);
  if (!persisted) return "";

  signedUrlCache.set(cacheKey, { ...persisted, userId });
  return persisted.url;
}

async function signPaths(paths, requestGeneration, userId, forceRefreshPaths = [], accessScope = "auto") {
  const signedByPath = new Map();
  const expiresAtByPath = new Map();
  if (!supabase || paths.length === 0) return signedByPath;

  const generationsAtStart = new Map(
    paths.map((path) => {
      const key = scopedCacheKey(path, userId);
      return [key, pathGenerations.get(key) || 0];
    })
  );

  if (!canRequestSharedImageUrls()) return signedByPath;

  let signedItems = [];
  try {
    const { data, error } = await supabase.functions.invoke(
      "shared-collectible-image-urls",
      { body: { paths, forceRefreshPaths, accessScope } }
    );
    if (error) throw error;
    signedItems = Array.isArray(data?.urls) ? data.urls : [];
    if (!Array.isArray(data?.urls)) {
      throw new Error("La cache condivisa delle immagini ha restituito una risposta non valida.");
    }
    recordSharedImageSigningSuccess();
  } catch (error) {
    recordSharedImageSigningFailure();
    console.warn(
      "Firma centralizzata delle immagini temporaneamente non disponibile; fallback Storage diretto disattivato per evitare richieste a raffica:",
      error?.message || error
    );
    return signedByPath;
  }

  signedItems.forEach((item, index) => {
    const path = item?.path || paths[index];
    const url = item?.signedUrl;
    if (!path || !url) return;
    signedByPath.set(path, url);
    const parsedExpiry = Date.parse(item?.expiresAt || "");
    if (Number.isFinite(parsedExpiry)) expiresAtByPath.set(path, parsedExpiry);
  });

  // The central function is the sole signing path. Never retry missing or
  // failed entries directly against Storage: concurrent fallbacks can saturate
  // the same database pool that the central function depends on.
  const missingPaths = paths.filter((path) => !signedByPath.has(path));
  if (missingPaths.length > 0) {
    console.warn(
      "URL immagini non restituiti dal servizio centralizzato; nessun retry Storage parallelo:",
      missingPaths.length
    );
  }

  if (requestGeneration === cacheGeneration) {
    const defaultExpiry = Date.now() + SIGNED_URL_TTL_SECONDS * 1000 - 60_000;
    signedByPath.forEach((url, path) => {
      const key = scopedCacheKey(path, userId);
      if ((pathGenerations.get(key) || 0) === generationsAtStart.get(key)) {
        const cached = {
          url,
          expiresAt: expiresAtByPath.get(path) || defaultExpiry,
          userId
        };
        signedUrlCache.set(key, cached);
        persistUrl(path, cached, userId);
      }
    });
  }

  return signedByPath;
}

export async function getSignedImageUrls(paths, options = {}) {
  if (!supabase || !Array.isArray(paths) || paths.length === 0) return {};

  const uniquePaths = [...new Set(paths.filter((path) => typeof path === "string" && path.trim()))];
  if (uniquePaths.length === 0) return {};

  const accessScope = ["private", "market"].includes(options?.accessScope) ? options.accessScope : "auto";
  const q4Paths = uniquePaths.filter((path) => path.startsWith("game-q4/"));
  const otherPaths = uniquePaths.filter((path) => !path.startsWith("game-q4/"));
  const encryptedUrls = q4Paths.length
    ? await getEncryptedCardImageUrls(supabase, q4Paths, {
        accessScope,
        forceRefreshPaths: options?.forceRefreshPaths
      })
    : {};

  if (!otherPaths.length) return encryptedUrls;

  const userId = await getCurrentUserId();
  if (!userId) return encryptedUrls;

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { ...encryptedUrls, ...await getPersistentImageUrls(otherPaths, userId) };
  }

  const result = { ...encryptedUrls };
  const pathsToSign = [];
  const forceRefreshPaths = new Set(
    Array.isArray(options?.forceRefreshPaths) ? options.forceRefreshPaths : []
  );

  otherPaths.forEach((path) => {
    const key = pendingCacheKey(path, userId, accessScope);
    const cachedUrl = getCachedUrl(path, userId);
    if (cachedUrl && !forceRefreshPaths.has(path)) {
      result[path] = cachedUrl;
    } else if (!pendingUrlRequests.has(key)) {
      pathsToSign.push(path);
    }
  });

  if (pathsToSign.length) {
    const requestGeneration = cacheGeneration;
    const batches = [];
    for (let offset = 0; offset < pathsToSign.length; offset += SHARED_URL_BATCH_SIZE) {
      batches.push(pathsToSign.slice(offset, offset + SHARED_URL_BATCH_SIZE));
    }

    // Create every per-path promise before starting network work so concurrent
    // screens requesting the same image can join the same in-flight batch.
    const batchResolvers = batches.map(() => {
      let resolveBatch;
      const promise = new Promise((resolve) => { resolveBatch = resolve; });
      return { promise, resolve: resolveBatch };
    });

    batches.forEach((batch, batchIndex) => {
      batch.forEach((path) => {
        const key = pendingCacheKey(path, userId, accessScope);
        let pathPromise;
        pathPromise = batchResolvers[batchIndex].promise
          .then((signedByPath) => signedByPath.get(path) || "")
          .finally(() => {
            if (pendingUrlRequests.get(key) === pathPromise) pendingUrlRequests.delete(key);
          });
        pendingUrlRequests.set(key, pathPromise);
      });
    });

    let nextBatchIndex = 0;
    const workerCount = Math.min(3, batches.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (nextBatchIndex < batches.length) {
        const batchIndex = nextBatchIndex++;
        const batch = batches[batchIndex];
        try {
          const signedByPath = await signPaths(
            batch,
            requestGeneration,
            userId,
            batch.filter((path) => forceRefreshPaths.has(path)),
            accessScope
          );
          batchResolvers[batchIndex].resolve(signedByPath);
        } catch {
          batchResolvers[batchIndex].resolve(new Map());
        }
      }
    });
    void Promise.all(workers);
  }

  await Promise.all(otherPaths.map(async (path) => {
    if (result[path]) return;
    const pending = pendingUrlRequests.get(pendingCacheKey(path, userId, accessScope));
    if (pending) {
      const url = await pending;
      if (url) result[path] = url;
      return;
    }
    const cachedUrl = getCachedUrl(path, userId);
    if (cachedUrl) result[path] = cachedUrl;
  }));

  const missingPaths = otherPaths.filter((path) => !result[path]);
  if (missingPaths.length) {
    Object.assign(result, await getPersistentImageUrls(missingPaths, userId));
  }

  const legacyUrls = await applyImageDeliveryProxy(
    Object.fromEntries(otherPaths.filter((path) => result[path]).map((path) => [path, result[path]]))
  );
  return { ...result, ...legacyUrls };
}

export async function getSignedImageUrl(path, options = {}) {
  if (!path) return "";
  const urls = await getSignedImageUrls([path], options);
  return urls[path] || "";
}

export async function refreshSignedImageUrl(path) {
  if (!path || !supabase) return "";
  if (path.startsWith("game-q4/")) {
    const refreshed = await getEncryptedCardImageUrls(supabase, [path], {
      accessScope: "private",
      forceRefresh: true
    });
    return refreshed[path] || "";
  }

  const userId = await getCurrentUserId();
  const key = scopedCacheKey(path, userId);
  const pendingKey = pendingCacheKey(path, userId, "auto");
  pathGenerations.set(key, (pathGenerations.get(key) || 0) + 1);
  signedUrlCache.delete(key);
  removePersistentUrl(path, userId);
  pendingUrlRequests.delete(pendingKey);

  const refreshed = await getSignedImageUrls([path], { forceRefreshPaths: [path] });
  return refreshed[path] || "";
}

export function clearSignedImageUrlCache() {
  clearEncryptedCardImageUrlCache();
  cacheGeneration += 1;
  signedUrlCache.clear();
  pendingUrlRequests.clear();
  pathGenerations.clear();
  recordSharedImageSigningSuccess();
}

// Signed URLs are bearer links. Keep their local cache scoped to the logged-in
// account, and erase that account's persisted URLs on logout.
supabase?.auth.onAuthStateChange((event, session) => {
  const nextUserId = session?.user?.id || null;
  const previousUserId = activeUserId;
  // INITIAL_SESSION is the normal page-reload event, not an account switch.
  // Preserve the per-user decrypted Q4 IndexedDB cache when the same session
  // is restored; only clear it on an explicit sign-out or known account change.
  const hadKnownPreviousUser = previousUserId !== undefined;
  const accountChanged = hadKnownPreviousUser && previousUserId !== nextUserId;

  if (event === "SIGNED_OUT" || (accountChanged && previousUserId)) {
    clearPersistentUserCache(previousUserId);
    clearServiceWorkerImageCacheUser(previousUserId);
  }

  if (event === "SIGNED_IN" || event === "SIGNED_OUT" || accountChanged) {
    clearSignedImageUrlCache();
    clearSharedImageUrlCache();
  }

  activeUserId = nextUserId;
  if (nextUserId) void setServiceWorkerImageCacheUser(nextUserId);
});
