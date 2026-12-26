import { supabaseTrafficFetch } from "./supabase";

const DATABASE_NAME = "nostratopus-encrypted-card-pack-cache";
const DATABASE_VERSION = 2;
const STORE_NAME = "packs";

let packCacheDatabasePromise = null;

function openPackCacheDatabase() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (packCacheDatabasePromise) return packCacheDatabasePromise;

  let pending;
  pending = new Promise((resolve) => {
    try {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains("images")) {
          database.createObjectStore("images", { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          if (packCacheDatabasePromise === pending) packCacheDatabasePromise = null;
        };
        resolve(database);
      };
      request.onerror = () => {
        if (packCacheDatabasePromise === pending) packCacheDatabasePromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        if (packCacheDatabasePromise === pending) packCacheDatabasePromise = null;
        resolve(null);
      };
    } catch {
      if (packCacheDatabasePromise === pending) packCacheDatabasePromise = null;
      resolve(null);
    }
  });
  packCacheDatabasePromise = pending;
  return pending;
}

async function readCachedPack(packId) {
  const database = await openPackCacheDatabase();
  if (!database) return null;
  try {
    const value = await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readonly");
      const request = transaction.objectStore(STORE_NAME).get(packId);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
    return value?.bytes instanceof ArrayBuffer ? new Uint8Array(value.bytes) : null;
  } catch {
    return null;
  }
}

const DECRYPTED_IMAGE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DECRYPTED_IMAGE_CACHE_MAX_BYTES = 128 * 1024 * 1024;
const PERSISTED_DECRYPTED_IMAGE_CACHE_MAX_ENTRIES = 180;

function decryptedImageRecordId(userId, packId, path) {
  return [userId, packId, path].map((part) => encodeURIComponent(String(part))).join(":");
}

async function readCachedDecryptedImage(userId, packId, path) {
  const database = await openPackCacheDatabase();
  if (!database || !userId || !packId || !isSafeQ4ImagePath(path)) return null;
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("images", "readwrite");
      const store = transaction.objectStore("images");
      const request = store.get(decryptedImageRecordId(userId, packId, path));
      let cached = null;
      request.onsuccess = () => {
        const value = request.result;
        if (!value || !(value.bytes instanceof ArrayBuffer) ||
            Date.now() - Number(value.cachedAt || 0) > DECRYPTED_IMAGE_CACHE_TTL_MS) {
          if (value) store.delete(value.id);
          return;
        }
        cached = {
          bytes: new Uint8Array(value.bytes),
          contentType: value.contentType || "image/webp"
        };
        store.put({ ...value, lastAccessAt: Date.now() });
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = () => resolve(cached);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    return null;
  }
}

async function deleteCachedDecryptedImage(userId, packId, path) {
  const database = await openPackCacheDatabase();
  if (!database || !userId || !packId || !isSafeQ4ImagePath(path)) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("images", "readwrite");
      transaction.objectStore("images").delete(decryptedImageRecordId(userId, packId, path));
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // Persistent-cache invalidation is best effort; server authorization remains mandatory.
  }
}

async function trimDecryptedImageCache(database) {
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("images", "readwrite");
      const store = transaction.objectStore("images");
      const request = store.getAll();
      request.onsuccess = () => {
        const now = Date.now();
        const records = request.result || [];
        const retained = [];
        for (const record of records) {
          if (!record?.id || !(record.bytes instanceof ArrayBuffer) ||
              now - Number(record.cachedAt || 0) > DECRYPTED_IMAGE_CACHE_TTL_MS) {
            if (record?.id) store.delete(record.id);
          } else {
            retained.push(record);
          }
        }
        retained.sort((a, b) => Number(a.lastAccessAt || a.cachedAt) - Number(b.lastAccessAt || b.cachedAt));
        let totalBytes = retained.reduce((sum, record) => sum + record.bytes.byteLength, 0);
        let totalEntries = retained.length;
        while (totalBytes > DECRYPTED_IMAGE_CACHE_MAX_BYTES || totalEntries > PERSISTED_DECRYPTED_IMAGE_CACHE_MAX_ENTRIES) {
          const oldest = retained.shift();
          if (!oldest) break;
          store.delete(oldest.id);
          totalBytes -= oldest.bytes.byteLength;
          totalEntries -= 1;
        }
      };
      request.onerror = () => reject(request.error);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // Persistent caching is best effort; never block card reveal on quota issues.
  }
}

