import assert from "node:assert/strict";
import test from "node:test";

import {
  isBattlePopupPhase,
  shouldSuppressBattlePopup
} from "../src/topoloni-goat-presentation.js";

test("la battaglia e la finestra di risposta non mostrano pop-up", () => {
  for (const phase of ["battle_phase", "battle", "battle_response", "combat"]) {
    assert.equal(isBattlePopupPhase(phase), true, phase);
    assert.equal(shouldSuppressBattlePopup({ phase }), true, phase);
  }
});

test("le normali fasi di gioco continuano a consentire i pop-up", () => {
  for (const phase of ["draw", "main_1", "main_2", "turn_start", "turn_end", "effect", "result"]) {
    assert.equal(isBattlePopupPhase(phase), false, phase);
    assert.equal(shouldSuppressBattlePopup({ phase }), false, phase);
  }
});

test("anche le reazioni e gli effetti collegati a un attacco restano senza pop-up", () => {
  assert.equal(shouldSuppressBattlePopup({
    phase: "effect",
    _presentationScope: "battle:2:attack-42"
  }), true);
});

test("un evento non legato alla battaglia mantiene il normale riepilogo", () => {
  assert.equal(shouldSuppressBattlePopup({
    type: "card_played",
    phase: "main_1",
    message: "Il giocatore gioca una carta."
  }), false);
});
