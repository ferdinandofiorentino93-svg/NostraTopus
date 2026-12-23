export const COLLECTIBLE_IMAGE_PREFIX = "/storage/v1/object/sign/collectible-cards/";
export const MAX_IMAGE_CACHE_TTL_SECONDS = 6 * 60 * 60;
export const EXPIRY_SAFETY_SECONDS = 120;

export function isAllowedCollectibleImagePath(pathname) {
  if (typeof pathname !== "string" || !pathname.startsWith(COLLECTIBLE_IMAGE_PREFIX)) return false;
  const encoded = pathname.slice(COLLECTIBLE_IMAGE_PREFIX.length);
  if (!encoded || /%2f|%5c/i.test(encoded)) return false;
  let decoded;
  try { decoded = decodeURIComponent(encoded); } catch { return false; }
  if (decoded.startsWith("/") || decoded.includes("\\") ||
      /[\u0000-\u001f\u007f]/.test(decoded) || !/^[A-Za-z0-9._/-]+$/.test(decoded)) return false;
  if (decoded.split("/").some(part => !part || part === "." || part === "..")) return false;
  return /\.(?:webp|avif|jpe?g|png)$/i.test(decoded);
}

export function getJwtExpiry(token) {
  if (typeof token !== "string") return 0;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return 0;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    const exp = Number(payload?.exp);
    return Number.isSafeInteger(exp) && exp > 0 ? exp : 0;
  } catch { return 0; }
}

export function getImageCacheTtlSeconds(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const expiry = getJwtExpiry(token);
  if (!expiry || !Number.isFinite(nowSeconds)) return 0;
  return Math.max(0, Math.min(MAX_IMAGE_CACHE_TTL_SECONDS, Math.floor(expiry - nowSeconds - EXPIRY_SAFETY_SECONDS)));
}
