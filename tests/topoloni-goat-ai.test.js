import test from "node:test";
import assert from "node:assert/strict";
import { buildSynergyDeck, computerMustAct, runComputerStep } from "../src/topoloni-goat-ai.js";
import { createGameState } from "../src/topoloni-goat-engine.js";

const rarities = ["non-dignitosa", "dignitosa", "cmp", "profetica"];

function makeCatalogue() {
  const catalogue = [];
  ["ferdi", "samu", "furiosa", "giorgia", "ivan"].forEach((family, familyIndex) => {
    rarities.forEach((rarity, rarityIndex) => {
      catalogue.push({
        id: `${family}-${rarity}`,
        name: `${family} ${rarity}`,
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
  for (let index = 0; index < 7; index += 1) {
    catalogue.push({
      id: `spell-${index}`, name: `Spell ${index}`, game_type: "spell",
      aura_cost: 1, effect_id: `spell_effect_${index}`,
      goat_effect_description: index % 2 ? "Distrugge una truppa nemica" : "Pesca e aumenta Omega"
    });
  }
  for (let index = 0; index < 5; index += 1) {
    catalogue.push({
      id: `event-${index}`, name: `Evento ${index}`, game_type: "event",
      aura_cost: 0, effect_id: `event_effect_${index}`,
      goat_effect_description: index % 2 ? "Recupera dal cimitero" : "Bonus Omega alle truppe"
    });
  }
  return catalogue;
}

test("il mazzo sinergico CPU rispetta la composizione obbligatoria e usa tre famiglie", () => {
  const commander = [{
    id: "commander-1", name: "Commander sinergico", game_type: "commander",
    commander_activated_effect_id: "el_pharaon_recycle_grave_gain_aura",
    goat_effect_description: "Recupera carte dal cimitero e potenzia il campo"
  }];
  const deck = buildSynergyDeck(makeCatalogue(), commander);

  assert.equal(deck.cards.length, 20);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "troop").length, 12);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "spell").length, 5);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "event").length, 3);
  assert.equal(deck.commander_card_id, "commander-1");
  assert.equal(new Set(deck.cards.map(card => card.card_id)).size, 20);
  assert.equal(deck.summary.families.length, 3);
});

test("la CPU risolve il lancio della moneta quando è lei a dover scegliere", () => {
  const catalogue = makeCatalogue();
  const commander = {
    id: "commander-coin-test", name: "Commander coin test", game_type: "commander",
    rarity_key: "profetica", aura_cost: 6, omega: 5
  };
  catalogue.push(commander);
  const troops = catalogue.filter(card => card.game_type === "troop").slice(0, 12);
  const spells = catalogue.filter(card => card.game_type === "spell").slice(0, 5);
  const events = catalogue.filter(card => card.game_type === "event").slice(0, 3);
  const deck = [...troops, ...spells, ...events].map(card => ({ card_id: card.id, quantity: 1 }));
  const ownedCards = [...deck, { card_id: commander.id, quantity: 1 }];
  const cardsById = Object.fromEntries(catalogue.map(card => [card.id, card]));
  const state = createGameState({
    players: ["cpu", "human"].map(id => ({
      id, deck, ownedCards, commander: commander.id
    })),
    cardsById,
    random: () => 0,
    deferCoinToss: true,
    coinChooserId: "cpu"
  });
  const next = runComputerStep(state, "cpu", "human");
  assert.equal(next.phase, "mulligan");
  assert.equal(next.coinToss.resolved, true);
  assert.equal(next.coinToss.chooserId, "cpu");
  assert.ok(["cpu", "human"].includes(next.startingPlayerId));
});

test("la CPU evoca una Truppa legale e alla portata invece di passare direttamente alla battaglia", () => {
  const catalogue = makeCatalogue();
  const commander = {
    id: "commander-ai-test", name: "Commander AI test", game_type: "commander",
    rarity_key: "profetica", aura_cost: 6, omega: 5
  };
  catalogue.push(commander);
  const troops = catalogue.filter(card => card.game_type === "troop").slice(0, 12);
  const spells = catalogue.filter(card => card.game_type === "spell").slice(0, 5);
  const events = catalogue.filter(card => card.game_type === "event").slice(0, 3);
  const deck = [...troops, ...spells, ...events].map(card => ({ card_id: card.id, quantity: 1 }));
  const ownedCards = [...deck, { card_id: commander.id, quantity: 1 }];
  const cardsById = Object.fromEntries(catalogue.map(card => [card.id, card]));
  let state = createGameState({
    players: ["cpu", "human"].map(id => ({
      id, name: id === "cpu" ? "CPU" : "Giocatore",
      deck: deck.map(entry => ({ ...entry })),
      ownedCards: ownedCards.map(entry => ({ ...entry })),
      commander: commander.id
    })),
    cardsById,
    random: () => 0
  });

  const cpu = state.players.find(player => player.id === "cpu");
  cpu.commander.zone = "graveyard";
  cpu.hand = [{
    id: "ai-playable-troop",
    cardId: "ai-playable-troop",
    instanceId: "ai-playable-troop-instance",
    name: "Truppa giocabile",
    game_type: "troop",
    rarity_key: "non-dignitosa",
    aura_cost: 10,
    omega: 1
  }];
  cpu.aura = 10;
  cpu.auraTapped = 0;
  state.phase = "main";
  state.mainPhaseNumber = 1;
  state.activePlayerId = "cpu";
  state.startingPlayerId = "cpu";
  state.turnNumber = 2;
  state.mulligan = null;
  state.pendingRuleResolution = null;

  const stateWeights = Array(64).fill(0);
  stateWeights[13] = -20;
  const deliberatelyAdverseMlModel = {
    schemaVersion: 1,
    trained: true,
    stateValue: {
      inputSize: 64, hiddenSize: 1,
      w1: stateWeights, b1: [0], w2: [20], b2: 0
    },
    deckValue: {
      inputSize: 48, hiddenSize: 1,
      w1: Array(48).fill(0), b1: [0], w2: [0], b2: 0
    }
  };
  const next = runComputerStep(state, "cpu", "human", { mlModel: deliberatelyAdverseMlModel });
  assert.ok(next, "la CPU deve produrre una mossa anche se il modello ML valuta male lo sviluppo del campo");
  assert.ok(next.players.find(player => player.id === "cpu").troops.some(card =>
    card?.instanceId === "ai-playable-troop-instance"
  ), "la Truppa deve essere entrata in uno slot del campo");
  assert.ok(next.log.some(entry =>
    entry.type === "card_played" && entry.card?.instanceId === "ai-playable-troop-instance"
  ), "la cronaca deve registrare l'evocazione");
});

test("l'IA agisce solo quando il turno, la priorità o una scelta pendente le spettano", () => {
  assert.equal(computerMustAct({
    status: "active", phase: "coin_toss", coinToss: { chooserId: "cpu" }
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "coin_toss", coinToss: { chooserId: "human" }
  }, "cpu"), false);
  assert.equal(computerMustAct({
    status: "active", phase: "mulligan", mulligan: { playerId: "cpu" }
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "cpu"
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "battle_response", battle: { priorityPlayerId: "cpu" }
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "cpu",
    pendingRuleResolution: { type: "draw_choice", playerId: "human" }
  }, "cpu"), false);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "human",
    pendingRuleResolution: { type: "discard_choice", playerId: "cpu" }
  }, "cpu"), true);
});
