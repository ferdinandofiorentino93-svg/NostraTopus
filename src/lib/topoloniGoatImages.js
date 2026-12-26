const DIRECT_IMAGE_SCHEME = /^(?:https?:|data:)/i;

export function getTopoloniGoatCardStoragePath(card) {
  if (!card || typeof card !== "object") return "";
  const imageField = card.image_url || card.imageUrl || card.thumbnail_url || card.thumbnailUrl
    || card.art_url || card.artUrl || card.artwork_url || card.artworkUrl;
  const candidate = String(
    card.storage_path || card.storagePath || card.image_storage_path || card.imageStoragePath
      || card.image_path || card.imagePath || card.thumbnail_path || card.thumbnailPath
      || card.art_storage_path || card.artStoragePath || card.art_path || card.artPath
      || card.artwork_path || card.artworkPath || card.asset_path || card.assetPath
      || (!DIRECT_IMAGE_SCHEME.test(String(imageField || "")) && typeof imageField === "string" ? imageField : "")
      || ""
  ).trim();
  return candidate && !DIRECT_IMAGE_SCHEME.test(candidate)
    ? candidate.replace(/^\/+/, "").replace(/^game-q4\//, "")
    : "";
}

export function getTopoloniGoatThumbnailPath(card) {
  const path = getTopoloniGoatCardStoragePath(card);
  return path ? "goat-thumbs/" + path : "";
}

export function getTopoloniGoatCardThumbnailUrl(card, imageUrls = {}) {
  const path = getTopoloniGoatCardStoragePath(card);
  if (!path) return "";
  return imageUrls["goat-thumbs/" + path] || imageUrls["game-q4/" + path] || "";
}

export function getTopoloniGoatCardOriginalUrl(card, imageUrls = {}) {
  const path = getTopoloniGoatCardStoragePath(card);
  if (!path) return "";
  return imageUrls["game-q4/" + path] || imageUrls["goat-thumbs/" + path] || "";
}
