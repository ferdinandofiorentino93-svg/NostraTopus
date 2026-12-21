import assert from "node:assert/strict";
import test from "node:test";

import {
  beginBattlePhase,
  createGameState,
  declareAttack,
  endTurn,
  passBattlePriority,
  performMulligan,
  playTroop,
  skipBattlePhase
} from "../src/topoloni-goat-engine.js";

function createFixture() {
  const cardsById = {};
  const deck = [];
  const ownedCards = [];

  for (let index = 1; index <= 12; index += 1) {
    const id = `troop-${index}`;
    cardsById[id] = {
      id,
      name: `Truppa ${index}`,
      game_type: "troop",
      rarity_key: "non-dignitosa",
      aura_cost: 2,
      omega: index % 3 + 1
    };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards.push({ card_id: id, quantity: 1 });
  }
  for (let index = 1; index <= 5; index += 1) {
    const id = `spell-${index}`;
    cardsById[id] = { id, name: `Spell ${index}`, game_type: "spell", aura_cost: 1 };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards.push({ card_id: id, quantity: 1 });
  }
  for (let index = 1; index <= 3; index += 1) {
    const id = `event-${index}`;
    cardsById[id] = { id, name: `Evento ${index}`, game_type: "event", aura_cost: 0 };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards.push({ card_id: id, quantity: 1 });
  }
  cardsById.commander = { id: "commander", name: "Commander Test", game_type: "commander", aura_cost: 6 };
  ownedCards.push({ card_id: "commander", quantity: 1 });
  const players = ["p1", "p2"].map((id, index) => ({
    id, name: `Giocatore ${index + 1}`,
    deck: deck.map((entry) => ({ ...entry })),
    ownedCards: ownedCards.map((entry) => ({ ...entry })),
    commander: "commander"
  }));
  return createGameState({ players, cardsById, random: () => 0 });
}
function playerOf(state, id) {
  return state.players.find((player) => player.id === id);
}
function keepAllMulligans(state) {
  let next = state;
  while (next.phase === "mulligan") next = performMulligan(next, next.mulligan.playerId, []);
  return next;
}

test("il Mulligan consente due tentativi per giocatore, massimo due carte ciascuno, prima della pescata", () => {
  let state = createFixture();
  const firstPlayerId = state.startingPlayerId;
  const secondPlayerId = state.players.find((player) => player.id !== firstPlayerId).id;
  const firstHandIds = playerOf(state, firstPlayerId).hand.slice(0, 3).map((card) => card.instanceId);
  assert.equal(playerOf(state, firstPlayerId).hand.length, 4);
  assert.throws(() => performMulligan(state, firstPlayerId, firstHandIds), (error) => error?.code === "MULLIGAN_LIMIT_EXCEEDED");
  assert.equal(state.mulligan.attempt, 1);
  assert.equal(playerOf(state, firstPlayerId).hand.length, 4);
  state = performMulligan(state, firstPlayerId, firstHandIds.slice(0, 2));
  assert.equal(state.mulligan.playerId, firstPlayerId);
  assert.equal(state.mulligan.attempt, 2);
  assert.equal(playerOf(state, firstPlayerId).hand.length, 4);
  state = performMulligan(state, firstPlayerId, playerOf(state, firstPlayerId).hand.slice(0, 2).map((card) => card.instanceId));
  assert.equal(state.mulligan.playerId, secondPlayerId);
  assert.equal(state.mulligan.attempt, 1);
  assert.equal(playerOf(state, secondPlayerId).hand.length, 4);
  state = performMulligan(state, secondPlayerId, playerOf(state, secondPlayerId).hand.slice(0, 2).map((card) => card.instanceId));
  assert.equal(state.mulligan.playerId, secondPlayerId);
  assert.equal(state.mulligan.attempt, 2);
  state = performMulligan(state, secondPlayerId, playerOf(state, secondPlayerId).hand.slice(0, 2).map((card) => card.instanceId));
  assert.equal(state.phase, "main");
  assert.equal(state.activePlayerId, firstPlayerId);
  assert.equal(playerOf(state, firstPlayerId).hand.length, 5);
  assert.equal(playerOf(state, firstPlayerId).aura, 2);
  assert.equal(playerOf(state, secondPlayerId).hand.length, 4);
  assert.equal(playerOf(state, secondPlayerId).aura, 0);
  const firstResourceLog = state.log.findIndex((entry) => entry.playerId === firstPlayerId && entry.phase === "resource");
  const firstDrawLog = state.log.findIndex((entry) => entry.playerId === firstPlayerId && entry.phase === "draw");
  assert.ok(firstResourceLog >= 0);
  assert.ok(firstDrawLog >= 0);
  assert.ok(firstResourceLog < firstDrawLog, "l'Aura deve essere assegnata prima della pescata");
});

test("il primo giocatore non può attaccare durante il primo turno", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  const secondPlayerId = state.players.find((player) => player.id !== firstPlayerId).id;
  const firstTroop = playerOf(state, firstPlayerId).hand.find((card) => card.game_type === "troop");
  state = playTroop(state, firstPlayerId, firstTroop.instanceId);
  state = beginBattlePhase(state, firstPlayerId);
  assert.throws(
    () => declareAttack(state, firstPlayerId, 0, { type: "player", playerId: secondPlayerId }),
    (error) => error?.code === "FIRST_TURN_ATTACK_LOCKED"
  );
});

test("gli attacchi si risolvono dopo due passaggi di priorità e riducono uno scudo", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const secondPlayerId = state.activePlayerId;
  const troop = playerOf(state, secondPlayerId).hand.find((card) => card.game_type === "troop");
  state = playTroop(state, secondPlayerId, troop.instanceId);
  state = beginBattlePhase(state, secondPlayerId);
  state = declareAttack(state, secondPlayerId, 0, { type: "player", playerId: firstPlayerId });
  assert.equal(state.phase, "battle_response");
  assert.equal(state.battle.priorityPlayerId, firstPlayerId);
  state = passBattlePriority(state, firstPlayerId);
  assert.equal(state.battle.priorityPlayerId, secondPlayerId);
  state = passBattlePriority(state, secondPlayerId);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, firstPlayerId).shields, 2);
  assert.equal(playerOf(state, secondPlayerId).troops[0].attacksThisTurn, 1);
});

test("l'Aura spesa viene stappata e poi incrementata all'inizio del turno successivo", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  const troop = playerOf(state, firstPlayerId).hand.find((card) => card.game_type === "troop");
  state = playTroop(state, firstPlayerId, troop.instanceId);
  assert.equal(playerOf(state, firstPlayerId).aura, 0);
  assert.equal(playerOf(state, firstPlayerId).auraTapped, 2);
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const secondPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, secondPlayerId);
  state = endTurn(state, secondPlayerId);
  assert.equal(state.turnNumber, 3);
  assert.equal(playerOf(state, firstPlayerId).aura, 4);
  assert.equal(playerOf(state, firstPlayerId).auraTapped, 0);
});