async function writeCachedDecryptedImage(userId, packId, path, bytes, contentType) {
  if (!userId || !packId || !isSafeQ4ImagePath(path) || !bytes?.byteLength ||
      bytes.byteLength > DECRYPTED_IMAGE_CACHE_MAX_BYTES) return false;
  const database = await openPackCacheDatabase();
  if (!database) return false;
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("images", "readwrite");
      transaction.objectStore("images").put({
        id: decryptedImageRecordId(userId, packId, path),
        userId,
        packId,
        path,
        bytes: bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        contentType: contentType || "image/webp",
        cachedAt: Date.now(),
        lastAccessAt: Date.now()
      });
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    await trimDecryptedImageCache(database);
    return true;
  } catch {
    return false;
  }
}

async function clearPersistentDecryptedImageCache() {
  const database = await openPackCacheDatabase();
  if (!database) return;
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction("images", "readwrite");
      transaction.objectStore("images").clear();
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } catch {
    // Sign-out cleanup is best effort; in-memory object URLs are always revoked.
  }
}

async function writeCachedPack(packId, bytes) {
  const database = await openPackCacheDatabase();
  if (!database) return false;
  try {
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      store.clear();
      const copy = bytes.slice().buffer;
      store.put({ id: packId, bytes: copy, cachedAt: Date.now() });
      transaction.oncomplete = () => resolve(true);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return true;
  } catch {
    return false;
  }
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return bytesToHex(digest);
}

function base64ToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function completePackDownload(pack, supabase) {
  if (!pack?.downloadToken || !supabase) return;
  try {
    const { data, error } = await supabase.rpc("complete_encrypted_card_pack_download", {
      p_pack_id: pack.id,
      p_download_token: pack.downloadToken
    });
    if (error || data !== true) {
      console.warn("Conferma del download del pacchetto cifrato non riuscita:", error || "Token di conferma non valido.");
    }
  } catch (error) {
    console.warn("Conferma del download del pacchetto cifrato non riuscita:", error);
  }
}

async function loadPackBytes(pack, supabase) {
  const inMemory = verifiedPackBytesCache.get(pack.id);
  if (inMemory) {
    await completePackDownload(pack, supabase);
    verifiedPackBytesCache.delete(pack.id);
    verifiedPackBytesCache.set(pack.id, inMemory);
    return inMemory;
  }

  let bytes = await readCachedPack(pack.id);
  if (bytes && await sha256Hex(bytes) === pack.sha256) {
    await completePackDownload(pack, supabase);
    rememberVerifiedPackBytes(pack.id, bytes);
    return bytes;
  }

  if (!pack.signedUrl) {
    if (pack.downloadStatus === "pending") {
      throw new Error("È già in corso un tentativo di download per questo utente. Attendi qualche minuto e riprova.");
    }
    throw new Error("Hai già scaricato il pacchetto dati. Per scaricarlo nuovamente, chiedi l'autorizzazione all'amministratore.");
  }

  const response = await supabaseTrafficFetch(pack.signedUrl, { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Download dell'archivio cifrato non riuscito (" + response.status + ").");
  }
  bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== Number(pack.sizeBytes)) {
    throw new Error("Dimensione dell'archivio cifrato non valida.");
  }
  if (await sha256Hex(bytes) !== pack.sha256) {
    throw new Error("Controllo d'integrità SHA-256 dell'archivio non superato.");
  }
  // A successful first download must be persisted. Otherwise the next visit
  // would silently download the same encrypted archive again.
  const persisted = await writeCachedPack(pack.id, bytes);
  if (!persisted) {
    throw new Error("Il pacchetto cifrato è stato scaricato ma non può essere salvato nell'archivio locale del dispositivo. Per evitare nuovi download, libera spazio o abilita IndexedDB e riprova.");
  }
  await completePackDownload(pack, supabase);
  rememberVerifiedPackBytes(pack.id, bytes);
  return bytes;
}

const pendingPackByteLoads = new Map();
// Keep the last verified encrypted archive in memory for repeated opens in
// this page session. The persistent IndexedDB copy remains the cross-session cache.
const verifiedPackBytesCache = new Map();

