import { supabaseTrafficFetch } from "./supabase";
import {
  buildByteRangeHeader,
  parseByteContentRange
} from "./packRangeProtocol";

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

async function loadPackBytes(pack) {
  const inMemory = verifiedPackBytesCache.get(pack.id);
  if (inMemory) {
    verifiedPackBytesCache.delete(pack.id);
    verifiedPackBytesCache.set(pack.id, inMemory);
    return inMemory;
  }

  let bytes = await readCachedPack(pack.id);
  if (bytes && await sha256Hex(bytes) === pack.sha256) {
    rememberVerifiedPackBytes(pack.id, bytes);
    return bytes;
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
  // IndexedDB is a device-local cache. If storage is unavailable or full,
  // the current opening still works using the bytes held in memory.
  await writeCachedPack(pack.id, bytes);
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

async function getPackBytes(pack) {
  const existing = pendingPackByteLoads.get(pack.id);
  if (existing) return existing;
  let pending;
  pending = loadPackBytes(pack).finally(() => {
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

async function verifyAndCacheFullPack(pack, bytes) {
  if (bytes.byteLength !== Number(pack.sizeBytes)) {
    throw new Error("Dimensione dell'archivio cifrato non valida.");
  }
  if (await sha256Hex(bytes) !== pack.sha256) {
    throw new Error("Controllo d'integrità SHA-256 dell'archivio non superato.");
  }
  await writeCachedPack(pack.id, bytes);
  rememberVerifiedPackBytes(pack.id, bytes);
  return bytes;
}

/**
 * Fetch only the authenticated encrypted blocks needed for the five drawn cards.
 * If Storage ignores Range, its 200 response is reused as the full archive so
 * the legacy path remains compatible without an extra download.
 */
async function fetchPackCardPayloads(pack, requestedCardIds) {
  const uniqueCardIds = [...new Set((requestedCardIds || []).map(String).filter(Boolean))];
  if (!uniqueCardIds.length) {
    return { entries: new Map(), cipherBytesByCardId: new Map(), fullPackBytes: null };
  }

  // Reuse a previously verified full archive when it is already on this device.
  let cachedPackBytes = verifiedPackBytesCache.get(pack.id) || null;
  if (!cachedPackBytes) {
    const persistedPackBytes = await readCachedPack(pack.id);
    if (persistedPackBytes && await sha256Hex(persistedPackBytes) === pack.sha256) {
      cachedPackBytes = persistedPackBytes;
      rememberVerifiedPackBytes(pack.id, persistedPackBytes);
    }
  }
  if (cachedPackBytes) {
    const { entries } = readPackManifest(cachedPackBytes, pack.cardCount);
    return { entries, cipherBytesByCardId: new Map(), fullPackBytes: cachedPackBytes };
  }

  const firstResponse = await supabaseTrafficFetch(pack.signedUrl, {
    method: "GET",
    headers: { Range: buildByteRangeHeader(0, 65535) },
    cache: "no-store"
  });

  if (firstResponse.status === 200) {
    const fullPackBytes = await verifyAndCacheFullPack(
      pack,
      new Uint8Array(await firstResponse.arrayBuffer())
    );
    const { entries } = readPackManifest(fullPackBytes, pack.cardCount);
    return { entries, cipherBytesByCardId: new Map(), fullPackBytes };
  }

  if (firstResponse.status !== 206) {
    throw new Error("Storage non ha restituito un intervallo valido per il pacchetto cifrato.");
  }

  const firstRangeHeader = firstResponse.headers.get("content-range");
  const firstRange = parseByteContentRange(firstRangeHeader);
  const expectedSize = Number(pack.sizeBytes);
  let manifestBytes = new Uint8Array(await firstResponse.arrayBuffer());
  if ((firstRangeHeader && (!firstRange || firstRange.start !== 0 ||
       firstRange.total !== expectedSize ||
       firstRange.end - firstRange.start + 1 !== manifestBytes.byteLength)) ||
      (!firstRangeHeader && manifestBytes.byteLength > 65536)) {
    // A malformed partial response is not trusted. Use the existing full
    // archive path, which performs the SHA-256 check before decryption.
    const fullPackBytes = await getPackBytes(pack);
    const { entries } = readPackManifest(fullPackBytes, pack.cardCount);
    return { entries, cipherBytesByCardId: new Map(), fullPackBytes };
  }
  let manifestLength = 0;
  let payloadStart = 0;
  if (manifestBytes.byteLength < 8 ||
      manifestBytes[0] !== 0x4e || manifestBytes[1] !== 0x54 ||
      manifestBytes[2] !== 0x50 || manifestBytes[3] !== 0x4b) {
    throw new Error("Intestazione dell'archivio cifrato non valida.");
  }
  manifestLength = new DataView(
    manifestBytes.buffer,
    manifestBytes.byteOffset,
    manifestBytes.byteLength
  ).getUint32(4, false);
  payloadStart = 8 + manifestLength;

  if (!manifestLength || payloadStart > expectedSize) {
    throw new Error("Lunghezza del manifest cifrato non valida.");
  }

  if (manifestBytes.byteLength < payloadStart) {
    const manifestResponse = await supabaseTrafficFetch(pack.signedUrl, {
      method: "GET",
      headers: { Range: buildByteRangeHeader(0, payloadStart - 1) },
      cache: "no-store"
    });
    if (manifestResponse.status === 200) {
      // Some Storage/CDN layers ignore the larger manifest Range. Reuse this
      // full response instead of issuing another complete archive download.
      const fullPackBytes = await verifyAndCacheFullPack(
        pack,
        new Uint8Array(await manifestResponse.arrayBuffer())
      );
      const { entries } = readPackManifest(fullPackBytes, pack.cardCount);
      return { entries, cipherBytesByCardId: new Map(), fullPackBytes };
    }
    if (manifestResponse.status !== 206) {
      const fullPackBytes = await getPackBytes(pack);
      const { entries } = readPackManifest(fullPackBytes, pack.cardCount);
      return { entries, cipherBytesByCardId: new Map(), fullPackBytes };
    }
    const rangeHeader = manifestResponse.headers.get("content-range");
    const range = parseByteContentRange(rangeHeader);
    const returnedManifestBytes = new Uint8Array(await manifestResponse.arrayBuffer());
    if (returnedManifestBytes.byteLength < payloadStart ||
        (rangeHeader && (!range || range.start !== 0 ||
          range.end + 1 !== returnedManifestBytes.byteLength ||
          range.total !== expectedSize))) {
      throw new Error("Intervallo del manifest cifrato incompleto.");
    }
    manifestBytes = returnedManifestBytes;
  }

  const { entries } = readPackManifest(manifestBytes, pack.cardCount, expectedSize);
  const cipherBytesByCardId = new Map();

  await Promise.all(uniqueCardIds.map(async (cardId) => {
    const entry = entries.get(cardId);
    if (!entry) throw new Error("La carta richiesta non è presente nel manifest cifrato.");
    const response = await supabaseTrafficFetch(pack.signedUrl, {
      method: "GET",
      headers: { Range: buildByteRangeHeader(entry.start, entry.end - 1) },
      cache: "no-store"
    });
    if (response.status !== 206) {
      throw new Error("Storage non ha rispettato l'intervallo della carta " + cardId + ".");
    }
    const rangeHeader = response.headers.get("content-range");
    const range = parseByteContentRange(rangeHeader);
    const ciphertext = new Uint8Array(await response.arrayBuffer());
    if (ciphertext.byteLength !== entry.cipherBytes ||
        (rangeHeader && (!range || range.start !== entry.start ||
          range.end !== entry.end - 1 || range.total !== expectedSize ||
          range.end - range.start + 1 !== ciphertext.byteLength))) {
      throw new Error("Intervallo o dimensione del blocco cifrato non coerente per la carta " + cardId + ".");
    }
    cipherBytesByCardId.set(cardId, ciphertext);
  }));

  return { entries, cipherBytesByCardId, fullPackBytes: null };
}


const DECRYPTED_IMAGE_CACHE_MAX_ENTRIES = 180;
const ACTIVE_PACK_METADATA_TTL_MS = 5 * 60 * 1000;
const decryptedImageUrlCache = new Map();
let activeEncryptedPackId = "";
let activeEncryptedPackCheckedAt = 0;
let activeEncryptedImageCacheUserId = "";
let encryptedCardImageCacheGeneration = 0;

function decryptedImageCacheKey(packId, path) {
  return String(packId) + ":" + String(path);
}

function getDecryptedImageUrl(packId, path) {
  const key = decryptedImageCacheKey(packId, path);
  const cached = decryptedImageUrlCache.get(key);
  if (!cached) return "";
  decryptedImageUrlCache.delete(key);
  decryptedImageUrlCache.set(key, cached);
  return cached.url;
}

function rememberDecryptedImageUrl(packId, path, bytes, contentType) {
  if (!packId || !path || !bytes?.byteLength) return "";
  const key = decryptedImageCacheKey(packId, path);
  const existing = decryptedImageUrlCache.get(key);
  if (existing) return existing.url;

  const url = URL.createObjectURL(new Blob([bytes], { type: contentType || "image/webp" }));
  decryptedImageUrlCache.set(key, { url, cachedAt: Date.now() });
  while (decryptedImageUrlCache.size > DECRYPTED_IMAGE_CACHE_MAX_ENTRIES) {
    const oldestKey = decryptedImageUrlCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = decryptedImageUrlCache.get(oldestKey);
    decryptedImageUrlCache.delete(oldestKey);
    if (oldest?.url) URL.revokeObjectURL(oldest.url);
  }
  return url;
}

function updateActiveEncryptedPack(packId, userId = "") {
  activeEncryptedPackId = String(packId || "");
  activeEncryptedPackCheckedAt = Date.now();
  activeEncryptedImageCacheUserId = String(userId || "");
}

// A same-session fast path: these Blob URLs were already authorized and
// decrypted for this signed-in user. No new token or network request is needed.
export function getCachedEncryptedCardImageUrls(paths, userId) {
  if (!activeEncryptedPackId ||
      !userId ||
      activeEncryptedImageCacheUserId !== String(userId) ||
      Date.now() - activeEncryptedPackCheckedAt >= ACTIVE_PACK_METADATA_TTL_MS ||
      !Array.isArray(paths)) return {};

  const result = {};
  for (const path of new Set(paths.filter(isSafeQ4ImagePath))) {
    const url = getDecryptedImageUrl(activeEncryptedPackId, path);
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


function forgetDecryptedImageUrl(packId, path) {
  const key = decryptedImageCacheKey(packId, path);
  const cached = decryptedImageUrlCache.get(key);
  if (!cached) return;
  decryptedImageUrlCache.delete(key);
  if (cached.url) URL.revokeObjectURL(cached.url);
}

export function clearEncryptedCardImageUrl(path) {
  if (!activeEncryptedPackId || !isSafeQ4ImagePath(path)) return;
  forgetDecryptedImageUrl(activeEncryptedPackId, path);
}

async function loadEncryptedCardImageBatch(supabase, batch, options) {
  const generation = options.generation;
  const isCurrentGeneration = () => generation === encryptedCardImageCacheGeneration;
  const accessScope = options.accessScope;
  const forceRefreshAll = options.forceRefreshAll;
  const forceRefreshPaths = options.forceRefreshPaths;

  if (!isCurrentGeneration()) return {};
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const offlineResult = {};
    if (activeEncryptedPackId) {
      batch.forEach((path) => {
        const url = getDecryptedImageUrl(activeEncryptedPackId, path);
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

  const tokens = (Array.isArray(issued.tokens) ? issued.tokens : [])
    .filter((item) => item?.path && item?.cardId && item?.token);
  const pack = issued.pack;

  // No authorized keys means no package download and no attempt to decrypt.
  if (!pack?.id || tokens.length === 0 || !pack.signedUrl) {
    if (pack?.id && isCurrentGeneration()) updateActiveEncryptedPack(pack.id);
    return {};
  }

  updateActiveEncryptedPack(pack.id);
  const packBytes = await getPackBytes(pack);
  if (!isCurrentGeneration()) return {};
  const { entries } = readPackManifest(packBytes, Number(pack.cardCount));

  const tokensToRedeem = tokens.filter((item) =>
    forceRefreshAll || forceRefreshPaths.has(item.path) || !getDecryptedImageUrl(pack.id, item.path)
  );

  if (tokensToRedeem.length) {
    const { data: redeemed, error: redeemError } = await supabase.functions.invoke(
      "redeem-encrypted-card-image-tokens",
      { body: { tokens: tokensToRedeem.map((item) => item.token) } }
    );
    if (redeemError) throw redeemError;
    if (!redeemed?.ok || !Array.isArray(redeemed.keys)) {
      throw new Error(redeemed?.error || "Il server non ha restituito le chiavi delle carte autorizzate.");
    }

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
      if (forceRefreshAll || forceRefreshPaths.has(tokenRow.path)) {
        forgetDecryptedImageUrl(pack.id, tokenRow.path);
      }
      if (isCurrentGeneration()) rememberDecryptedImageUrl(pack.id, tokenRow.path, plaintext, entry.contentType);
    }));
  }

  const result = {};
  batch.forEach((path) => {
    const url = getDecryptedImageUrl(pack.id, path);
    if (url) result[path] = url;
  });
  return result;
}

const pendingEncryptedImageUrls = new Map();

export async function getEncryptedCardImageUrls(supabase, paths, options = {}) {
  if (!supabase || !Array.isArray(paths) || paths.length === 0) return {};
  const uniquePaths = [...new Set(paths.filter(isSafeQ4ImagePath))];
  if (!uniquePaths.length) return {};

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

  uniquePaths.forEach((path) => {
    const cachedUrl = activeEncryptedPackId &&
      Date.now() - activeEncryptedPackCheckedAt < ACTIVE_PACK_METADATA_TTL_MS &&
      !forceRefreshAll &&
      !forceRefreshPaths.has(path)
      ? getDecryptedImageUrl(activeEncryptedPackId, path)
      : "";
    if (cachedUrl) {
      result[path] = cachedUrl;
      return;
    }

    const pendingKey = generation + ":" + accessScope + ":" + path;
    const existing = pendingEncryptedImageUrls.get(pendingKey);
    if (existing) {
      waits.push(existing.then((url) => {
        if (url) result[path] = url;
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
      forceRefreshPaths
    });

    batch.forEach((path) => {
      const pendingKey = generation + ":" + accessScope + ":" + path;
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
  updateActiveEncryptedPack(issued.pack.id, imageCacheUserId);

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
    let cachedUrl = getDecryptedImageUrl(issued.pack.id, path);
    if (!cachedUrl) {
      const persistentImage = await readCachedDecryptedImage(imageCacheUserId, issued.pack.id, path);
      if (persistentImage?.bytes?.byteLength) {
        cachedUrl = rememberDecryptedImageUrl(
          issued.pack.id,
          path,
          persistentImage.bytes,
          persistentImage.contentType
        );
      }
    }
    if (cachedUrl) cachedUrlBySlot.set(Number(token.slot), cachedUrl);
  }));
  const tokensToRedeem = tokenRows.filter((token) => !cachedUrlBySlot.has(Number(token.slot)));

  // Fetch only the encrypted blocks for cards that are not already cached.
  // The token redemption and the manifest/range reads run in parallel.
  const payloadsRequest = tokensToRedeem.length
    ? fetchPackCardPayloads(issued.pack, tokensToRedeem.map((token) => token.cardId))
    : Promise.resolve({
        entries: new Map(),
        cipherBytesByCardId: new Map(),
        fullPackBytes: null
      });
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

  const [payloads, redeemed] = await Promise.all([payloadsRequest, redeemRequest]);
  if (generation !== encryptedCardImageCacheGeneration) throw new Error("Sessione cambiata durante lo sblocco delle immagini.");

  const { entries, cipherBytesByCardId, fullPackBytes } = payloads;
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
        const ciphertext = fullPackBytes
          ? fullPackBytes.subarray(entry.start, entry.end)
          : cipherBytesByCardId.get(cardId);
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
            entry.contentType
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
