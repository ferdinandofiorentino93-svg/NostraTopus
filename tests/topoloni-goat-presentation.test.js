import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  isBattlePopupPhase,
  shouldSuppressBattlePopup
} from "../src/topoloni-goat-presentation.js";

const goatRulebookSource = readFileSync(
  new URL("../src/TopoloniGoatRulebook.jsx", import.meta.url),
  "utf8"
);

const goatMatchUiSource = readFileSync(
  new URL("../src/TopoloniGoatMatchUI.jsx", import.meta.url),
  "utf8"
);
const goatStyleSource = readFileSync(
  new URL("../src/topoloni-goat.css", import.meta.url),
  "utf8"
);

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

test("il regolamento riflette le classificazioni correnti di Spell ed Eventi", () => {
  assert.match(goatRulebookSource, /Le 12 carte Evento sono:/);
  assert.match(goatRulebookSource, /Le 12 Spell sono:/);
  assert.match(goatRulebookSource, /My Secret \(#42\)/);
  assert.match(goatRulebookSource, /Final Battle \(#54\)/);
  assert.match(goatRulebookSource, /Lesbian Love \(#56\)/);
  assert.match(goatRulebookSource, /Ti presto 5 euro \(#79\)/);
  assert.match(goatRulebookSource, /Giavengers \(#80\)/);
  assert.doesNotMatch(goatRulebookSource, /Le 10 carte Evento|Le 14 Spell/);
  assert.doesNotMatch(goatRulebookSource, /Becoming Holmes costa 2 Aura e prepara un effetto una tantum/);
});

test("Lady Furiosa mostra una scelta compatta e permette di toccare direttamente la carta da scartare", () => {
  assert.match(goatMatchUiSource, /topoloni-goat-lady-furiosa-overlay/);
  assert.match(goatMatchUiSource, /role="dialog" aria-modal="true"/);
  assert.match(goatMatchUiSource, /pendingRuleResolution\.playerId === playerId && fieldPlayer\.id === playerId/);
  assert.match(goatMatchUiSource, /Scegli la carta da scartare/);
  assert.match(goatMatchUiSource, /setLadyFuriosaChoiceType\(handCount \? "discard" : deckCount \? "mill" : ""\)/);
  assert.match(goatMatchUiSource, /getTopoloniGoatCardThumbnailUrl\(card, imageUrls\)/);
  assert.match(goatMatchUiSource, /setLadyFuriosaDiscardChoiceId\(card\.instanceId\)/);
  assert.match(goatMatchUiSource, /type: ladyFuriosaChoiceType/);
  assert.match(goatStyleSource, /\.topoloni-goat-lady-furiosa-dialog/);
  assert.match(goatStyleSource, /\.topoloni-goat-lady-furiosa-cards/);
  assert.match(goatStyleSource, /overflow-x:auto;overflow-y:hidden/);
  assert.match(goatStyleSource, /flex:0 0 76px/);
  assert.doesNotMatch(goatStyleSource, /\.topoloni-goat-lady-furiosa-cards\{grid-template-columns/);
});

test("l'Omega delle Truppe è mostrato in un indicatore leggibile e contro-ruotato sul campo avversario", () => {
  assert.match(goatMatchUiSource, /className="topoloni-goat-omega-badge"/);
  assert.match(goatMatchUiSource, /fieldPlayer\.commander\.zone !== "field"/);
  assert.match(goatMatchUiSource, /Omega " \+ getEffectiveOmegaValue/);
  assert.match(goatStyleSource, /\.topoloni-goat-live-field\.is-opponent .*\.topoloni-goat-omega-badge/);
  assert.match(goatStyleSource, /\.topoloni-goat-live-commander-card>\.topoloni-goat-omega-badge/);
  assert.match(goatStyleSource, /\.topoloni-goat-live-commander-card>\.topoloni-goat-omega-badge\{display:grid!important\}/);
  assert.match(goatStyleSource, /transform:rotate\(180deg\)/);
  assert.match(goatStyleSource, /min-width:44px;height:30px/);
  assert.match(goatStyleSource, /font-size:clamp\(\.82rem,1\.35vw,1\.04rem\)/);
});