function rememberVerifiedPackBytes(packId, bytes) {
  if (!packId || !(bytes instanceof Uint8Array)) return;
  verifiedPackBytesCache.delete(packId);
  verifiedPackBytesCache.set(packId, bytes);
  while (verifiedPackBytesCache.size > 1) {
    const oldestId = verifiedPackBytesCache.keys().next().value;
    if (!oldestId) break;
    verifiedPackBytesCache.delete(oldestId);
  }
}

async function getPackBytes(pack, supabase) {
  const existing = pendingPackByteLoads.get(pack.id);
  if (existing) return existing;
  let pending;
  pending = loadPackBytes(pack, supabase).finally(() => {
    if (pendingPackByteLoads.get(pack.id) === pending) pendingPackByteLoads.delete(pack.id);
  });
  pendingPackByteLoads.set(pack.id, pending);
  return pending;
}

function readPackManifest(bytes, expectedCardCount, totalByteLength = bytes.byteLength) {
  if (bytes.byteLength < 8 ||
      bytes[0] !== 0x4e || bytes[1] !== 0x54 ||
      bytes[2] !== 0x50 || bytes[3] !== 0x4b) {
    throw new Error("Formato del pacchetto NostraTopus non riconosciuto.");
  }
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const manifestLength = header.getUint32(4, false);
  const payloadStart = 8 + manifestLength;
  if (!manifestLength || payloadStart > bytes.byteLength) {
    throw new Error("Indice interno del pacchetto cifrato danneggiato.");
  }

  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(bytes.subarray(8, payloadStart)));
  } catch {
    throw new Error("Manifest del pacchetto cifrato non leggibile.");
  }

  if (manifest?.format !== "NOSTRATOPUS-ENCRYPTED-CARD-PACK" ||
      manifest?.version !== 1 ||
      manifest?.cipher !== "AES-256-GCM" ||
      manifest?.cardCount !== expectedCardCount ||
      !Array.isArray(manifest.entries) ||
      manifest.entries.length !== expectedCardCount) {
    throw new Error("Versione o contenuto del pacchetto cifrato non compatibile.");
  }

  const entries = new Map();
  for (const entry of manifest.entries) {
    if (!entry?.cardId || entries.has(String(entry.cardId)) ||
        !Number.isSafeInteger(entry.offset) || entry.offset < 0 ||
        !Number.isSafeInteger(entry.cipherBytes) || entry.cipherBytes < 16 ||
        !Number.isSafeInteger(entry.plainBytes) || entry.plainBytes <= 0 ||
        typeof entry.iv !== "string" || typeof entry.contentType !== "string") {
      throw new Error("Una voce del manifest del pacchetto non è valida.");
    }
    const start = payloadStart + entry.offset;
    const end = start + entry.cipherBytes;
    if (end > totalByteLength || end < start) {
      throw new Error("Una sezione cifrata del pacchetto è fuori dai limiti del file.");
    }
    entries.set(String(entry.cardId), { ...entry, start, end });
  }
  return { entries, payloadStart };
}

const DECRYPTED_IMAGE_CACHE_MAX_ENTRIES = 180;
const ACTIVE_PACK_METADATA_TTL_MS = 5 * 60 * 1000;
const decryptedImageUrlCache = new Map();
let activeEncryptedPackId = "";
let activeEncryptedPackCheckedAt = 0;
let activeEncryptedImageCacheUserId = "";
let activeEncryptedImageCacheScope = "auto";
let encryptedCardImageCacheGeneration = 0;

function decryptedImageCacheKey(userId, packId, path) {
  return [userId, packId, path].map((part) => encodeURIComponent(String(part))).join(":");
}

function getDecryptedImageUrl(packId, path, userId) {
  if (!userId) return "";
  const key = decryptedImageCacheKey(userId, packId, path);
  const cached = decryptedImageUrlCache.get(key);
  if (!cached) return "";
  decryptedImageUrlCache.delete(key);
  decryptedImageUrlCache.set(key, cached);
  return cached.url;
}

