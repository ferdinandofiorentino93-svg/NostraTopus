export const TOPOLONI_GOAT_MATCH_RECOVERY_VERSION = 1;
export const TOPOLONI_GOAT_MATCH_RECOVERY_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const STORAGE_PREFIX = "nostratopus:topoloni-goat:active-match:v1:";

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function storageKey(userId) {
  const id = String(userId || "").trim();
  return id ? STORAGE_PREFIX + encodeURIComponent(id) : null;
}

function isRestorableMatchState(state) {
  return Boolean(
    state
    && ["active", "finished"].includes(state.status)
    && typeof state.phase === "string"
    && typeof state.activePlayerId === "string"
    && Array.isArray(state.players)
    && state.players.length === 2
    && state.players.every(player =>
      player
      && typeof player.id === "string"
      && Array.isArray(player.deck)
      && Array.isArray(player.hand)
      && Array.isArray(player.troops)
      && Array.isArray(player.graveyard)
    )
  );
}

export function saveTopoloniGoatMatch(userId, match, storage, now = Date.now()) {
  const resolvedStorage = resolveStorage(storage);
  const key = storageKey(userId);
  if (!resolvedStorage || !key || !isRestorableMatchState(match?.matchState)) return false;

  const payload = {
    version: TOPOLONI_GOAT_MATCH_RECOVERY_VERSION,
    savedAt: now,
    matchState: match.matchState,
    viewerPlayerId: match.viewerPlayerId || null,
    matchDeckId: String(match.matchDeckId || ""),
    opponentDeckId: String(match.opponentDeckId || "")
  };

  try {
    resolvedStorage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    // Local storage can be disabled or full. Never interrupt the live match.
    return false;
  }
}

export function restoreTopoloniGoatMatch(userId, storage, now = Date.now()) {
  const resolvedStorage = resolveStorage(storage);
  const key = storageKey(userId);
  if (!resolvedStorage || !key) return null;

  try {
    const raw = resolvedStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const savedAt = Number(saved?.savedAt);
    const age = now - savedAt;
    const valid =
      saved?.version === TOPOLONI_GOAT_MATCH_RECOVERY_VERSION
      && Number.isFinite(savedAt)
      && age >= 0
      && age <= TOPOLONI_GOAT_MATCH_RECOVERY_MAX_AGE_MS
      && isRestorableMatchState(saved.matchState);

    if (!valid) {
      resolvedStorage.removeItem(key);
      return null;
    }

    const playerIds = new Set(saved.matchState.players.map(player => player.id));
    const requestedViewer = String(saved.viewerPlayerId || "");
    const viewerPlayerId = playerIds.has(requestedViewer)
      ? requestedViewer
      : saved.matchState.battle?.priorityPlayerId
        || saved.matchState.mulligan?.playerId
        || saved.matchState.activePlayerId;

    return {
      matchState: saved.matchState,
      viewerPlayerId,
      matchDeckId: String(saved.matchDeckId || ""),
      opponentDeckId: String(saved.opponentDeckId || ""),
      savedAt
    };
  } catch {
    try { resolvedStorage.removeItem(key); } catch {}
    return null;
  }
}

export function clearTopoloniGoatMatch(userId, storage) {
  const resolvedStorage = resolveStorage(storage);
  const key = storageKey(userId);
  if (!resolvedStorage || !key) return false;
  try {
    resolvedStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}
