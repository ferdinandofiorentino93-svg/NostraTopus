import { supabase } from "./supabase";

const BUCKET = "collectible-cards";
const SIGNED_URL_TTL_SECONDS = 60 * 60;
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;

const signedUrlCache = new Map();
const pendingUrlRequests = new Map();
const pathGenerations = new Map();
let cacheGeneration = 0;

function getCachedUrl(path) {
  const cached = signedUrlCache.get(path);
  if (!cached) return "";

  if (cached.expiresAt - Date.now() <= REFRESH_BEFORE_EXPIRY_MS) {
    signedUrlCache.delete(path);
    return "";
  }

  return cached.url;
}

async function signPaths(paths, requestGeneration) {
  const signedByPath = new Map();
  if (!supabase || paths.length === 0) return signedByPath;

  const generationsAtStart = new Map(
    paths.map((path) => [path, pathGenerations.get(path) || 0])
  );

  let signedData = null;
  let signedError = null;

  try {
    const response = await supabase.storage
      .from(BUCKET)
      .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS);
    signedData = response?.data || null;
    signedError = response?.error || null;
  } catch (error) {
    signedError = error;
  }

  if (signedError) {
    console.warn("Firma multipla delle immagini non disponibile:", signedError.message || signedError);
  }

  const signedItems = Array.isArray(signedData)
    ? signedData
    : Array.isArray(signedData?.signedUrls)
      ? signedData.signedUrls
      : [];

  signedItems.forEach((item, index) => {
    const path = item?.path || paths[index];
    if (path && item?.signedUrl) signedByPath.set(path, item.signedUrl);
  });

  // Recover only missing entries. A partial batch response must not block
  // the rest of the catalog or force already-signed paths to be signed again.
  const missingPaths = paths.filter((path) => !signedByPath.has(path));
  if (missingPaths.length) {
    const recovered = await Promise.all(missingPaths.map(async (path) => {
      try {
        const { data, error } = await supabase.storage
          .from(BUCKET)
          .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);

        if (error || !data?.signedUrl) {
          console.warn(
            "Immagine privata non disponibile:",
            path,
            error?.message || "URL firmato non restituito."
          );
          return [path, ""];
        }

        return [path, data.signedUrl];
      } catch (error) {
        console.warn("Immagine privata non disponibile:", path, error?.message || error);
        return [path, ""];
      }
    }));

    recovered.forEach(([path, url]) => {
      if (url) signedByPath.set(path, url);
    });
  }

  if (requestGeneration === cacheGeneration) {
    const expiresAt = Date.now() + SIGNED_URL_TTL_SECONDS * 1000;
    signedByPath.forEach((url, path) => {
      if ((pathGenerations.get(path) || 0) === generationsAtStart.get(path)) {
        signedUrlCache.set(path, { url, expiresAt });
      }
    });
  }

  return signedByPath;
}

export async function getSignedImageUrls(paths) {
  if (!supabase || !Array.isArray(paths) || paths.length === 0) return {};

  const uniquePaths = [...new Set(paths.filter((path) => typeof path === "string" && path.trim()))];
  if (uniquePaths.length === 0) return {};

  const result = {};
  const pathsToSign = [];

  uniquePaths.forEach((path) => {
    const cachedUrl = getCachedUrl(path);
    if (cachedUrl) {
      result[path] = cachedUrl;
    } else if (!pendingUrlRequests.has(path)) {
      pathsToSign.push(path);
    }
  });

  if (pathsToSign.length) {
    const requestGeneration = cacheGeneration;
    const batchPromise = signPaths(pathsToSign, requestGeneration);

    pathsToSign.forEach((path) => {
      let pathPromise;
      pathPromise = batchPromise
        .then((signedByPath) => signedByPath.get(path) || "")
        .finally(() => {
          if (pendingUrlRequests.get(path) === pathPromise) {
            pendingUrlRequests.delete(path);
          }
        });
      pendingUrlRequests.set(path, pathPromise);
    });
  }

  await Promise.all(uniquePaths.map(async (path) => {
    if (result[path]) return;

    const pending = pendingUrlRequests.get(path);
    if (pending) {
      const url = await pending;
      if (url) result[path] = url;
      return;
    }

    // Another request may have completed while this batch was being prepared.
    const cachedUrl = getCachedUrl(path);
    if (cachedUrl) result[path] = cachedUrl;
  }));

  return result;
}

export async function getSignedImageUrl(path) {
  if (!path) return "";
  const urls = await getSignedImageUrls([path]);
  return urls[path] || "";
}

export async function refreshSignedImageUrl(path) {
  if (!path || !supabase) return "";

  pathGenerations.set(path, (pathGenerations.get(path) || 0) + 1);
  signedUrlCache.delete(path);
  pendingUrlRequests.delete(path);

  return getSignedImageUrl(path);
}

export function clearSignedImageUrlCache() {
  cacheGeneration += 1;
  signedUrlCache.clear();
  pendingUrlRequests.clear();
  pathGenerations.clear();
}

// Signed URLs are bearer links. Never reuse one across different login sessions.
supabase?.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
    clearSignedImageUrlCache();
  }
});