function rememberDecryptedImageUrl(packId, path, bytes, contentType, userId) {
  if (!userId || !packId || !path || !bytes?.byteLength) return "";
  const key = decryptedImageCacheKey(userId, packId, path);
  const existing = decryptedImageUrlCache.get(key);
  if (existing) return existing.url;

  const url = URL.createObjectURL(new Blob([bytes], { type: contentType || "image/webp" }));
  decryptedImageUrlCache.set(key, { url, cachedAt: Date.now(), userId: String(userId) });
  while (decryptedImageUrlCache.size > DECRYPTED_IMAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = decryptedImageUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = decryptedImageUrlCache.get(oldestKey);
    decryptedImageUrlCache.delete(oldestKey);
    if (oldest?.url) URL.revokeObjectURL(oldest.url);
  }
  return url;
}

function updateActiveEncryptedPack(packId, userId = "", accessScope = "auto") {
  activeEncryptedPackId = String(packId || "");
  activeEncryptedPackCheckedAt = Date.now();
  activeEncryptedImageCacheUserId = String(userId || "");
  activeEncryptedImageCacheScope = String(accessScope || "auto");
}

// A same-session fast path: these Blob URLs were already authorized and
// decrypted for this signed-in user. No new token or network request is needed.
export function getCachedEncryptedCardImageUrls(paths, userId) {
  if (!activeEncryptedPackId ||
      !userId ||
      activeEncryptedImageCacheUserId !== String(userId) ||
      activeEncryptedImageCacheScope !== "auto" ||
      Date.now() - activeEncryptedPackCheckedAt >= ACTIVE_PACK_METADATA_TTL_MS ||
      !Array.isArray(paths)) return {};

  const result = {};
  for (const path of new Set(paths.filter(isSafeQ4ImagePath))) {
    const url = getDecryptedImageUrl(activeEncryptedPackId, path, userId);
    if (url) result[path] = url;
  }
  return result;
}

export function clearEncryptedCardImageUrlCache() {
  encryptedCardImageCacheGeneration += 1;
  decryptedImageUrlCache.forEach((value) => {
    if (value?.url) URL.revokeObjectURL(value.url);
  });
  decryptedImageUrlCache.clear();
  activeEncryptedPackId = "";
  activeEncryptedPackCheckedAt = 0;
  activeEncryptedImageCacheUserId = "";
  activeEncryptedImageCacheScope = "auto";
  void clearPersistentDecryptedImageCache();
}

function isSafeQ4ImagePath(path) {
  return typeof path === "string" &&
    path.startsWith("game-q4/") &&
    !path.startsWith("/") &&
    !path.includes("?") &&
    !path.includes("#") &&
    !path.includes(String.fromCharCode(92)) &&
    path.split("/").every((part) => part && part !== "." && part !== "..") &&
    /\.(?:webp|avif|jpe?g|png)$/i.test(path);
}


function forgetDecryptedImageUrl(packId, path, userId) {
  if (!userId) return;
  const key = decryptedImageCacheKey(userId, packId, path);
  const cached = decryptedImageUrlCache.get(key);
  if (!cached) return;
  decryptedImageUrlCache.delete(key);
  if (cached.url) URL.revokeObjectURL(cached.url);
}

export async function clearEncryptedCardImageUrl(path) {
  if (!activeEncryptedPackId || !activeEncryptedImageCacheUserId || !isSafeQ4ImagePath(path)) return;
  const userId = activeEncryptedImageCacheUserId;
  const packId = activeEncryptedPackId;
  forgetDecryptedImageUrl(packId, path, userId);
  await deleteCachedDecryptedImage(userId, packId, path);
}

