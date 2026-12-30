import assert from "node:assert/strict";
import test from "node:test";

import { buildSynergyDeck } from "../src/topoloni-goat-ai.js";
import {
  GOAT_ML_FEATURE_SCHEMA,
  encodeGoatDeckFeatures,
  encodeGoatStateFeatures,
  getActiveGoatMlModel,
  predictGoatDeckWinRate,
  predictGoatStateValue,
  setActiveGoatMlModel,
  trainGoatMlModel,
  validateGoatMlModel
} from "../src/topoloni-goat-ml.js";

function makeCatalogue() {
  const troops = [];
  const families = ["ferdi", "samu", "furiosa", "giorgia", "ivan"];
  const rarities = ["non-dignitosa", "dignitosa", "cmp", "profetica"];
  families.forEach((family, familyIndex) => {
    rarities.forEach((rarity, rarityIndex) => {
      troops.push({
        id: family + "-" + rarity,
        name: family + " " + rarity,
        game_type: "troop",
        character_family: family,
        rarity_key: rarity,
        aura_cost: 1 + rarityIndex,
        omega: 2 + familyIndex + rarityIndex,
        effect_id: familyIndex % 2 ? "draw_and_recover" : "team_omega_buff",
        goat_effect_description: familyIndex % 2 ? "Recupera carte dal cimitero e pesca" : "Aumenta Omega della famiglia"
      });
    });
  });
  const spells = Array.from({ length: 7 }, (_, index) => ({
    id: "spell-" + index,
    name: "Spell " + index,
    game_type: "spell",
    aura_cost: 1,
    effect_id: "spell_effect_" + index,
    goat_effect_description: index % 2 ? "Distrugge una truppa nemica" : "Pesca e aumenta Omega"
  }));
  const events = Array.from({ length: 5 }, (_, index) => ({
    id: "event-" + index,
    name: "Evento " + index,
    game_type: "event",
    aura_cost: 0,
    effect_id: "event_effect_" + index,
    goat_effect_description: index % 2 ? "Recupera dal cimitero" : "Bonus Omega alle truppe"
  }));
  const commanders = [{
    id: "commander-ml",
    name: "Commander ML",
    game_type: "commander",
    rarity_key: "profetica",
    aura_cost: 6,
    omega: 5,
    commander_passive_effect_id: "commander_team_draw"
  }];
  return [...troops, ...spells, ...events, ...commanders];
}

function makeState() {
  return {
    status: "active",
    phase: "main",
    turnNumber: 4,
    mainPhaseNumber: 1,
    activePlayerId: "p1",
    players: [
      {
        id: "p1", shields: 3, aura: 4, auraTapped: 1,
        hand: [{ game_type: "troop", aura_cost: 2 }, { game_type: "spell", aura_cost: 1 }],
        deck: Array(12).fill({ game_type: "troop" }),
        graveyard: [{ game_type: "troop" }],
        troops: [{ instanceId: "p1-t1", game_type: "troop", omega: 4, aura_cost: 2, rarity_key: "cmp", character_family: "ferdi", effect_id: "draw" }, null, null],
        commander: { zone: "commander", card: { game_type: "commander", omega: 5, aura_cost: 6 } }
      },
      {
        id: "p2", shields: 2, aura: 3, auraTapped: 2,
        hand: [{ game_type: "troop", aura_cost: 3 }],
        deck: Array(9).fill({ game_type: "spell" }),
        graveyard: [],
        troops: [null, { instanceId: "p2-t1", game_type: "troop", omega: 3, aura_cost: 2, rarity_key: "dignitosa" }, null],
        commander: { zone: "commander", card: { game_type: "commander", omega: 5, aura_cost: 6 } }
      }
    ]
  };
}

test("gli encoder ML producono vettori versionati, finiti e di dimensione stabile", () => {
  const catalogue = makeCatalogue();
  const deck = buildSynergyDeck(catalogue, catalogue.filter(card => card.game_type === "commander"));
  const stateFeatures = encodeGoatStateFeatures(makeState(), "p1", "p2");
  const deckFeatures = encodeGoatDeckFeatures(deck, catalogue);

  assert.equal(stateFeatures.length, GOAT_ML_FEATURE_SCHEMA.stateValueSize);
  assert.equal(deckFeatures.length, GOAT_ML_FEATURE_SCHEMA.deckValueSize);
  assert.ok(stateFeatures.every(Number.isFinite));
  assert.ok(deckFeatures.every(Number.isFinite));
  assert.equal(deckFeatures[0], 1);
  assert.equal(deckFeatures[1], 1);
  assert.equal(deckFeatures[2], 1);
});

