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

test("il lancio della moneta mostra l'esito prima di rendere disponibile il Mulligan", () => {
  assert.match(goatMatchUiSource, /isCoinTossPhase/);
  assert.match(goatMatchUiSource, /Scegli testa o croce/);
  assert.match(goatMatchUiSource, /LANCIA LA MONETA/);
  assert.match(goatMatchUiSource, /coinTossResultKey/);
  assert.match(goatMatchUiSource, /LANCIO COMPLETATO · PRIMA DEL MULLIGAN/);
  assert.match(goatMatchUiSource, /CONTINUA AL MULLIGAN/);
  assert.match(goatMatchUiSource, /!showCoinTossResult && isMulliganPhase/);
});

test("la scelta obbligatoria di Scarta la prigione è visibile subito sotto l'intestazione", () => {
  const headerIndex = goatMatchUiSource.indexOf("</header>", goatMatchUiSource.indexOf("topoloni-goat-live-header"));
  const promptIndex = goatMatchUiSource.indexOf("topoloni-goat-prigione-priority");
  const phaseProgressIndex = goatMatchUiSource.indexOf("topoloni-goat-turn-progress");
  assert.ok(headerIndex >= 0 && promptIndex > headerIndex);
  assert.ok(promptIndex < phaseProgressIndex);
  assert.match(goatMatchUiSource, /role="alert" aria-live="assertive"/);
  assert.match(goatMatchUiSource, /Scarta carta/);
  assert.match(goatMatchUiSource, /Distruggi personaggio/);
  assert.match(goatStyleSource, /\.topoloni-goat-prigione-priority/);
});

test("le fasi di battaglia sono riconosciute dal filtro dei riepiloghi ordinari", () => {
  for (const phase of ["battle_phase", "battle", "battle_response", "combat"]) {
    assert.equal(isBattlePopupPhase(phase), true, phase);
    assert.equal(shouldSuppressBattlePopup({ phase }), true, phase);
  }
});

test("gli effetti generati durante la battaglia vengono messi in coda e mostrati", () => {
  assert.ok(goatMatchUiSource.includes("isSpellPresentationEntry(entry) || isVisibleEffectEntry(entry)"));
  assert.ok(goatMatchUiSource.includes('activePresentation.type === "effect"'));
  assert.ok(goatMatchUiSource.includes("topoloni-goat-comic-notice"));
});

test("i risultati delle monete e dei dadi hanno una conferma visiva dedicata", () => {
  assert.ok(goatMatchUiSource.includes("lancia una moneta:"));
  assert.ok(goatMatchUiSource.includes("Lancio del D"));
  assert.ok(goatMatchUiSource.includes("topoloni-goat-effect-result"));
  assert.ok(goatStyleSource.includes(".topoloni-goat-effect-result"));
});

test("gli attacchi disponibili e gli scudi bersagliabili sono evidenziati", () => {
  assert.ok(goatMatchUiSource.includes("availableAttackers"));
  assert.ok(goatMatchUiSource.includes("is-attackable"));
  assert.ok(goatMatchUiSource.includes("BERSAGLIO DISPONIBILE"));
  assert.ok(goatStyleSource.includes(".topoloni-goat-live-troop-card.is-attack-selectable::after"));
  assert.ok(goatStyleSource.includes(".topoloni-goat-live-shields.is-attackable"));
  assert.ok(goatMatchUiSource.includes("ATTACCA DIRETTAMENTE GLI SCUDI"));
});
test("le normali fasi di gioco continuano a consentire i pop-up", () => {
  for (const phase of ["draw", "main_1", "main_2", "turn_start", "turn_end", "effect", "result"]) {
    assert.equal(isBattlePopupPhase(phase), false, phase);
    assert.equal(shouldSuppressBattlePopup({ phase }), false, phase);
  }
});

test("le reazioni e gli effetti collegati a un attacco restano associati al relativo ambito", () => {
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

test("il regolamento è una guida rapida e riflette le regole attuali", () => {
  assert.match(goatRulebookSource, /GAME_RULES\.requiredDeckTroops/);
  assert.match(goatRulebookSource, /GAME_RULES\.requiredDeckSpells/);
  assert.match(goatRulebookSource, /GAME_RULES\.requiredDeckEvents/);
  assert.match(goatRulebookSource, /una sola copia di ogni Spell e di ogni Evento/i);
  assert.match(goatRulebookSource, /Dignitosa/);
  assert.match(goatRulebookSource, /CMP/);
  assert.match(goatRulebookSource, /Profetica/);
  assert.match(goatRulebookSource, /Omega effettiva/);
  assert.match(goatRulebookSource, /Single Player/);
  assert.match(goatRulebookSource, /parte da 0 punti/);
  assert.doesNotMatch(goatRulebookSource, /Le 12 carte Evento sono:|Le 12 Spell sono:|Regole ancora aperte/);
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
