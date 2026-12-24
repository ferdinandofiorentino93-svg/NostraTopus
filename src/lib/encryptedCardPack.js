import { supabaseTrafficFetch } from "./supabase";
import { cacheDecryptedCardImages, getGameImagePath } from "./storageImages";

const DATABASE_NAME = "nostratopus-encrypted-card-pack-cache";
const DATABASE_VERSION = 1;
const STORE_NAME = "packs";

function openPackCacheDatabase() {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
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
  } finally {
    database.close();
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
  } finally {
    database.close();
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

async function getPackBytes(pack) {
  let bytes = await readCachedPack(pack.id);
  if (bytes && await sha256Hex(bytes) === pack.sha256) return bytes;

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
  return bytes;
}

function readPackManifest(bytes, expectedCardCount) {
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
    if (end > bytes.byteLength || end < start) {
      throw new Error("Una sezione cifrata del pacchetto è fuori dai limiti del file.");
    }
    entries.set(String(entry.cardId), { ...entry, start, end });
  }
  return { entries, payloadStart };
}

export async function loadEncryptedPackImages(supabase, packOpenId, cards) {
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

  const packBytes = await getPackBytes(issued.pack);
  const { entries } = readPackManifest(packBytes, issued.pack.cardCount);
  const tokenRows = [...issued.tokens].sort((a, b) => Number(a.slot) - Number(b.slot));
  if (tokenRows.some((token, index) =>
    Number(token.slot) !== index + 1 ||
    String(token.cardId) !== String(cards[index]?.id)
  )) {
    throw new Error("I token ricevuti non corrispondono alle cinque carte assegnate.");
  }

  const createdUrls = new Set();
  const urlsByCardId = new Map();
  const decryptedImageCacheRows = [];
  try {
    const imageUrls = await Promise.all(tokenRows.map(async (token, index) => {
      const { data: unlocked, error: unlockError } = await supabase.functions.invoke(
        "redeem-collectible-pack-unlock",
        { body: { token: token.token } }
      );
      if (unlockError) throw unlockError;
      if (!unlocked?.ok ||
          String(unlocked.cardId) !== String(cards[index].id) ||
          Number(unlocked.slot) !== index + 1 ||
          typeof unlocked.key !== "string") {
        throw new Error(unlocked?.error || "Il server ha rifiutato il token della carta " + (index + 1) + ".");
      }

      const cardId = String(cards[index].id);
      const existingUrl = urlsByCardId.get(cardId);
      if (existingUrl) return existingUrl;

      const entry = entries.get(cardId);
      if (!entry) throw new Error("La carta assegnata non è presente nell'archivio cifrato.");
      const rawKey = base64ToBytes(unlocked.key);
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
      const plaintext = await crypto.subtle.decrypt({
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(cardId),
        tagLength: 128
      }, cryptoKey, packBytes.subarray(entry.start, entry.end));

      if (plaintext.byteLength !== entry.plainBytes) {
        throw new Error("La dimensione dell'immagine decifrata non corrisponde al manifest.");
      }
      const q4Path = getGameImagePath(cards[index]?.storage_path, "q4");
      if (q4Path) {
        decryptedImageCacheRows.push({ path: q4Path, bytes: plaintext, contentType: entry.contentType });
      }
      const objectUrl = URL.createObjectURL(new Blob([plaintext], { type: entry.contentType }));
      createdUrls.add(objectUrl);
      urlsByCardId.set(cardId, objectUrl);
      return objectUrl;
    }));
    // Seed the shared Service Worker cache with the authorized plaintext Q4 images.
    void cacheDecryptedCardImages(decryptedImageCacheRows).then((result) => {
      if (decryptedImageCacheRows.length && (!result?.ok || result.stored < decryptedImageCacheRows.length)) {
        console.warn("Una o più immagini dello sbusto non sono state copiate nella cache condivisa.");
      }
    }).catch((cacheError) => {
      console.warn("Cache condivisa delle immagini cifrate non disponibile:", cacheError?.message || cacheError);
    });
    return { imageUrls, objectUrls: [...createdUrls], packId: issued.pack.id };
  } catch (error) {
    createdUrls.forEach((url) => URL.revokeObjectURL(url));
    throw error;
  }
}
