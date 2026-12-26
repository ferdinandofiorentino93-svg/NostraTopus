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
 * Collect only card faces that can currently be shown on the Goat board.
 * Hidden hands and the remaining decks are deliberately excluded: they are
 * represented by card backs and should not trigger dozens of unnecessary
 * image authorizations. The helper is shared by the host and guest clients.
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

    if (value.hidden === true || value.faceDown === true || value.face_down === true) return;

    const path = getTopoloniGoatCardStoragePath(value);
    if (path) cardsByPath.set(path, value);

    Object.entries(value).forEach(([key, child]) => {
      if (key === "deck" || key === "cardsById" || key === "ownedCards" || key === "log") return;
      visit(child);
    });
  };

  (Array.isArray(gameState.players) ? gameState.players : []).forEach((player) => {
    if (!player || typeof player !== "object") return;
    visit(player.hand);
    visit(player.graveyard);
    visit(player.troops);
    visit(player.commander);
    visit(player.spells);
  });
  visit(gameState.eventZone);
  visit(gameState.battle);
  visit(gameState.pendingRuleResolution);
  visit(gameState.pendingTroopDestroyedSpellEffects);
  return [...cardsByPath.values()];
}
