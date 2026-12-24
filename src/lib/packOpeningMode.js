export const PACK_BUTTON_OPENING_DURATION_MS = 1420;

/**
 * Decide whether the explicit "Apri pacchetto" button must claim a new pack
 * or simply replay the local opening animation.
 *
 * Admin previews and already-prepared receipts must never trigger the draw RPC.
 */
export function resolvePackButtonOpeningMode({
  adminForcedPreview = false,
  packOpenId = null
} = {}) {
  if (adminForcedPreview) return "admin-preview";
  if (typeof packOpenId === "string" && packOpenId.trim()) return "replay";
  return "official";
}