async function loadEncryptedCardImageBatch(supabase, batch, options) {
  const generation = options.generation;
  const isCurrentGeneration = () => generation === encryptedCardImageCacheGeneration;
  const accessScope = options.accessScope;
  const forceRefreshAll = options.forceRefreshAll;
  const forceRefreshPaths = options.forceRefreshPaths;
  const userId = String(options.userId || "");
  const onImageReady = typeof options.onImageReady === "function" ? options.onImageReady : null;
  const publishImage = (path, url) => {
    if (!url || !isCurrentGeneration() || !onImageReady) return;
    try { onImageReady(path, url); } catch { /* Rendering callbacks must not interrupt image decryption. */ }
  };

  if (!isCurrentGeneration() || !userId) return {};
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const offlineResult = {};
    if (activeEncryptedPackId && activeEncryptedImageCacheUserId === userId) {
      batch.forEach((path) => {
        const url = getDecryptedImageUrl(activeEncryptedPackId, path, userId);
        if (url) offlineResult[path] = url;
      });
    }
    return offlineResult;
  }

  const { data: issued, error: issueError } = await supabase.functions.invoke(
    "issue-encrypted-card-image-tokens",
    { body: { paths: batch, accessScope } }
  );
  if (issueError) throw issueError;
  if (!isCurrentGeneration()) return {};
  if (!issued?.ok) {
    throw new Error(issued?.error || "Il server non ha autorizzato le immagini richieste.");
  }

  // The token endpoint remains the authorization gate on every cold page load.
  // Local decrypted bytes are reused only for paths the server authorizes now.
  const tokens = (Array.isArray(issued.tokens) ? issued.tokens : [])
    .filter((item) =>
      item?.path &&
      batch.includes(item.path) &&
      isSafeQ4ImagePath(item.path) &&
      item?.cardId &&
      item?.token
    );
  const pack = issued.pack;

  // Never activate a cache for a user who has no currently authorized images.
  if (!pack?.id || tokens.length === 0) return {};
  updateActiveEncryptedPack(pack.id, userId, accessScope);

  // Rehydrate decrypted Q4 bytes from this account's IndexedDB cache after the
  // server has issued valid tokens. This avoids redeeming one-use keys again.
  const cacheEligibleTokens = forceRefreshAll
    ? []
    : tokens.filter((tokenRow) => !forceRefreshPaths.has(tokenRow.path));
  if (cacheEligibleTokens.length) {
    await Promise.all(cacheEligibleTokens.map(async (tokenRow) => {
      let cachedUrl = getDecryptedImageUrl(pack.id, tokenRow.path, userId);
      if (!cachedUrl) {
        const persistentImage = await readCachedDecryptedImage(userId, pack.id, tokenRow.path);
        if (persistentImage?.bytes?.byteLength && isCurrentGeneration()) {
          cachedUrl = rememberDecryptedImageUrl(
            pack.id,
            tokenRow.path,
            persistentImage.bytes,
            persistentImage.contentType,
            userId
          );
        }
      }
      if (cachedUrl) publishImage(tokenRow.path, cachedUrl);
      return cachedUrl;
    }));
  }

  const tokensToRedeem = tokens.filter((item) =>
    forceRefreshAll ||
    forceRefreshPaths.has(item.path) ||
    !getDecryptedImageUrl(pack.id, item.path, userId)
  );

  if (tokensToRedeem.length) {
    // The local image cache is a miss only for the paths below. Retrieve the
    // encrypted archive and redeem keys only for those authorized paths.
    const [packBytes, redeemed] = await Promise.all([
      getPackBytes(pack, supabase),
      supabase.functions.invoke(
        "redeem-encrypted-card-image-tokens",
        { body: { tokens: tokensToRedeem.map((item) => item.token) } }
      ).then(({ data, error }) => {
        if (error) throw error;
        if (!data?.ok || !Array.isArray(data.keys)) {
          throw new Error(data?.error || "Il server non ha restituito le chiavi delle carte autorizzate.");
        }
        return data;
      })
    ]);
    if (!isCurrentGeneration()) return {};
    const { entries } = readPackManifest(packBytes, Number(pack.cardCount));

    const keyByCardId = new Map(
      redeemed.keys
        .filter((item) => item?.cardId && typeof item.key === "string" && item.key)
        .map((item) => [String(item.cardId), item.key])
    );

    await Promise.all(tokensToRedeem.map(async (tokenRow) => {
      const cardId = String(tokenRow.cardId);
      const entry = entries.get(cardId);
      const encodedKey = keyByCardId.get(cardId);
      if (!entry || !encodedKey || !isCurrentGeneration()) return;

      const rawKey = base64ToBytes(encodedKey);
      const iv = base64ToBytes(entry.iv);
      if (rawKey.byteLength !== 32 || iv.byteLength !== 12) {
        throw new Error("Materiale di decifratura non valido per la carta " + cardId + ".");
      }
      const cryptoKey = await crypto.subtle.importKey(
        "raw",
        rawKey,
        { name: "AES-GCM" },
        false,
        ["decrypt"]
      );
      const plaintext = await crypto.subtle.decrypt({
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(cardId),
        tagLength: 128
      }, cryptoKey, packBytes.subarray(entry.start, entry.end));

      if (plaintext.byteLength !== entry.plainBytes) {
        throw new Error("Dimensione dell'immagine decifrata non valida per la carta " + cardId + ".");
      }
      if (!isCurrentGeneration()) return;
      if (forceRefreshAll || forceRefreshPaths.has(tokenRow.path)) {
        forgetDecryptedImageUrl(pack.id, tokenRow.path, userId);
      }
      const imageUrl = rememberDecryptedImageUrl(
        pack.id, tokenRow.path, plaintext, entry.contentType, userId
      );
      publishImage(tokenRow.path, imageUrl);
      // Persist only after current server authorization and authenticated
      // decryption. IndexedDB failures never block the current screen.
      void writeCachedDecryptedImage(userId, pack.id, tokenRow.path, plaintext, entry.contentType);
    }));
  }

  const result = {};
  batch.forEach((path) => {
    const url = getDecryptedImageUrl(pack.id, path, userId);
    if (url) result[path] = url;
  });
  return result;
}