test("il deck builder può esplorare archetipi e limitare la scelta a un Commander richiesto", () => {
  const catalogue = makeCatalogue();
  const commander = catalogue.find(card => card.id === "commander-ml");
  const first = buildSynergyDeck(catalogue, [commander], { candidateIndex: 0, commanderId: commander.id });
  const second = buildSynergyDeck(catalogue, [commander], { candidateIndex: 1, commanderId: commander.id });
  const troopsA = new Set(first.cards.filter(entry => entry.card_id.includes("-non-dignitosa")).map(entry => entry.card_id));
  const troopsB = new Set(second.cards.filter(entry => entry.card_id.includes("-non-dignitosa")).map(entry => entry.card_id));

  assert.equal(first.cards.length, 20);
  assert.equal(second.cards.length, 20);
  assert.equal(first.commander_card_id, commander.id);
  assert.equal(second.commander_card_id, commander.id);
  assert.ok([...troopsA].some(id => !troopsB.has(id)) || [...troopsB].some(id => !troopsA.has(id)),
    "candidateIndex deve poter campionare combinazioni di famiglie diverse");
});

test("il trainer crea due reti compatibili e il runtime usa entrambe le previsioni", () => {
  const records = [];
  for (let index = 0; index < 48; index += 1) {
    const stateFeatures = Array(64).fill(0);
    stateFeatures[0] = index / 47;
    stateFeatures[1] = 1 - index / 47;
    records.push({
      task: "state_value",
      features: stateFeatures,
      target: index >= 24 ? 1 : -1
    });

    const deckFeatures = Array(48).fill(0);
    deckFeatures[0] = index / 47;
    deckFeatures[10] = (index % 5) / 5;
    records.push({
      task: "deck_value",
      features: deckFeatures,
      target: index >= 24 ? 1 : 0
    });
  }

  const model = trainGoatMlModel(records, { epochs: 12, hiddenSize: 16, learningRate: 0.003 });
  assert.equal(validateGoatMlModel(model), true);
  assert.equal(model.trainingSummary.stateSamples, 48);
  assert.equal(model.trainingSummary.deckSamples, 48);
  assert.ok(model.trainingSummary.stateHistory.at(-1).validationRmse >= 0);
  assert.ok(model.trainingSummary.deckHistory.at(-1).validationRmse >= 0);

  const statePrediction = predictGoatStateValue(makeState(), "p1", "p2", model);
  const deckPrediction = predictGoatDeckWinRate({
    cards: [],
    commander_card_id: "commander-ml"
  }, makeCatalogue(), model);
  assert.ok(Number.isFinite(statePrediction));
  assert.ok(statePrediction >= -1 && statePrediction <= 1);
  assert.ok(Number.isFinite(deckPrediction));
  assert.ok(deckPrediction >= 0 && deckPrediction <= 1);

  assert.equal(setActiveGoatMlModel(model), true);
  assert.equal(getActiveGoatMlModel(), model);
  const catalogue = makeCatalogue();
  const commander = catalogue.find(card => card.id === "commander-ml");
  const hybridDeck = buildSynergyDeck(catalogue, [commander]);
  assert.equal(hybridDeck.summary.machineLearning, "hybrid");
  assert.ok(Number.isFinite(hybridDeck.summary.estimatedWinRate));
  setActiveGoatMlModel(null);
});

test("il modello non addestrato non sostituisce la CPU euristica", () => {
  setActiveGoatMlModel(null);
  assert.equal(getActiveGoatMlModel(), null);
  assert.equal(predictGoatStateValue(makeState(), "p1", "p2"), null);
  assert.equal(predictGoatDeckWinRate({ cards: [] }, makeCatalogue()), null);
  assert.equal(validateGoatMlModel({ schemaVersion: 1, trained: false }), false);
});
