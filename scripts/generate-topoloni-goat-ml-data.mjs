#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { buildSynergyDeck, runComputerStep } from "../src/topoloni-goat-ai.js";
import { createGameState } from "../src/topoloni-goat-engine.js";
import {
  encodeGoatDeckFeatures,
  encodeGoatStateFeatures,
  setActiveGoatMlModel
} from "../src/topoloni-goat-ml.js";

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

function createMatch(seed, catalogue, commanders) {
  const firstCommander = commanders[seed % commanders.length];
  const secondIndex = commanders.length > 1 ? (seed * 7 + 1) % commanders.length : seed % commanders.length;
  const secondCommander = commanders[secondIndex];
  const firstDeck = buildSynergyDeck(catalogue, commanders, {
    commanderId: firstCommander.id,
    candidateIndex: seed % 97
  });
  const secondDeck = buildSynergyDeck(catalogue, commanders, {
    commanderId: secondCommander.id,
    candidateIndex: (seed * 3 + 11) % 97
  });
  const cardsById = Object.fromEntries(catalogue.map(card => [String(card.id), card]));
  const state = createGameState({
    players: [
      makePlayer(firstDeck, "ml-cpu-a", "ML CPU A"),
      makePlayer(secondDeck, "ml-cpu-b", "ML CPU B")
    ],
    cardsById,
    random: seededRandom(seed * 104729)
  });
  return { state, firstDeck, secondDeck };
}

function actorFor(state) {
  const pending = state.pendingRuleResolution;
  if (pending?.type === "omega_tie") return state.activePlayerId;
  return pending?.playerId
    || (state.phase === "mulligan" ? state.mulligan?.playerId : null)
    || (state.phase === "battle_response" ? state.battle?.priorityPlayerId : null)
    || state.activePlayerId;
}

function simulate(seed, catalogue, commanders, sampleEvery, maxActions) {
  return withSeed(seed, () => {
    const created = createMatch(seed, catalogue, commanders);
    let state = created.state;
    const pendingSamples = [];
    let actions = 0;

    while (state.status === "active" && actions < maxActions) {
      if (actions % sampleEvery === 0) {
        for (const player of state.players) {
          const opponent = state.players.find(item => item.id !== player.id);
          pendingSamples.push({
            task: "state_value",
            features: encodeGoatStateFeatures(state, player.id, opponent.id),
            playerId: player.id
          });
        }
      }

      const actorId = actorFor(state);
      const opponentId = state.players.find(player => player.id !== actorId)?.id;
      if (!opponentId) throw new Error("Secondo giocatore non trovato nella partita " + seed);
      const next = runComputerStep(state, actorId, opponentId);
      if (!next || next === state) {
        throw new Error("La CPU non ha prodotto una mossa. Seed " + seed
          + ", fase " + state.phase
          + ", pending " + JSON.stringify(state.pendingRuleResolution));
      }
      state = next;
      actions += 1;
    }

    if (state.status !== "finished") {
      return { complete: false, seed, actions, reason: "action_limit" };
    }

    const playerA = state.players[0];
    const playerB = state.players[1];
    const winnerId = state.winnerId;
    const targetFor = playerId => winnerId === playerId ? 1 : winnerId ? 0 : 0.5;
    const valueFor = playerId => winnerId === playerId ? 1 : winnerId ? -1 : 0;
    const records = pendingSamples.map(sample => ({
      task: sample.task,
      features: sample.features,
      target: valueFor(sample.playerId),
      matchSeed: seed
    }));
    records.push(
      {
        task: "deck_value",
        features: encodeGoatDeckFeatures(created.firstDeck, catalogue),
        target: targetFor(playerA.id),
        matchSeed: seed
      },
      {
        task: "deck_value",
        features: encodeGoatDeckFeatures(created.secondDeck, catalogue),
        target: targetFor(playerB.id),
        matchSeed: seed
      }
    );

    return {
      complete: true,
      seed,
      actions,
      turns: state.turnNumber,
      winnerId,
      finishReason: state.finishReason,
      records
    };
  });
}

const cataloguePath = argument("--catalog", "training/topoloni-goat-catalogue.json");
const outputPath = argument("--output", "training/topoloni-goat-selfplay.jsonl");
const modelPath = argument("--model", "public/models/topoloni-goat/model.json");
const matchCount = Math.max(1, Math.min(5000, Number(argument("--matches", "100")) || 100));
const sampleEvery = Math.max(1, Math.min(20, Number(argument("--sample-every", "4")) || 4));
const maxActions = Math.max(100, Math.min(1200, Number(argument("--max-actions", "500")) || 500));

const cataloguePayload = JSON.parse(await readFile(cataloguePath, "utf8"));
const catalogue = Array.isArray(cataloguePayload) ? cataloguePayload : cataloguePayload.cards;
if (!Array.isArray(catalogue)) throw new Error("Il file catalogo deve contenere un array cards.");
const playable = catalogue.filter(card =>
  ["troop", "truppa", "spell", "event", "evento", "commander"].includes(gameType(card))
  && String(card.rarity_key || "").toLowerCase() !== "forbidden"
);
const commanders = playable.filter(card => gameType(card) === "commander");
if (playable.filter(card => ["troop", "truppa"].includes(gameType(card))).length < 12
  || playable.filter(card => gameType(card) === "spell").length < 5
  || playable.filter(card => ["event", "evento"].includes(gameType(card))).length < 3
  || commanders.length < 1) {
  throw new Error("Il catalogo non ha carte sufficienti per comporre mazzi Goat validi.");
}

try {
  const model = JSON.parse(await readFile(modelPath, "utf8"));
  setActiveGoatMlModel(model);
} catch {
  setActiveGoatMlModel(null);
}

const allRecords = [];
const reports = [];
for (let index = 0; index < matchCount; index += 1) {
  const seed = 17001 + index * 7919;
  const report = simulate(seed, playable, commanders, sampleEvery, maxActions);
  reports.push(report);
  if (report.complete) allRecords.push(...report.records);
  if ((index + 1) % 10 === 0 || index + 1 === matchCount) {
    const complete = reports.filter(item => item.complete).length;
    console.log("Partite simulate: " + (index + 1) + "/" + matchCount
      + " · concluse " + complete
      + " · esempi ML " + allRecords.length);
  }
}

const completed = reports.filter(item => item.complete);
if (!completed.length) throw new Error("Nessuna partita è terminata: dataset non generato.");
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, allRecords.map(record => JSON.stringify(record)).join("\n") + "\n", "utf8");
const winsA = completed.filter(item => item.winnerId === "ml-cpu-a").length;
const winsB = completed.filter(item => item.winnerId === "ml-cpu-b").length;
console.log(JSON.stringify({
  matchesRequested: matchCount,
  matchesCompleted: completed.length,
  matchesIncomplete: reports.length - completed.length,
  winsCpuA: winsA,
  winsCpuB: winsB,
  records: allRecords.length,
  output: outputPath
}, null, 2));