const pendingEncryptedImageUrls = new Map();

export async function getEncryptedCardImageUrls(supabase, paths, options = {}) {
  if (!supabase || !Array.isArray(paths) || paths.length === 0) return {};
  const uniquePaths = [...new Set(paths.filter(isSafeQ4ImagePath))];
  if (!uniquePaths.length) return {};

  let userId = "";
  try {
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    userId = String(data?.session?.user?.id || "");
  } catch {
    return {};
  }
  if (!userId) return {};

  const accessScope = ["private", "market"].includes(options?.accessScope)
    ? options.accessScope
    : "auto";
  const forceRefreshPaths = new Set(
    Array.isArray(options?.forceRefreshPaths) ? options.forceRefreshPaths : []
  );
  const forceRefreshAll = options?.forceRefresh === true;

  const generation = encryptedCardImageCacheGeneration;
  const result = {};
  const waits = [];
  const toStart = [];
  const onImageReady = typeof options?.onImageReady === "function" ? options.onImageReady : null;
  const publishImage = (path, url) => {
    if (!url || generation !== encryptedCardImageCacheGeneration || !onImageReady) return;
    try { onImageReady(path, url); } catch { /* Rendering callbacks must not interrupt image loading. */ }
  };

  uniquePaths.forEach((path) => {
    const cachedUrl = activeEncryptedPackId &&
      activeEncryptedImageCacheUserId === userId &&
      activeEncryptedImageCacheScope === accessScope &&
      Date.now() - activeEncryptedPackCheckedAt < ACTIVE_PACK_METADATA_TTL_MS &&
      !forceRefreshAll &&
      !forceRefreshPaths.has(path)
      ? getDecryptedImageUrl(activeEncryptedPackId, path, userId)
      : "";
    if (cachedUrl) {
      result[path] = cachedUrl;
      publishImage(path, cachedUrl);
      return;
    }

    const pendingKey = generation + ":" + userId + ":" + accessScope + ":" + path;
    const existing = pendingEncryptedImageUrls.get(pendingKey);
    if (existing) {
      waits.push(existing.then((url) => {
        if (url) {
          result[path] = url;
          publishImage(path, url);
        }
      }));
      return;
    }
    toStart.push(path);
  });

  for (let offset = 0; offset < toStart.length; offset += 50) {
    const batch = toStart.slice(offset, offset + 50);
    const batchPromise = loadEncryptedCardImageBatch(supabase, batch, {
      generation,
      accessScope,
      forceRefreshAll,
      forceRefreshPaths,
      userId,
      onImageReady: publishImage
    });

    batch.forEach((path) => {
      const pendingKey = generation + ":" + userId + ":" + accessScope + ":" + path;
      let pathPromise;
      pathPromise = batchPromise.then((urls) => urls[path] || "").finally(() => {
        if (pendingEncryptedImageUrls.get(pendingKey) === pathPromise) {
          pendingEncryptedImageUrls.delete(pendingKey);
        }
      });
      pendingEncryptedImageUrls.set(pendingKey, pathPromise);
      waits.push(pathPromise.then((url) => {
        if (url) result[path] = url;
      }));
    });
  }

  await Promise.all(waits);
  if (generation !== encryptedCardImageCacheGeneration) return {};
  return result;
}

