const BATTLE_POPUP_PHASES = new Set([
  "battle_phase",
  "battle",
  "battle_response",
  "combat"
]);

export function isBattlePopupPhase(phase) {
  return BATTLE_POPUP_PHASES.has(String(phase ?? "").trim().toLowerCase());
}

// The scope is attached to the attack declaration and to every subsequent
// reaction/effect log row until the turn advances beyond the battle phase.
export function shouldSuppressBattlePopup(entry) {
  return isBattlePopupPhase(entry?.phase) || Boolean(entry?._presentationScope);
}
