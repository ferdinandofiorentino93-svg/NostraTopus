const DIRECT_IMAGE_URL = /^(?:https?:|data:)/i;

export function getTopoloniGoatCardStoragePath(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) return "";
  const imageField = card.image_url || card.imageUrl ||
    card.thumbnail_url || card.thumbnailUrl ||
    card.art_url || card.artUrl || card.artwork_url || card.artworkUrl;
  const candidate = String(
    card.storage_path || card.storagePath ||
    card.image_storage_path || card.imageStoragePath ||
    card.image_path || card.imagePath ||
    card.thumbnail_path || card.thumbnailPath ||
    card.art_storage_path || card.artStoragePath ||
    card.art_path || card.artPath ||
    card.artwork_path || card.artworkPath ||
    card.asset_path || card.assetPath ||
    (!DIRECT_IMAGE_URL.test(String(imageField || "")) && typeof imageField === "string" ? imageField : "") ||
    ""
  ).trim();
  return candidate && !DIRECT_IMAGE_URL.test(candidate) ? candidate : "";
}

/**
 * Collect card definitions embedded in a serialized match state.
 * Multiplayer clients receive only the authoritative state, not the other
 * player's private catalog, so this scans deck/hand/field/commander and
 * pending-choice zones for card objects and deduplicates by asset path.
 */
export function collectTopoloniGoatMatchCards(gameState) {
  if (!gameState || typeof gameState !== "object") return [];
  const cardsByPath = new Map();
  const visited = new WeakSet();

  const visit = (value) => {
    if (!value || typeof value !== "object" || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }

    const path = getTopoloniGoatCardStoragePath(value);
    if (path) cardsByPath.set(path, value);

    Object.values(value).forEach(visit);
  };

  visit(gameState.cardsById);
  visit(gameState.players);
  visit(gameState.eventZone);
  visit(gameState.battle);
  visit(gameState.pendingRuleResolution);
  visit(gameState.pendingTroopDestroyedSpellEffects);
  return [...cardsByPath.values()];
}