export async function loadEncryptedPackImages(supabase, packOpenId, cards, options = {}) {
  const generation = encryptedCardImageCacheGeneration;
  const onImageReady = typeof options?.onImageReady === "function" ? options.onImageReady : null;
  const onImageError = typeof options?.onImageError === "function" ? options.onImageError : null;

  if (!supabase || !packOpenId || !Array.isArray(cards) || cards.length !== 5) {
    throw new Error("Dati dello sbusto non sufficienti per autorizzare le immagini.");
  }

  const { data: issued, error: issueError } = await supabase.functions.invoke(
    "issue-collectible-pack-unlock-tokens",
    { body: { packOpenId } }
  );
  if (issueError) throw issueError;
  if (!issued?.ok || !issued.pack?.id || !issued.pack?.signedUrl ||
      !Array.isArray(issued.tokens) || issued.tokens.length !== 5) {
    throw new Error(issued?.error || "Il server non ha rilasciato i cinque token di sblocco.");
  }

  if (generation !== encryptedCardImageCacheGeneration) throw new Error("Sessione cambiata durante lo sblocco delle immagini.");
  const providedUserId = String(options?.userId || "");
  const imageCacheUserId = providedUserId || String(
    (await supabase.auth.getSession()).data?.session?.user?.id || ""
  );
  if (!imageCacheUserId) throw new Error("Sessione utente non disponibile per la cache privata delle illustrazioni.");
  updateActiveEncryptedPack(issued.pack.id, imageCacheUserId, "auto");

  const tokenRows = [...issued.tokens].sort((a, b) => Number(a.slot) - Number(b.slot));
  if (tokenRows.some((token, index) =>
    Number(token.slot) !== index + 1 ||
    String(token.cardId) !== String(cards[index]?.id)
  )) {
    throw new Error("I token ricevuti non corrispondono alle cinque carte assegnate.");
  }

  // Reuse already-decrypted Q4 artwork before retrieving card blocks or
  // redeeming another one-use key. The persistent cache is partitioned by user and pack.
  const q4Paths = cards.map((card) =>
    card.storage_path
      ? ["game-q4", ...String(card.storage_path).split("/").filter(Boolean)].join("/")
      : ""
  );
  const cachedUrlBySlot = new Map();
  await Promise.all(tokenRows.map(async (token, index) => {
    const path = q4Paths[index];
    if (!path) return;
    let cachedUrl = getDecryptedImageUrl(issued.pack.id, path, imageCacheUserId);
    if (!cachedUrl) {
      const persistentImage = await readCachedDecryptedImage(imageCacheUserId, issued.pack.id, path);
      if (persistentImage?.bytes?.byteLength) {
        cachedUrl = rememberDecryptedImageUrl(
          issued.pack.id,
          path,
          persistentImage.bytes,
          persistentImage.contentType,
          imageCacheUserId
        );
      }
    }
    if (cachedUrl) cachedUrlBySlot.set(Number(token.slot), cachedUrl);
  }));
  const tokensToRedeem = tokenRows.filter((token) => !cachedUrlBySlot.has(Number(token.slot)));

  // The complete encrypted archive is downloaded only on a cache miss.
  // Once saved in IndexedDB, every later opening reads the same local copy;
  // Supabase still issues the authorization tokens and one-use decryption keys.
  const packBytesRequest = tokensToRedeem.length
    ? getPackBytes(issued.pack)
    : Promise.resolve(null);
  const redeemRequest = tokensToRedeem.length
    ? supabase.functions.invoke(
        "redeem-collectible-pack-unlock",
        { body: { tokens: tokensToRedeem.map((token) => token.token) } }
      ).then(({ data, error }) => {
        if (error) throw error;
        if (!data?.ok || !Array.isArray(data.keys) || data.keys.length !== tokensToRedeem.length) {
          throw new Error(data?.error || "Il server non ha restituito le chiavi delle carte autorizzate.");
        }
        return data;
      })
    : Promise.resolve({ keys: [] });

  const [packBytes, redeemed] = await Promise.all([packBytesRequest, redeemRequest]);
  if (generation !== encryptedCardImageCacheGeneration) throw new Error("Sessione cambiata durante lo sblocco delle immagini.");

  const entries = packBytes
    ? readPackManifest(packBytes, Number(issued.pack.cardCount)).entries
    : new Map();
  const fullPackBytes = packBytes;
  const keyBySlot = new Map(
    redeemed.keys
      .filter((item) => Number.isInteger(Number(item?.slot)) && typeof item?.key === "string" && item.key)
      .map((item) => [Number(item.slot), item])
  );
  for (let index = 0; index < cards.length; index += 1) {
    // A cached image has already passed authorization and decryption in this
    // session; it intentionally has no newly redeemed one-use key.
    if (cachedUrlBySlot.has(index + 1)) continue;
    const keyRow = keyBySlot.get(index + 1);
    if (!keyRow || String(keyRow.cardId) !== String(cards[index]?.id)) {
      throw new Error("Le chiavi ricevute non corrispondono alle cinque carte assegnate.");
    }
  }

  // Decrypt independently and publish each image as soon as it is ready.
  // The first revealed card no longer waits for the other four decryptions.
  // Repeated copies share the same in-flight decryption and cached Blob URL.
  const decryptedUrlByCardId = new Map();
  const imageTasks = cards.map((card, index) => {
    const cardId = String(card.id);
    let pending = decryptedUrlByCardId.get(cardId);

    if (!pending) {
      pending = (async () => {
        const q4Path = q4Paths[index];
        const cachedUrl = cachedUrlBySlot.get(index + 1);
        if (cachedUrl) return cachedUrl;

        const entry = entries.get(cardId);
        if (!entry) throw new Error("La carta assegnata non è presente nell'archivio cifrato.");

        const keyRow = keyBySlot.get(index + 1);
        const rawKey = base64ToBytes(keyRow.key);
        const iv = base64ToBytes(entry.iv);
        if (rawKey.byteLength !== 32 || iv.byteLength !== 12) {
          throw new Error("Materiale di decifratura della carta non valido.");
        }

        const cryptoKey = await crypto.subtle.importKey(
          "raw",
          rawKey,
          { name: "AES-GCM" },
          false,
          ["decrypt"]
        );
        const ciphertext = fullPackBytes?.subarray(entry.start, entry.end);
        if (!ciphertext || ciphertext.byteLength !== entry.cipherBytes) {
          throw new Error("Blocco cifrato non disponibile per la carta " + cardId + ".");
        }
        const plaintext = await crypto.subtle.decrypt({
          name: "AES-GCM",
          iv,
          additionalData: new TextEncoder().encode(cardId),
          tagLength: 128
        }, cryptoKey, ciphertext);

        if (plaintext.byteLength !== entry.plainBytes) {
          throw new Error("La dimensione dell'immagine decifrata non corrisponde al manifest.");
        }
        if (generation !== encryptedCardImageCacheGeneration) return "";

        if (q4Path) {
          const cachedOrNewUrl = rememberDecryptedImageUrl(
            issued.pack.id,
            q4Path,
            plaintext,
            entry.contentType,
            imageCacheUserId
          );
          // Persist only after the user-specific server authorization and
          // AES-GCM authentication have succeeded. Do not delay first reveal.
          void writeCachedDecryptedImage(
            imageCacheUserId,
            issued.pack.id,
            q4Path,
            plaintext,
            entry.contentType
          );
          if (cachedOrNewUrl) return cachedOrNewUrl;
        }

        return URL.createObjectURL(new Blob([plaintext], { type: entry.contentType }));
      })();
      decryptedUrlByCardId.set(cardId, pending);
    }

    return pending.then((imageUrl) => {
      if (generation !== encryptedCardImageCacheGeneration) return "";
      if (imageUrl && onImageReady) {
        try { onImageReady(index, imageUrl); } catch { /* UI callbacks must not break decryption. */ }
      }
      return imageUrl || "";
    }).catch((error) => {
      if (onImageError && generation === encryptedCardImageCacheGeneration) {
        try { onImageError(index, error); } catch { /* UI callbacks must not break other cards. */ }
      }
      return "";
    });
  });

  const imageUrls = await Promise.all(imageTasks);
  if (generation !== encryptedCardImageCacheGeneration) return { imageUrls: [], objectUrls: [], packId: issued.pack.id };
  return { imageUrls, objectUrls: [], packId: issued.pack.id };
}
