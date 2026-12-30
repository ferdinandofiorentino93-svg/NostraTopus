#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { buildSynergyDeck, runComputerStep } from "../src/topoloni-goat-ai.js";
import { createGameState } from "../src/topoloni-goat-engine.js";
import { setActiveGoatMlModel, validateGoatMlModel } from "../src/topoloni-goat-ml.js";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function withSeed(seed, callback) {
  const original = Math.random;
  Math.random = seededRandom(seed);
  try {
    return callback();
  } finally {
    Math.random = original;
  }
}

function gameType(card) {
  return String(card?.game_type || card?.topoloni_goat_type || "").toLowerCase();
}

function makePlayer(deck, id, name) {
  return {
    id,
    name,
    deck: deck.cards.map(entry => ({ ...entry })),
    commander: deck.commander_card_id,
    ownedCards: [
      ...deck.cards.map(entry => ({ card_id: entry.card_id, quantity: Math.max(1, Number(entry.quantity) || 1) })),
      { card_id: deck.commander_card_id, quantity: 1 }
    ]
  };
}

function createMatch(seed, catalogue, commanders, model) {
  const commanderA = commanders[seed % commanders.length];
  const commanderB = commanders.length > 1 ? commanders[(seed * 7 + 1) % commanders.length] : commanders[0];
  const mlDeck = buildSynergyDeck(catalogue, commanders, {
    commanderId: commanderA.id,
    mlModel: model
  });
  const baselineDeck = buildSynergyDeck(catalogue, commanders, {
    commanderId: commanderB.id,
    disableMachineLearning: true
  });
  const cardsById = Object.fromEntries(catalogue.map(card => [String(card.id), card]));
  const state = createGameState({
    players: [
      makePlayer(mlDeck, "ml-cpu", "CPU ML"),
      makePlayer(baselineDeck, "baseline-cpu", "CPU Euristica")
    ],
    cardsById,
    random: seededRandom(seed * 104729)
  });
  const firstPlayerId = seed % 2 === 0 ? "ml-cpu" : "baseline-cpu";
  state.activePlayerId = firstPlayerId;
  if (state.mulligan) state.mulligan.playerId = firstPlayerId;
  return { state, mlDeck, baselineDeck };
}

function simulate(seed, catalogue, commanders, model, maxActions) {
  return withSeed(seed, () => {
    const created = createMatch(seed, catalogue, commanders, model);
    let state = created.state;
    let actions = 0;
    while (state.status === "active" && actions < maxActions) {
      const pending = state.pendingRuleResolution;
      const actorId = pending?.type === "omega_tie"
        ? state.activePlayerId
        : pending?.playerId
          || (state.phase === "mulligan" ? state.mulligan?.playerId : null)
          || (state.phase === "battle_response" ? state.battle?.priorityPlayerId : null)
          || state.activePlayerId;
      const opponentId = state.players.find(player => player.id !== actorId)?.id;
      if (!opponentId) throw new Error("Avversario non trovato nel seed " + seed);
      const next = runComputerStep(state, actorId, opponentId, {
        mlModel: actorId === "ml-cpu" ? model : null
      });
      if (!next || next === state) {
        throw new Error("La CPU è bloccata nel seed " + seed + ", fase " + state.phase
          + ", pending " + JSON.stringify(state.pendingRuleResolution));
      }
      state = next;
      actions += 1;
    }
    if (state.status !== "finished") {
      return { complete: false, seed, actions, winnerId: null, finishReason: "action_limit" };
    }
    return {
      complete: true,
      seed,
      actions,
      turns: state.turnNumber,
      winnerId: state.winnerId,
      finishReason: state.finishReason,
      mlDeckCommander: created.mlDeck.summary.commanderName,
      baselineDeckCommander: created.baselineDeck.summary.commanderName
    };
  });
}

const cataloguePath = argument("--catalog", "training/topoloni-goat-catalogue.json");
const modelPath = argument("--model", "public/models/topoloni-goat/model.json");
const matchCount = Math.max(1, Math.min(5000, Number(argument("--matches", "100")) || 100));
const maxActions = Math.max(100, Math.min(1200, Number(argument("--max-actions", "500")) || 500));
const payload = JSON.parse(await readFile(cataloguePath, "utf8"));
const catalogue = Array.isArray(payload) ? payload : payload.cards;
if (!Array.isArray(catalogue)) throw new Error("Catalogo non valido.");
const playable = catalogue.filter(card =>
  ["troop", "truppa", "spell", "event", "evento", "commander"].includes(gameType(card))
  && String(card.rarity_key || "").toLowerCase() !== "forbidden"
);
const commanders = playable.filter(card => gameType(card) === "commander");
const model = JSON.parse(await readFile(modelPath, "utf8"));
if (!validateGoatMlModel(model)) throw new Error("Il file modello non è addestrato o non è compatibile con lo schema corrente.");
setActiveGoatMlModel(model);

const reports = [];
for (let index = 0; index < matchCount; index += 1) {
  reports.push(simulate(29011 + index * 6151, playable, commanders, model, maxActions));
  if ((index + 1) % 10 === 0 || index + 1 === matchCount) {
    const complete = reports.filter(item => item.complete).length;
    const mlWins = reports.filter(item => item.winnerId === "ml-cpu").length;
    console.log("A/B partite: " + (index + 1) + "/" + matchCount
      + " · concluse " + complete + " · vittorie ML " + mlWins);
  }
}
const complete = reports.filter(item => item.complete);
const mlWins = complete.filter(item => item.winnerId === "ml-cpu").length;
const baselineWins = complete.filter(item => item.winnerId === "baseline-cpu").length;
const draws = complete.filter(item => !item.winnerId).length;
console.log(JSON.stringify({
  requestedMatches: matchCount,
  completedMatches: complete.length,
  incompleteMatches: reports.length - complete.length,
  mlWins,
  baselineWins,
  draws,
  mlWinRate: complete.length ? mlWins / complete.length : null,
  baselineWinRate: complete.length ? baselineWins / complete.length : null,
  averageTurns: complete.length ? complete.reduce((sum, item) => sum + item.turns, 0) / complete.length : null
}, null, 2));
