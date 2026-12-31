import assert from "node:assert/strict";
import test from "node:test";

import {
  activateEventAbility,
  activateEventTurnEffect,
  activateCommanderAbility,
  activateCommanderFieldAbility,
  activateTroopAbility,
  applyDirectDamage,
  beginBattlePhase,
  createGameState,
  commanderEntersField,
  declareAttack,
  destroyEvent,
  endTurn,
  finishBattlePhase,
  expireTurn,
  getEffectiveOmegaValue,
  getTroopAttackAllowance,
  hasPlayableBattleSpell,
  isWomanTroop,
  passBattlePriority,
  performMulligan,
  playBattleSpell,
  playEvent,
  playSpell,
  playTroop,
  resolveBeraKumaGraveyardChoice,
  resolveGiorgiaDarcoDrawChoice,
  resolveLadyFuriosaDiscardChoice,
  resolveFinalBattleDiscardChoice,
  resolveReStregoneDrawChoice,
  resolveReStregoneRevealChoice,
  resolveScartaLaPrigioneChoice,
  resolveInitialCoinToss,
  resolveTroopDefenseAbility,
  resolveVulloTrumpoChoice,
  resolveMaiFareArrabbiareLaSposaChoice,
  skipBattlePhase
} from "../src/topoloni-goat-engine.js";

function createFixture(options = {}) {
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
  return createGameState({ players, cardsById, random: () => 0, ...options });
}
function playerOf(state, id) {
  return state.players.find((player) => player.id === id);
}
function keepAllMulligans(state) {
  let next = state;
  while (next.phase === "mulligan") next = performMulligan(next, next.mulligan.playerId, []);
  return next;
}

function withRandom(value, callback) {
  const original = Math.random;
  Math.random = () => value;
  try { return callback(); }
  finally { Math.random = original; }
}

function startSecondTurn(state) {
  let next = skipBattlePhase(state, state.activePlayerId);
  next = endTurn(next, next.activePlayerId);
  return next;
}

test("una Spell senza effetto registrato viene rifiutata senza consumare carta o Aura", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  player.aura = 3;
  const invalidSpell = addCard(player, "hand", {
    id: "becoming-holmes-without-effect",
    name: "Becoming Holmes",
    game_type: "spell",
    rarity_key: "cmp",
    aura_cost: 2,
    effect_id: null
  });
  const handBefore = player.hand.map(card => card.instanceId);
  const deckBefore = player.deck.map(card => card.instanceId);

  assert.throws(
    () => playSpell(state, playerId, invalidSpell.instanceId),
    error => error?.code === "SPELL_EFFECT_NOT_REGISTERED"
  );

  assert.deepEqual(playerOf(state, playerId).hand.map(card => card.instanceId), handBefore);
  assert.deepEqual(playerOf(state, playerId).deck.map(card => card.instanceId), deckBefore);
  assert.equal(playerOf(state, playerId).aura, 3,
    "una Spell non implementata non deve consumare Aura");
});

test("un Evento senza effetto registrato non sostituisce l'Evento già attivo", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const activeEvent = makeEvent("active-event-preserved", "pit_niente_criminal_cup_no_shield_attacks");
  state.eventZone = {
    card: activeEvent,
    ownerId: playerId,
    controllerId: playerId,
    turnEffectUsed: false,
    turnPlayerId: playerId,
    turnNumber: state.turnNumber
  };
  const invalidEvent = addCard(player, "hand", {
    id: "non-si-molla-without-effect",
    name: "Non si molla",
    game_type: "event",
    rarity_key: "omega",
    aura_cost: 0,
    effect_id: null
  });
  const handBefore = player.hand.map(card => card.instanceId);

  assert.throws(
    () => playEvent(state, playerId, invalidEvent.instanceId),
    error => error?.code === "EVENT_EFFECT_NOT_REGISTERED"
  );

  assert.deepEqual(playerOf(state, playerId).hand.map(card => card.instanceId), handBefore);
  assert.equal(state.eventZone.card.instanceId, activeEvent.instanceId,
    "l'Evento non valido non deve distruggere né sostituire quello già in gioco");
});

test("il lancio iniziale chiede testa o croce prima di aprire il Mulligan e assegna correttamente il primo turno", () => {
  let state = createFixture({ deferCoinToss: true, coinChooserId: "p1" });
  assert.equal(state.phase, "coin_toss");
  assert.equal(state.mulligan, null);
  assert.equal(state.coinToss.chooserId, "p1");
  assert.equal(state.coinToss.result, "heads", "il seed di test produce testa");
  assert.throws(
    () => performMulligan(state, "p1", []),
    error => error?.code === "MULLIGAN_NOT_AVAILABLE"
  );

  const correctGuess = resolveInitialCoinToss(state, "p1", "heads");
  assert.equal(correctGuess.phase, "mulligan");
  assert.equal(correctGuess.startingPlayerId, "p1");
  assert.equal(correctGuess.mulligan.playerId, "p1");
  assert.equal(correctGuess.coinToss.choice, "heads");
  assert.equal(correctGuess.coinToss.resolved, true);
  assert.ok(correctGuess.log.some(entry => entry.message.includes("sceglie testa")
    && entry.message.includes("mostra testa")));

  const wrongGuess = resolveInitialCoinToss(state, "p1", "tails");
  assert.equal(wrongGuess.phase, "mulligan");
  assert.equal(wrongGuess.startingPlayerId, "p2");
  assert.equal(wrongGuess.mulligan.playerId, "p2");
  assert.ok(wrongGuess.log.some(entry => entry.message.includes("sceglie croce")
    && entry.message.includes("mostra testa")));
});

test("il lancio iniziale rifiuta scelte non valide o effettuate dal giocatore sbagliato", () => {
  const state = createFixture({ deferCoinToss: true, coinChooserId: "p1" });
  assert.throws(
    () => resolveInitialCoinToss(state, "p2", "heads"),
    error => error?.code === "NOT_COIN_TOSS_CHOOSER"
  );
  assert.throws(
    () => resolveInitialCoinToss(state, "p1", "lato"),
    error => error?.code === "INVALID_COIN_TOSS_CHOICE"
  );
});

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

test("rinunciare al primo Mulligan salta il secondo tentativo dello stesso giocatore", () => {
  const initial = createFixture();
  const firstPlayerId = initial.mulligan.playerId;
  const secondPlayerId = initial.players.find((player) => player.id !== firstPlayerId).id;
  const firstHandBefore = playerOf(initial, firstPlayerId).hand.map((card) => card.instanceId);

  let state = performMulligan(initial, firstPlayerId, []);
  assert.equal(state.mulligan.playerId, secondPlayerId);
  assert.equal(state.mulligan.playerIndex, 1);
  assert.equal(state.mulligan.attempt, 1);
  assert.deepEqual(playerOf(state, firstPlayerId).hand.map((card) => card.instanceId), firstHandBefore);

  state = performMulligan(state, secondPlayerId, []);
  assert.equal(state.phase, "main");
  assert.equal(state.mulligan, null);
  assert.equal(state.activePlayerId, initial.startingPlayerId);
  assert.equal(playerOf(state, secondPlayerId).hand.length, 4);
  assert.equal(playerOf(state, firstPlayerId).hand.length, 5);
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

function addCard(player, zone, card) {
  const value = { ...card, instanceId: card.instanceId || `test:${player.id}:${card.id}` };
  player[zone].push(value);
  return value;
}
function makeTroop(id, overrides = {}) {
  return { id, cardId: id, instanceId: id, name: id, game_type: "troop", rarity_key: "non-dignitosa", aura_cost: 1, omega: 3, ...overrides };
}
function makeEvent(id, effectId) {
  return { id, cardId: id, instanceId: id, name: id, game_type: "event", effect_id: effectId, aura_cost: 0 };
}

function prepareNonSiMollaCombat(attackerOmega = 5, defenderOmega = 2, spellControllerSide = "defender") {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);

  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("non-si-molla-attacker", { omega: attackerOmega });
  const defender = makeTroop("non-si-molla-defender", { omega: defenderOmega });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = defender;

  const spellControllerId = spellControllerSide === "attacker" ? attackerId : defenderId;
  const spellController = playerOf(state, spellControllerId);
  spellController.aura = 4;
  const spell = addCard(spellController, "hand", {
    id: "non-si-molla-spell",
    name: "Non si molla",
    game_type: "spell",
    rarity_key: "omega",
    aura_cost: 2,
    effect_id: "non_si_molla_battle_revenge_coin"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop",
    playerId: defenderId,
    slotIndex: 0
  });
  if (spellControllerId === defenderId) {
    state = playBattleSpell(state, defenderId, spell.instanceId, {});
  } else {
    state = passBattlePriority(state, defenderId);
    state = playBattleSpell(state, attackerId, spell.instanceId, {});
  }
  return {
    state,
    attackerId,
    defenderId,
    spellControllerId,
    attackerInstanceId: attacker.instanceId,
    defenderInstanceId: defender.instanceId,
    spellInstanceId: spell.instanceId
  };
}

test("Stefano Montezuma assegna +1 Omega alle altre Truppe controllate", () => {
  const troop = makeTroop("team-troop", { omega: 3 });
  const commander = { id: "stefano", instanceId: "stefano", name: "Stefano Montezuma", game_type: "commander", omega: 3, commander_passive_effect_id: "stefano_montezuma_team_omega" };
  const state = { players: [
    { id: "p1", troops: [troop], commander: { zone: "field", card: commander }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", troop), 4);
  assert.equal(getEffectiveOmegaValue(state, "p1", commander), 3);
  state.players[0].commander.zone = "commander";
  assert.equal(getEffectiveOmegaValue(state, "p1", troop), 3, "il bonus è attivo soltanto quando Stefano Montezuma è sul campo");
});

test("Bisio Gang riceve +1 Omega mentre BisiOrezza è in campo", () => {
  const bisio = makeTroop("bisio-gang", { omega: 3, effect_id: "bisio_gang_summon_bisiorezza_bonus" });
  const bisiorezza = makeTroop("bisiorezza", { name: "BisiOrezza", omega: 2 });
  const owner = { id: "p1", troops: [bisio, bisiorezza], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] };
  const other = { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] };
  const state = { players: [owner, other], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", bisio), 4);
  owner.troops[1] = null;
  assert.equal(getEffectiveOmegaValue(state, "p1", bisio), 3);
});

test("i bonus Omega di turno scadono anche quando la carta è tornata in mano", () => {
  let state = keepAllMulligans(createFixture());
  const active = playerOf(state, state.activePlayerId);
  const bounced = addCard(active, "hand", makeTroop("bounced-temp", { omega: 7, turnOmegaBase: 4, turnOmegaBonus: 3 }));
  state = skipBattlePhase(state, state.activePlayerId);
  state = endTurn(state, state.activePlayerId);
  const cleaned = playerOf(state, active.id).hand.find(card => card.instanceId === bounced.instanceId);
  assert.equal(cleaned.omega, 4);
  assert.equal(cleaned.turnOmegaBase, undefined);
  assert.equal(cleaned.turnOmegaBonus, undefined);
});

test("Giorgia Gothic Doll annulla l'attacco ma lascia la fase battaglia aperta", () => {
  let state = keepAllMulligans(createFixture());
  const firstId = state.activePlayerId;
  state = skipBattlePhase(state, firstId);
  state = endTurn(state, firstId);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("attacker", { omega: 5 });
  const doll = makeTroop("gothic-doll", { effect_id: "giorgia_gothic_doll_discard_negate_attack", omega: 4 });
  const defender = playerOf(state, defenderId);
  playerOf(state, attackerId).troops[0] = attacker;
  defender.troops[0] = doll;
  const discard = addCard(defender, "hand", { id: "discard", name: "Scarto", game_type: "spell" });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = resolveTroopDefenseAbility(state, defenderId, doll.instanceId, { discardInstanceId: discard.instanceId });
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 4);
  assert.equal(playerOf(state, defenderId).troops[0].instanceId, doll.instanceId);
});

test("Gabray Punk Rocker non blocca l'evocazione se manca un Evento nel cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const activeId = state.activePlayerId;
  const gabray = addCard(playerOf(state, activeId), "hand", makeTroop("gabray", { effect_id: "gabray_punk_rocker_recover_event_bottom_hand" }));
  state = playTroop(state, activeId, gabray.instanceId, null, {});
  assert.equal(playerOf(state, activeId).troops.some(card => card?.instanceId === gabray.instanceId), true);
  assert.equal(state.log.some(entry => entry.message.includes("non ci sono Eventi")), true);
});

test("Bera e Kuma richiede una scelta separata ai due giocatori", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  owner.commander.card.commander_enter_effect_id = "bera_e_kuma_each_player_bottom_grave";
  owner.aura = 10;
  const ownGrave = makeTroop("own-grave");
  const enemyGrave = makeTroop("enemy-grave");
  owner.graveyard.push(ownGrave);
  opponent.graveyard.push(enemyGrave);
  assert.throws(() => commanderEntersField(state, ownerId, {}), error => error?.code === "BERA_KUMA_OWN_GRAVEYARD_CHOICE_REQUIRED");
  state = commanderEntersField(state, ownerId, { graveyardInstanceId: ownGrave.instanceId });
  assert.equal(state.pendingRuleResolution.type, "bera_e_kuma_graveyard_choice");
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  assert.equal(playerOf(state, ownerId).deck.at(-1).instanceId, ownGrave.instanceId);
  state = resolveBeraKumaGraveyardChoice(state, opponentId, enemyGrave.instanceId);
  assert.equal(state.pendingRuleResolution, null);
  assert.equal(playerOf(state, opponentId).deck.at(-1).instanceId, enemyGrave.instanceId);
});

test("Re Stregone può rivelare la carta pescata e pesca una carta extra se non è una Truppa", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const revealed = addCard(player, "hand", { id: "re-stregone-reveal-spell", name: "Spell rivelata", game_type: "spell" });
  const extra = addCard(player, "deck", makeTroop("re-stregone-extra-draw"));
  player.deck.splice(player.deck.findIndex(card => card.instanceId === extra.instanceId), 1);
  player.deck.unshift(extra);
  state.pendingRuleResolution = {
    type: "re_stregone_optional_reveal",
    playerId,
    commanderInstanceId: player.commander.card.instanceId,
    drawnInstanceId: revealed.instanceId
  };
  state = resolveReStregoneRevealChoice(state, playerId, true);
  assert.equal(playerOf(state, playerId).hand.some(card => card.instanceId === extra.instanceId), true);
  assert.equal(playerOf(state, playerId).deck.some(card => card.instanceId === extra.instanceId), false);
  assert.equal(state.pendingRuleResolution, null);
});

test("Re Stregone non pesca una carta extra se rivela una Truppa o sceglie di non rivelare", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const revealedTroop = addCard(player, "hand", makeTroop("re-stregone-revealed-troop"));
  const extra = addCard(player, "deck", makeTroop("re-stregone-unused-draw"));
  state.pendingRuleResolution = { type: "re_stregone_optional_reveal", playerId, drawnInstanceId: revealedTroop.instanceId };
  state = resolveReStregoneRevealChoice(state, playerId, true);
  assert.equal(playerOf(state, playerId).hand.some(card => card.instanceId === extra.instanceId), false);
  assert.equal(playerOf(state, playerId).deck.some(card => card.instanceId === extra.instanceId), true);

  const unshown = addCard(playerOf(state, playerId), "hand", makeTroop("re-stregone-unshown-troop"));
  state.pendingRuleResolution = { type: "re_stregone_optional_reveal", playerId, drawnInstanceId: unshown.instanceId };
  state = resolveReStregoneRevealChoice(state, playerId, false);
  assert.equal(playerOf(state, playerId).hand.some(card => card.instanceId === extra.instanceId), false);
  assert.equal(playerOf(state, playerId).deck.some(card => card.instanceId === extra.instanceId), true);
});

test("Vullo Trumpo lascia scegliere all'avversario scarto o distruzione", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  owner.commander.card.commander_enter_effect_id = "vullo_trumpo_coin_discard_or_destroy";
  owner.aura = 10;
  const discard = addCard(opponent, "hand", { id: "vullo-discard", name: "Scarto", game_type: "spell" });
  const oldRandom = Math.random;
  try { Math.random = () => 0; state = commanderEntersField(state, ownerId, {}); }
  finally { Math.random = oldRandom; }
  assert.equal(state.pendingRuleResolution.type, "vullo_trumpo_choice");
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  state = resolveVulloTrumpoChoice(state, opponentId, { type: "discard", instanceId: discard.instanceId });
  assert.equal(state.pendingRuleResolution, null);
  assert.equal(playerOf(state, opponentId).graveyard.some(card => card.instanceId === discard.instanceId), true);
});

test("Re Stregone può entrare in campo senza recuperare un Evento", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const owner = playerOf(state, ownerId);
  owner.aura = 10;
  owner.commander.card.commander_enter_effect_id = "re_stregone_recover_event_from_graveyard";
  const handBefore = owner.hand.length;
  state = commanderEntersField(state, ownerId, {});
  assert.equal(playerOf(state, ownerId).commander.zone, "field");
  assert.equal(playerOf(state, ownerId).hand.length, handBefore);
});
test("Re Stregone recupera un Evento dal proprio cimitero quando entra in campo", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const owner = playerOf(state, ownerId);
  owner.commander.card.commander_enter_effect_id = "re_stregone_recover_event_from_graveyard";
  owner.aura = 6;
  const event = addCard(owner, "graveyard", makeEvent("re-stregone-grave-event", "pit_niente_criminal_cup_no_shield_attacks"));
  state = commanderEntersField(state, ownerId, { graveyardEventInstanceId: event.instanceId });
  assert.equal(playerOf(state, ownerId).hand.some(card => card.instanceId === event.instanceId), true);
  assert.equal(playerOf(state, ownerId).graveyard.some(card => card.instanceId === event.instanceId), false);
});

test("Spell difensiva di risposta nega l'attacco e consuma l'Aura", () => {
  let state = keepAllMulligans(createFixture());
  const firstId = state.activePlayerId;
  state = skipBattlePhase(state, firstId);
  state = endTurn(state, firstId);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("spell-target", { omega: 5 });
  const defender = playerOf(state, defenderId);
  defender.aura = 6;
  const spell = addCard(defender, "hand", {
    id: "furiosa-response", name: "Furiosa è nei guai!", game_type: "spell",
    effect_id: "furiosa_e_nei_guai_negate_attack_reduce_omega", aura_cost: 3
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, {});
  assert.equal(playerOf(state, defenderId).aura, 3);
  assert.equal(playerOf(state, defenderId).auraTapped, 3);
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, defenderId).shields, 3);
});


test("Non si molla: con testa distrugge l'attaccante che ha distrutto la Truppa difensiva", () => {
  const fight = prepareNonSiMollaCombat(5, 2);
  assert.equal(playerOf(fight.state, fight.defenderId).aura, 2,
    "la Spell deve consumare esattamente 2 Aura");
  assert.equal(playerOf(fight.state, fight.defenderId).auraTapped, 2);

  let state = passBattlePriority(fight.state, fight.attackerId);
  state = withRandom(0, () => passBattlePriority(state, fight.defenderId));

  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.defenderInstanceId),
    "la Truppa difensiva deve essere stata distrutta dal combattimento");
  assert.ok(playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.attackerInstanceId),
    "con testa anche la Truppa attaccante deve essere distrutta");
  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.spellInstanceId),
    "la Spell risolta deve andare nel cimitero");
  assert.ok(state.log.some(entry => entry.message.includes("Non si molla lancia una moneta: testa")));
});

test("Non si molla: con croce la Truppa attaccante sopravvive", () => {
  const fight = prepareNonSiMollaCombat(5, 2);
  let state = passBattlePriority(fight.state, fight.attackerId);
  state = withRandom(0.9, () => passBattlePriority(state, fight.defenderId));

  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.defenderInstanceId));
  assert.ok(playerOf(state, fight.attackerId).troops.some(card => card?.instanceId === fight.attackerInstanceId),
    "con croce l'attaccante deve restare sul campo");
  assert.ok(!playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.attackerInstanceId));
  assert.ok(state.log.some(entry => entry.message.includes("Non si molla lancia una moneta: croce")));
});

test("Non si molla non si attiva quando la Truppa difensiva vince il combattimento", () => {
  const fight = prepareNonSiMollaCombat(2, 5);
  let state = passBattlePriority(fight.state, fight.attackerId);
  state = withRandom(0, () => passBattlePriority(state, fight.defenderId));

  assert.ok(playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.attackerInstanceId));
  assert.ok(playerOf(state, fight.defenderId).troops.some(card => card?.instanceId === fight.defenderInstanceId));
  assert.ok(!state.log.some(entry => entry.message.includes("Non si molla lancia una moneta")),
    "la moneta non deve essere lanciata se la Truppa del giocatore non viene distrutta");
});

test("Non si molla non si attiva in caso di parità Omega", () => {
  const fight = prepareNonSiMollaCombat(3, 3);
  let state = passBattlePriority(fight.state, fight.attackerId);
  state = withRandom(0, () => passBattlePriority(state, fight.defenderId));

  assert.ok(playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.attackerInstanceId));
  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.defenderInstanceId));
  assert.ok(!state.log.some(entry => entry.message.includes("Non si molla lancia una moneta")),
    "la reazione non si attiva quando le due Truppe vengono distrutte simultaneamente");
});

test("una parità Omega senza abilità distrugge entrambe le Truppe e registra il confronto", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("plain-equal-attacker", { omega: 4 });
  const defender = makeTroop("plain-equal-defender", { omega: 4 });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = defender;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  assert.ok(playerOf(state, attackerId).graveyard.some(card => card.instanceId === attacker.instanceId));
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === defender.instanceId));
  const result = state.log.find(entry => entry.type === "combat" && /Omega pari a 4/.test(entry.message));
  assert.ok(result, "il log multiplayer registra il pareggio Omega e la distruzione di entrambi i personaggi");
  assert.equal(result.omegaComparison, undefined,
    "il motore multiplayer non aggiunge metadati omegaComparison al log");
});

test("Criminal Bombshell segue la risoluzione multiplayer: distrugge il bersaglio prima del confronto", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const bombshell = makeTroop("criminal-bombshell", {
    name: "Criminal Bombshell",
    omega: 4,
    effect_id: "criminal_bombshell_coin_destroy_attack_extra"
  });
  const defender = makeTroop("equal-omega-defender", { omega: 4 });
  playerOf(state, attackerId).troops[0] = bombshell;
  playerOf(state, defenderId).troops[0] = defender;

  state = beginBattlePhase(state, attackerId);
  state = withRandom(0, () => declareAttack(
    state,
    attackerId,
    0,
    { type: "troop", playerId: defenderId, slotIndex: 0 }
  ));

  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === defender.instanceId));
  assert.equal(playerOf(state, attackerId).troops[0].instanceId, bombshell.instanceId);
  assert.ok(state.log.some(entry => /viene distrutto da Criminal Bombshell/.test(entry.message)));
  assert.equal(state.battle.attack.targetDestroyedByAbility, undefined,
    "il motore multiplayer non conserva un contesto di distruzione speciale nell'attacco");

  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.ok(state.log.some(entry => /il bersaglio non è più nello slot indicato: l'attacco non produce danno diretto/i.test(entry.message)));
  assert.equal(playerOf(state, attackerId).troops[0].instanceId, bombshell.instanceId);
  assert.ok(!state.log.some(entry => entry.omegaComparison?.result === "tie"));
});

test("Non si molla non lancia la moneta quando la propria Truppa attaccante vince", () => {
  const fight = prepareNonSiMollaCombat(5, 2, "attacker");
  let state = passBattlePriority(fight.state, fight.defenderId);
  state = withRandom(0, () => passBattlePriority(state, fight.attackerId));

  assert.ok(playerOf(state, fight.attackerId).troops.some(card => card?.instanceId === fight.attackerInstanceId),
    "la Truppa attaccante del controllore deve sopravvivere");
  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.defenderInstanceId),
    "la Truppa difensiva avversaria deve essere distrutta");
  assert.ok(!state.log.some(entry => entry.message.includes("Non si molla lancia una moneta")),
    "la Spell non deve attivarsi quando la Truppa del controllore sopravvive");
});

test("Non si molla protegge anche una propria Truppa attaccante quando viene distrutta", () => {
  const fight = prepareNonSiMollaCombat(2, 5, "attacker");
  assert.equal(playerOf(fight.state, fight.attackerId).aura, 2,
    "la Spell costa 2 Aura anche quando viene giocata dal giocatore attaccante");
  let state = passBattlePriority(fight.state, fight.defenderId);
  state = withRandom(0, () => passBattlePriority(state, fight.attackerId));

  assert.ok(playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.attackerInstanceId),
    "la propria Truppa attaccante deve essere distrutta dal difensore più forte");
  assert.ok(playerOf(state, fight.defenderId).graveyard.some(card => card.instanceId === fight.defenderInstanceId),
    "con testa viene distrutta anche la Truppa difensiva avversaria");
  assert.ok(playerOf(state, fight.attackerId).graveyard.some(card => card.instanceId === fight.spellInstanceId));
  assert.ok(state.log.some(entry => entry.message.includes("Non si molla lancia una moneta: testa")));
});

test("Non si molla non può essere attivata durante un attacco diretto agli scudi", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  attacker.aura = 4;
  attacker.troops[0] = makeTroop("non-si-molla-direct-attacker");
  const spell = addCard(attacker, "hand", {
    id: "non-si-molla-direct-spell",
    name: "Non si molla",
    game_type: "spell",
    aura_cost: 2,
    effect_id: "non_si_molla_battle_revenge_coin"
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = passBattlePriority(state, defenderId);

  assert.throws(
    () => playBattleSpell(state, attackerId, spell.instanceId, {}),
    error => error?.code === "NON_SI_MOLLA_REQUIRES_CHARACTER_COMBAT"
  );
  assert.ok(playerOf(state, attackerId).hand.some(card => card.instanceId === spell.instanceId));
});

test("Stefano BBQ King conta soltanto i personaggi nel cimitero avversario, inclusi i Commander", () => {
  const bbq = makeTroop("bbq-king", { omega: 1, effect_id: "stefano_bbq_king_graveyard_character_count" });
  const ownGraveTroop = makeTroop("bbq-own-grave");
  const enemyGraveCommander = { id: "bbq-enemy-commander", instanceId: "bbq-enemy-commander", game_type: "commander" };
  const spell = { id: "bbq-spell", instanceId: "bbq-spell", game_type: "spell" };
  const state = { players: [
    { id: "p1", troops: [bbq], commander: { zone: "commander", card: {} }, graveyard: [ownGraveTroop, spell], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [enemyGraveCommander], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", bbq), 2);
});

test("la passiva di Ivan Kira si attiva soltanto quando il Commander è sul campo", () => {
  const commander = {
    id: "ivan-kira", instanceId: "ivan-kira", game_type: "commander", omega: 3,
    commander_passive_effect_id: "ivan_kira_graveyard_omega"
  };
  const opponentGrave = [makeTroop("ivan-grave-1"), makeTroop("ivan-grave-2")];
  const state = { players: [
    { id: "p1", troops: [], commander: { zone: "commander", card: commander }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: opponentGrave, hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", commander), 3);
  state.players[0].commander.zone = "field";
  assert.equal(getEffectiveOmegaValue(state, "p1", commander), 5);
});

test("Mary Rabbit calcola correttamente la differenza dei personaggi sul terreno", () => {
  const mary = makeTroop("mary-rabbit", { omega: 2, effect_id: "mary_rabbit_opponent_field_difference_omega" });
  const ownCommander = { id: "own-commander", instanceId: "own-commander", game_type: "commander" };
  const state = { players: [
    { id: "p1", troops: [mary], commander: { zone: "commander", card: ownCommander }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [makeTroop("opp-1"), makeTroop("opp-2"), makeTroop("opp-3")], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", mary), 4);
  state.players[0].commander.zone = "field";
  assert.equal(getEffectiveOmegaValue(state, "p1", mary), 3, "il Commander sul campo riduce la differenza di un personaggio");
});

test("Older Bisio conta le altre versioni Bisio sul terreno e nei cimiteri", () => {
  const older = makeTroop("older-bisio", { omega: 3, effect_id: "older_bisio_family_field_grave_omega", character_family: "Bisio" });
  const allyBisio = makeTroop("ally-bisio", { character_family: "Bisio" });
  const enemyMarta = makeTroop("enemy-marta", { character_family: "Marta" });
  const graveBisio = makeTroop("grave-bisio", { character_family: "Bisio" });
  const state = { players: [
    { id: "p1", troops: [older, allyBisio], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [enemyMarta], commander: { zone: "commander", card: {} }, graveyard: [graveBisio], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", older), 5);
});

test("Ivan Giorgia guadagna +4 Omega se Giorgia è sul terreno o in un cimitero", () => {
  const ivan = makeTroop("ivan-giorgia", { omega: 2, effect_id: "ivan_giorgia_family_condition_omega" });
  const giorgia = makeTroop("giorgia-grave", { character_family: "Giorgia" });
  const state = { players: [
    { id: "p1", troops: [ivan], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [giorgia], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", ivan), 6);
  state.players[1].graveyard = [];
  assert.equal(getEffectiveOmegaValue(state, "p1", ivan), 2);
  state.players[1].troops[0] = giorgia;
  assert.equal(getEffectiveOmegaValue(state, "p1", ivan), 6);
});

test("COD Stefano guadagna +2 Omega soltanto con un Evento attivo", () => {
  const cod = makeTroop("cod-stefano", { omega: 3, effect_id: "cod_stefano_event_zone_omega" });
  const state = { players: [
    { id: "p1", troops: [cod], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", cod), 3);
  state.eventZone = { card: makeEvent("active-event", "pit_niente_criminal_cup_no_shield_attacks"), controllerId: "p2" };
  assert.equal(getEffectiveOmegaValue(state, "p1", cod), 5);
});

test("Vullo Re dei Giochi riceve +1 Omega quando Vullo Blatta è sul terreno", () => {
  const re = makeTroop("vullo-re", { omega: 5, effect_id: "vullo_re_dei_giochi_summon_vullo_blatta" });
  const blatta = makeTroop("vullo-blatta", { name: "Vullo Blatta" });
  const state = { players: [
    { id: "p1", troops: [re, blatta], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", re), 6);
  state.players[0].troops[1] = null;
  assert.equal(getEffectiveOmegaValue(state, "p1", re), 5);
});

test("Gli Intelligenti ha tre attacchi per turno", () => {
  const intelligent = makeTroop("gli-intelligenti", { effect_id: "gli_intelligenti_three_attacks", attacksThisTurn: 0 });
  const state = { players: [
    { id: "p1", troops: [intelligent], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getTroopAttackAllowance(state, "p1", intelligent), 3);
  intelligent.attacksThisTurn = 2;
  assert.equal(getTroopAttackAllowance(state, "p1", intelligent), 3);
});

test("Criminal Dux pesca dopo la vittoria in combattimento quando è sul campo", () => {
  let state = keepAllMulligans(createFixture());
  state = skipBattlePhase(state, state.activePlayerId);
  state = endTurn(state, state.activePlayerId);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("dux-attacker", { omega: 5 });
  const defender = makeTroop("dux-defender", { omega: 1 });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = defender;
  playerOf(state, attackerId).commander.zone = "field";
  playerOf(state, attackerId).commander.card.commander_passive_effect_id = "criminal_dux_winning_combat_draw";
  const handBefore = playerOf(state, attackerId).hand.length;
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.equal(playerOf(state, defenderId).troops[0], null);
  assert.equal(playerOf(state, attackerId).hand.length, handBefore + 1);
});

test("il Commander schierato può attaccare e può essere bersagliato in combattimento", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const commanderAttackerId = state.activePlayerId;
  const commanderDefenderId = state.players.find(player => player.id !== commanderAttackerId).id;
  const commanderAttacker = playerOf(state, commanderAttackerId);
  const weakDefender = makeTroop("commander-attacks-weak-defender", { omega: 2 });
  commanderAttacker.commander.zone = "field";
  commanderAttacker.commander.slotIndex = 1;
  commanderAttacker.commander.card.omega = 5;
  playerOf(state, commanderDefenderId).troops[0] = weakDefender;
  state = beginBattlePhase(state, commanderAttackerId);
  state = declareAttack(state, commanderAttackerId, 1, { type: "troop", playerId: commanderDefenderId, slotIndex: 0 });
  state = passBattlePriority(state, commanderDefenderId);
  state = passBattlePriority(state, commanderAttackerId);
  assert.equal(playerOf(state, commanderAttackerId).commander.zone, "field");
  assert.equal(playerOf(state, commanderAttackerId).commander.card.attacksThisTurn, 1);
  assert.ok(playerOf(state, commanderDefenderId).graveyard.some(card => card.instanceId === weakDefender.instanceId));
  assert.ok(state.log.some(entry => entry.destroyed === true && entry.card?.instanceId === weakDefender.instanceId), "la distruzione della Truppa deve produrre un evento dedicato");
  assert.ok(state.log.some(entry => entry.type === "combat" && entry.destroyedCards?.some(card => card.instanceId === weakDefender.instanceId)), "il riepilogo del combattimento deve identificare la carta distrutta");

  let defenseState = startSecondTurn(keepAllMulligans(createFixture()));
  const troopAttackerId = defenseState.activePlayerId;
  const commanderDefenderPlayerId = defenseState.players.find(player => player.id !== troopAttackerId).id;
  const troopAttacker = makeTroop("troop-attacks-commander", { omega: 5 });
  const commanderDefender = playerOf(defenseState, commanderDefenderPlayerId);
  playerOf(defenseState, troopAttackerId).troops[0] = troopAttacker;
  commanderDefender.commander.zone = "field";
  commanderDefender.commander.slotIndex = 2;
  commanderDefender.commander.card.omega = 2;
  const commanderCardId = commanderDefender.commander.card.instanceId;
  defenseState = beginBattlePhase(defenseState, troopAttackerId);
  defenseState = declareAttack(defenseState, troopAttackerId, 0, { type: "troop", playerId: commanderDefenderPlayerId, slotIndex: 2 });
  defenseState = passBattlePriority(defenseState, commanderDefenderPlayerId);
  defenseState = passBattlePriority(defenseState, troopAttackerId);
  assert.equal(playerOf(defenseState, commanderDefenderPlayerId).commander.zone, "graveyard");
  assert.ok(playerOf(defenseState, commanderDefenderPlayerId).graveyard.some(card => card.instanceId === commanderCardId));
  assert.ok(defenseState.log.some(entry => entry.destroyed === true && entry.card?.instanceId === commanderCardId), "la distruzione del Commander deve produrre un evento dedicato");
});

test("My Secret può ridurre a zero l'Omega dell'attaccante anche con un bonus temporaneo", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("my-secret-zero-omega-attacker", { omega: 2, turnOmegaBase: 0, turnOmegaBonus: 2 });
  const revealed = addCard(defender, "hand", makeTroop("my-secret-revealed-character"));
  const spell = addCard(defender, "hand", {
    id: "my-secret-zero-spell", name: "My Secret", game_type: "spell",
    effect_id: "my_secret_reveal_character_reduce_attacker_omega", aura_cost: 0
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, { revealCharacterInstanceId: revealed.instanceId });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 0);
  assert.equal(getEffectiveOmegaValue(state, attackerId, playerOf(state, attackerId).troops[0]), 0);
  assert.ok(state.log.some(entry => /My Secret/.test(entry.message) && /restano 0 Omega/.test(entry.message)));
});

test("una scelta Commander pendente impedisce di giocare altre carte", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  owner.commander.card.commander_enter_effect_id = "bera_e_kuma_each_player_bottom_grave";
  owner.aura = 10;
  const ownGrave = makeTroop("pending-own-grave");
  const enemyGrave = makeTroop("pending-enemy-grave");
  owner.graveyard.push(ownGrave);
  playerOf(state, opponentId).graveyard.push(enemyGrave);
  state = commanderEntersField(state, ownerId, { graveyardInstanceId: ownGrave.instanceId });
  const pendingCard = addCard(playerOf(state, ownerId), "hand", makeTroop("pending-card"));
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  assert.throws(
    () => playTroop(state, ownerId, pendingCard.instanceId),
    error => error?.code === "RULE_PENDING"
  );
});


test("Lady Furiosa rimescola una carta dalla mano e poi pesca", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const troop = addCard(player, "hand", makeTroop("lady-furiosa", { effect_id: "lady_furiosa_shuffle_draw" }));
  const recycle = addCard(player, "hand", { id: "lady-recycle", instanceId: "lady-recycle", game_type: "spell" });
  const before = player.hand.length;
  state = withRandom(0, () => playTroop(state, id, troop.instanceId, null, { handRecycleInstanceId: recycle.instanceId }));
  const after = playerOf(state, id);
  assert.ok(after.deck.some(card => card.instanceId === recycle.instanceId) || after.hand.some(card => card.instanceId === recycle.instanceId));
  assert.equal(after.hand.length, before - 1);
});

test("Future Bera recupera una Spell dal cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const spell = addCard(player, "graveyard", { id: "future-bera-spell", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("future-bera", { effect_id: "future_bera_recover_spell" }));
  state = playTroop(state, id, troop.instanceId, null, { graveyardSpellInstanceId: spell.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === spell.instanceId));
  assert.ok(!playerOf(state, id).graveyard.some(card => card.instanceId === spell.instanceId));
});

test("Iaio AI Master sostituisce l'Evento attivo con quello del cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const active = addCard(player, "hand", makeEvent("old-active-event", "pit_niente_criminal_cup_no_shield_attacks"));
  state = playEvent(state, id, active.instanceId);
  const replacement = addCard(playerOf(state, id), "graveyard", makeEvent("iaio-replacement-event", "my_secret_part_2_reveal_negate_attack"));
  const troop = addCard(playerOf(state, id), "hand", makeTroop("iaio-ai", { effect_id: "iaio_ai_master_replace_event" }));
  state = playTroop(state, id, troop.instanceId, null, { graveyardEventInstanceId: replacement.instanceId });
  assert.equal(state.eventZone.card.instanceId, replacement.instanceId);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === active.instanceId));
});

test("Ferdi One More Minute rimescola fino a tre carte da entrambi i cimiteri e guadagna 3 Omega", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const own = playerOf(state, id);
  const enemy = playerOf(state, opponentId);
  const ownCards = [1,2,3,4].map(n => addCard(own, "graveyard", { id: "ferdi-own-" + n, game_type: "spell" }));
  const enemyCards = [1,2].map(n => addCard(enemy, "graveyard", { id: "ferdi-enemy-" + n, game_type: "troop" }));
  const troop = addCard(own, "hand", makeTroop("one-more-minute", { omega: 2, effect_id: "ferdi_one_more_minute_etb_recycle_graveyards_boost_3" }));
  state = playTroop(state, id, troop.instanceId);
  const current = playerOf(state, id);
  const other = playerOf(state, opponentId);
  assert.equal(current.deck.filter(card => ownCards.slice(0,3).some(item => item.instanceId === card.instanceId)).length, 3);
  assert.equal(current.graveyard.some(card => card.instanceId === ownCards[3].instanceId), true);
  assert.equal(other.deck.filter(card => enemyCards.some(item => item.instanceId === card.instanceId)).length, 2);
  assert.equal(current.troops.find(card => card?.instanceId === troop.instanceId).omega, 5);
});

test("Ferdi Parigino cerca una carta Marta e mette in cima la carta scelta del mazzo avversario", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const player = playerOf(state, id);
  const opponent = playerOf(state, opponentId);
  const marta = { ...makeTroop("marta-target"), character_family: "Marta" };
  player.deck.push(marta);
  const opponentTop = opponent.deck[3];
  const troop = addCard(player, "hand", makeTroop("ferdi-parigino", { effect_id: "ferdi_parigino_fetch_marta_opponent_topdeck" }));
  state = playTroop(state, id, troop.instanceId, null, { opponentTopDeckInstanceId: opponentTop.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === marta.instanceId));
  assert.equal(playerOf(state, opponentId).deck[0].instanceId, opponentTop.instanceId);
});

test("Enry God Mode tira un d6 all'ingresso e ottiene il risultato", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("enry-god", { omega: 2, effect_id: "enry_god_mode_d6_enter_coin_attack" }));
  state = withRandom(0.999999, () => playTroop(state, id, troop.instanceId));
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === troop.instanceId).omega, 6);
});

test("Enry Boy Scout mette in cima al mazzo un Evento scelto dalla mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const event = addCard(player, "hand", makeEvent("boy-scout-event", "pit_niente_criminal_cup_no_shield_attacks"));
  const troop = addCard(player, "hand", makeTroop("boy-scout", { effect_id: "enry_boy_scout_topdeck_event" }));
  state = playTroop(state, id, troop.instanceId, null, { eventFromHandInstanceId: event.instanceId });
  assert.equal(playerOf(state, id).deck[0].instanceId, event.instanceId);
  assert.ok(!playerOf(state, id).hand.some(card => card.instanceId === event.instanceId));
});

test("Vullo Myers scarta una carta e distrugge un personaggio avversario CMP", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const player = playerOf(state, id);
  const opponent = playerOf(state, opponentId);
  const discard = addCard(player, "hand", { id: "vullo-myers-discard", game_type: "spell" });
  const target = makeTroop("vullo-myers-target", { rarity_key: "cmp" });
  opponent.troops[0] = target;
  const troop = addCard(player, "hand", makeTroop("vullo-myers", { effect_id: "vullo_myers_discard_destroy_cmp_or_lower" }));
  state = playTroop(state, id, troop.instanceId, null, { discardInstanceId: discard.instanceId, targetTroopInstanceId: target.instanceId });
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === discard.instanceId));
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, opponentId).troops[0], null);
});

test("Mary Holmes rimescola le carte selezionate dalla mano e pesca una carta aggiuntiva", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const recycle = addCard(player, "hand", { id: "mary-recycle", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("mary-holmes", { effect_id: "mary_holmes_shuffle_hand_draw_plus_one" }));
  const before = player.hand.length;
  state = withRandom(0, () => playTroop(state, id, troop.instanceId, null, { shuffleHandInstanceIds: [recycle.instanceId] }));
  const after = playerOf(state, id);
  assert.ok(after.deck.some(card => card.instanceId === recycle.instanceId) || after.hand.some(card => card.instanceId === recycle.instanceId));
  assert.equal(after.hand.length, before);
});

test("Indiana Iaio mette in cima una carta dalla mano e fa pescare entrambi", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const player = playerOf(state, id);
  const selected = addCard(player, "hand", { id: "indiana-top", game_type: "spell" });
  const ownBefore = player.hand.length;
  const enemyBefore = playerOf(state, opponentId).hand.length;
  const troop = addCard(player, "hand", makeTroop("indiana-iaio", { effect_id: "indiana_iaio_topdeck_both_draw" }));
  state = playTroop(state, id, troop.instanceId, null, { topDeckHandInstanceId: selected.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === selected.instanceId));
  assert.equal(playerOf(state, id).hand.length, ownBefore);
  assert.equal(playerOf(state, opponentId).hand.length, enemyBefore + 1);
});

test("Bera Alien Surgeon recupera un personaggio e mette una carta dalla mano in fondo al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const character = addCard(player, "graveyard", makeTroop("bera-alien-target"));
  const bottom = addCard(player, "hand", { id: "bera-alien-bottom", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("bera-alien", { effect_id: "bera_alien_surgeon_recover_character_bottom_hand" }));
  state = playTroop(state, id, troop.instanceId, null, { graveyardCharacterInstanceId: character.instanceId, bottomHandInstanceId: bottom.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === character.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Kuma Dungeon Master assegna il risultato del d6 come Omega", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("kuma-dungeon", { omega: 1, effect_id: "kuma_dungeon_master_d6_enter_omega" }));
  state = withRandom(0.5, () => playTroop(state, id, troop.instanceId));
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === troop.instanceId).omega, 4);
});

test("Marchetts Mathemathician pesca una carta quando il d4 mostra 4", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const before = player.hand.length;
  const troop = addCard(player, "hand", makeTroop("marchetts-math", { omega: 1, effect_id: "marchetts_mathemathician_d4_omega_draw_four" }));
  state = withRandom(0.999999, () => playTroop(state, id, troop.instanceId));
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === troop.instanceId).omega, 4);
  assert.equal(playerOf(state, id).hand.length, before + 1);
});

test("Samu Omega perde due Omega se rivela una Truppa in cima al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.deck[0] = makeTroop("samu-omega-revealed-troop");
  const troop = addCard(player, "hand", makeTroop("samu-omega", { omega: 5, effect_id: "samu_omega_reveal_top_penalty" }));
  state = playTroop(state, id, troop.instanceId);
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === troop.instanceId).omega, 3);
});

test("Chef a Funghi pesca due carte con d4 1 e mette una carta in fondo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const bottom = addCard(player, "hand", { id: "chef-funghi-bottom", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("chef-funghi", { effect_id: "chef_a_funghi_d4_draw_two_bottom_one" }));
  const before = player.hand.length;
  state = withRandom(0, () => playTroop(state, id, troop.instanceId, null, { bottomHandInstanceId: bottom.instanceId }));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
  assert.equal(playerOf(state, id).hand.length, before);
  const rollLog = state.log.find(entry => entry.type === "effect" && entry.dieSides === 4);
  assert.equal(rollLog?.dieRoll, 1);
  assert.match(rollLog?.message || "", /tira un d4: 1/);
});

test("Giorgia Ballerina rimette un Evento in fondo al mazzo e pesca", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const event = addCard(player, "graveyard", makeEvent("ballerina-event", "pit_niente_criminal_cup_no_shield_attacks"));
  const troop = addCard(player, "hand", makeTroop("giorgia-ballerina", { effect_id: "giorgia_ballerina_bottom_event_draw" }));
  const before = player.hand.length;
  state = playTroop(state, id, troop.instanceId, null, { graveyardEventInstanceId: event.instanceId });
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, event.instanceId);
  assert.equal(playerOf(state, id).hand.length, before);
});

test("Samu Afrikaans recupera Scarta la prigione dal cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const prison = addCard(player, "graveyard", makeEvent("prison-event", "scarta_la_prigione_discard_or_destroy"));
  prison.name = "Scarta la prigione, altrimenti...";
  const bottom = addCard(player, "hand", { id: "afrikaans-bottom", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("samu-afrikaans", { effect_id: "samu_afrikaans_recover_prison_event" }));
  state = playTroop(state, id, troop.instanceId, null, { bottomHandInstanceId: bottom.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === prison.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Pisellone Pit riduce di un Omega tutti i personaggi avversari", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const enemy = makeTroop("pisellone-enemy", { omega: 3 });
  playerOf(state, opponentId).troops[0] = enemy;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("pisellone-pit", { effect_id: "pisellone_pit_enter_reduce_enemy_omega" }));
  state = playTroop(state, id, troop.instanceId);
  assert.equal(playerOf(state, opponentId).troops[0].omega, 2);
});

test("Ivan Elder Lord riduce l'Omega del personaggio avversario scelto", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const target = makeTroop("elder-lord-target", { omega: 4 });
  playerOf(state, opponentId).troops[0] = target;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("ivan-elder", { effect_id: "ivan_elder_lord_enter_reduce_enemy_omega" }));
  state = playTroop(state, id, troop.instanceId, null, { targetTroopInstanceId: target.instanceId });
  assert.equal(playerOf(state, opponentId).troops[0].omega, 3);
});

test("Josh fresco di zona distrugge il bersaglio quando esce testa", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const target = makeTroop("josh-fresco-target");
  playerOf(state, opponentId).troops[0] = target;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("josh-fresco", { effect_id: "josh_fresco_di_zona_coin_destroy_field_card" }));
  state = withRandom(0, () => playTroop(state, id, troop.instanceId, null, { targetTroopInstanceId: target.instanceId }));
  assert.equal(playerOf(state, opponentId).troops[0], null);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === target.instanceId));
});

test("Bisio Gang evoca BisiOrezza dalla mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const bisiorezza = addCard(player, "hand", makeTroop("bisiorezza-card", { name: "BisiOrezza" }));
  const gang = addCard(player, "hand", makeTroop("bisio-gang-enter", { effect_id: "bisio_gang_summon_bisiorezza_bonus" }));
  state = playTroop(state, id, gang.instanceId);
  assert.ok(playerOf(state, id).troops.some(card => card?.instanceId === bisiorezza.instanceId));
});

test("Mary Rabbit mette un personaggio in cima e fa pescare entrambi i giocatori", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const player = playerOf(state, id);
  const character = { ...makeTroop("mary-rabbit-topdeck"), character_family: "Marta" };
  player.deck.push(character);
  const beforeEnemy = playerOf(state, opponentId).hand.length;
  const troop = addCard(player, "hand", makeTroop("mary-rabbits-enter", { effect_id: "mary_rabbits_before_ko_topdeck_character_draw" }));
  state = playTroop(state, id, troop.instanceId, null, { deckCharacterInstanceId: character.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === character.instanceId));
  assert.equal(playerOf(state, opponentId).hand.length, beforeEnemy + 1);
});

test("Kuma Teddy Bear attiva l'effetto all'ingresso della Truppa recuperata", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const player = playerOf(state, id);
  const opponent = playerOf(state, opponentId);
  player.aura = 2;

  const revivedPit = addCard(player, "graveyard", makeTroop("kuma-teddy-revived-pisellone", {
    name: "Pisellone Pit",
    omega: 4,
    effect_id: "pisellone_pit_enter_reduce_enemy_omega"
  }));
  const enemy = makeTroop("kuma-teddy-pit-enemy", { omega: 3 });
  opponent.troops[0] = enemy;
  const teddy = addCard(player, "hand", makeTroop("kuma-teddy-with-etb", {
    omega: 2,
    effect_id: "kuma_teddy_bear_pay_aura_summon_grave"
  }));

  state = playTroop(state, id, teddy.instanceId, null, {
    graveyardCharacterInstanceId: revivedPit.instanceId
  });

  assert.equal(playerOf(state, opponentId).troops[0].omega, 2,
    "Pisellone Pit deve applicare il proprio effetto quando viene rianimato da Kuma Teddy Bear");
  assert.ok(playerOf(state, id).troops.some(card => card?.instanceId === revivedPit.instanceId));
  assert.equal(playerOf(state, id).aura, 0,
    "Kuma paga 1 Aura per essere evocata e 1 Aura aggiuntiva per rianimare la Truppa");
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === teddy.instanceId).omega, 3,
    "Kuma Teddy Bear deve comunque guadagnare il proprio +1 Omega temporaneo");
});

test("Future Bera recupera la Spell scelta dal cimitero quando entra", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  player.aura = 3;

  const reveal = addCard(player, "hand", makeTroop("future-bera-family-reveal", {
    rarity_key: "non-dignitosa",
    character_family: "Bera"
  }));
  const spell = addCard(player, "graveyard", {
    id: "future-bera-spell-target",
    name: "Spell recuperata",
    instanceId: "future-bera-spell-target",
    game_type: "spell",
    effect_id: "salva_anche_me_chef_recover_character",
    aura_cost: 1
  });
  const futureBera = addCard(player, "hand", makeTroop("future-bera-enter", {
    name: "Future Bera",
    rarity_key: "cmp",
    character_family: "Bera",
    effect_id: "future_bera_recover_spell",
    aura_cost: 1
  }));

  state = playTroop(state, playerId, futureBera.instanceId, null, {
    graveyardSpellInstanceId: spell.instanceId
  });

  assert.ok(playerOf(state, playerId).troops.some(card => card?.instanceId === futureBera.instanceId));
  assert.ok(playerOf(state, playerId).hand.some(card => card.instanceId === spell.instanceId),
    "la Spell selezionata deve tornare in mano");
  assert.ok(!playerOf(state, playerId).graveyard.some(card => card.instanceId === spell.instanceId));
  assert.ok(playerOf(state, playerId).hand.some(card => card.instanceId === reveal.instanceId),
    "la carta rivelata per il requisito CMP non deve essere consumata");
});

test("Iaio AI Master sostituisce l'Evento attivo con quello scelto dal cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  player.aura = 3;

  const familyOne = addCard(player, "hand", makeTroop("iaio-master-family-one", {
    rarity_key: "non-dignitosa",
    character_family: "Iaio"
  }));
  const familyTwo = addCard(player, "graveyard", makeTroop("iaio-master-family-two", {
    rarity_key: "dignitosa",
    character_family: "Iaio"
  }));
  const selectedEvent = addCard(player, "graveyard", makeEvent(
    "iaio-master-selected-event",
    "ci_rivedremo_put_bottom_recover_character"
  ));
  const previousEvent = makeEvent("iaio-master-previous-event", "pit_niente_criminal_cup_no_shield_attacks");
  state.eventZone = {
    card: previousEvent,
    ownerId: playerId,
    controllerId: playerId,
    turnEffectUsed: false,
    turnPlayerId: playerId,
    turnNumber: state.turnNumber
  };
  const iaio = addCard(player, "hand", makeTroop("iaio-ai-master-enter", {
    name: "Iaio AI Master",
    rarity_key: "profetica",
    character_family: "Iaio",
    effect_id: "iaio_ai_master_replace_event",
    aura_cost: 1
  }));

  state = playTroop(state, playerId, iaio.instanceId, null, {
    returnInstanceIds: [familyOne.instanceId, familyTwo.instanceId],
    graveyardEventInstanceId: selectedEvent.instanceId
  });

  assert.ok(playerOf(state, playerId).troops.some(card => card?.instanceId === iaio.instanceId));
  assert.equal(state.eventZone.card.instanceId, selectedEvent.instanceId,
    "l'Evento scelto deve entrare nella Zona Evento");
  assert.ok(playerOf(state, playerId).graveyard.some(card => card.instanceId === previousEvent.instanceId),
    "l'Evento precedente deve essere distrutto e mandato al cimitero");
  assert.ok(!playerOf(state, playerId).graveyard.some(card => card.instanceId === selectedEvent.instanceId));
  assert.ok(playerOf(state, playerId).deck.some(card => card.instanceId === familyOne.instanceId));
  assert.ok(playerOf(state, playerId).deck.some(card => card.instanceId === familyTwo.instanceId));
});

test("Lady Furiosa rimescola la carta scelta dalla mano e pesca una carta", () => {
  let state = keepAllMulligans(createFixture());
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  player.aura = 3;

  const reveal = addCard(player, "hand", makeTroop("lady-furiosa-family-reveal", {
    rarity_key: "non-dignitosa",
    character_family: "Furiosa"
  }));
  const recycled = addCard(player, "hand", {
    id: "lady-furiosa-recycled-spell",
    instanceId: "lady-furiosa-recycled-spell",
    name: "Carta da rimescolare",
    game_type: "spell",
    effect_id: "salva_anche_me_chef_recover_character",
    aura_cost: 1
  });
  const lady = addCard(player, "hand", makeTroop("lady-furiosa-enter", {
    name: "Lady Furiosa",
    rarity_key: "dignitosa",
    character_family: "Furiosa",
    effect_id: "lady_furiosa_shuffle_draw",
    aura_cost: 1
  }));
  const handBefore = player.hand.length;
  const deckBefore = player.deck.length;

  state = withRandom(0, () => playTroop(state, playerId, lady.instanceId, null, {
    revealInstanceId: reveal.instanceId,
    handRecycleInstanceId: recycled.instanceId
  }));

  const resolvedPlayer = playerOf(state, playerId);
  assert.ok(resolvedPlayer.troops.some(card => card?.instanceId === lady.instanceId));
  assert.ok(resolvedPlayer.deck.some(card => card.instanceId === recycled.instanceId),
    "la carta scelta deve essere rimescolata nel mazzo");
  assert.ok(resolvedPlayer.hand.some(card => card.instanceId === reveal.instanceId),
    "la carta rivelata per il requisito Dignitosa deve rimanere in mano");
  assert.equal(resolvedPlayer.hand.length, handBefore - 1,
    "si gioca Lady Furiosa, si rimescola una carta e se ne pesca una");
  assert.equal(resolvedPlayer.deck.length, deckBefore,
    "il rimescolamento aggiunge una carta al mazzo e la pescata ne rimuove una");
});

test("Kuma Teddy Bear paga un'Aura, evoca dal cimitero e guadagna +1 Omega temporaneo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 2;
  const revived = addCard(player, "graveyard", makeTroop("kuma-teddy-revived"));
  const teddy = addCard(player, "hand", makeTroop("kuma-teddy", { omega: 2, effect_id: "kuma_teddy_bear_pay_aura_summon_grave" }));
  state = playTroop(state, id, teddy.instanceId, null, { graveyardCharacterInstanceId: revived.instanceId });
  assert.ok(playerOf(state, id).troops.some(card => card?.instanceId === revived.instanceId));
  assert.equal(playerOf(state, id).aura, 0);
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === teddy.instanceId).omega, 3);
});

test("Stefano K con un 6 distrugge uno scudo avversario", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("stefano-k", { omega: 1, effect_id: "stefano_k_d6_enter_destroy_shield_six" }));
  state = withRandom(0.999999, () => playTroop(state, id, troop.instanceId));
  assert.equal(playerOf(state, id).troops.find(card => card?.instanceId === troop.instanceId).omega, 6);
  assert.equal(playerOf(state, opponentId).shields, 2);
});


test("Kuma Prince Charming recupera una Spell dal cimitero quando attacca", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const spell = addCard(player, "graveyard", { id: "kuma-attack-spell", game_type: "spell" });
  player.troops[0] = makeTroop("kuma-prince", { effect_id: "kuma_prince_charming_recover_spell_attack" });
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: state.players.find(p => p.id !== id).id });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === spell.instanceId));
});

test("Enry God Mode guadagna +3 Omega quando la moneta dà testa durante l'attacco", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  playerOf(state, id).troops[0] = makeTroop("enry-god-attack", { omega: 2, effect_id: "enry_god_mode_d6_enter_coin_attack" });
  state = beginBattlePhase(state, id);
  state = withRandom(0, () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }));
  assert.equal(playerOf(state, id).troops[0].omega, 5);
});

test("Marchett Tekken King guadagna Omega temporaneo in base al d4", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  playerOf(state, id).troops[0] = makeTroop("marchett-tekken", { omega: 2, effect_id: "marchett_tekken_king_d4_attack_omega" });
  state = beginBattlePhase(state, id);
  state = withRandom(0.25, () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }));
  assert.equal(playerOf(state, id).troops[0].omega, 4);
  assert.equal(playerOf(state, id).troops[0].turnOmegaBase, 2);
});

test("Criminal Bombshell distrugge il bersaglio e ottiene un attacco aggiuntivo con testa", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const target = makeTroop("bombshell-target", { omega: 5 });
  playerOf(state, opponentId).troops[0] = target;
  playerOf(state, id).troops[0] = makeTroop("criminal-bombshell", { effect_id: "criminal_bombshell_coin_destroy_attack_extra" });
  state = beginBattlePhase(state, id);
  state = withRandom(0, () => declareAttack(state, id, 0, { type: "troop", playerId: opponentId, slotIndex: 0 }));
  assert.equal(playerOf(state, opponentId).troops[0], null);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, id).troops[0].additionalAttacksThisTurn, 1);
});

test("PitSuka guadagna 1 Aura quando il d4 mostra 4 durante l'attacco", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const player = playerOf(state, id);
  player.aura = 0;
  player.auraTapped = 0;
  player.troops[0] = makeTroop("pitsuka", { effect_id: "pitsuka_d4_attack_gain_aura" });
  state = beginBattlePhase(state, id);
  state = withRandom(0.999999, () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }));
  assert.equal(playerOf(state, id).aura, 1);
});

test("Bisio Bankai guadagna Omega in base alle Spell nei due cimiteri", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  addCard(playerOf(state, id), "graveyard", { id: "bankai-spell-1", game_type: "spell" });
  addCard(playerOf(state, opponentId), "graveyard", { id: "bankai-spell-2", game_type: "spell" });
  addCard(playerOf(state, opponentId), "graveyard", { id: "bankai-spell-3", game_type: "spell" });
  playerOf(state, id).troops[0] = makeTroop("bisio-bankai", { omega: 2, effect_id: "bisio_bankai_spells_graveyards_attack_omega" });
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: opponentId });
  assert.equal(playerOf(state, id).troops[0].omega, 5);
  assert.equal(playerOf(state, id).troops[0].turnOmegaBonus, 3);
});

test("Josh Osi guadagna 1 Omega per ogni personaggio nei due cimiteri e attacca senza costi aggiuntivi", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const player = playerOf(state, id);
  const opponent = playerOf(state, opponentId);
  addCard(player, "graveyard", makeTroop("josh-own-grave"));
  addCard(opponent, "graveyard", { id: "josh-opponent-commander", instanceId: "josh-opponent-commander", game_type: "commander" });
  const josh = makeTroop("josh-osi", { omega: 2, effect_id: "josh_osi_graveyard_omega" });
  player.troops[0] = josh;
  assert.equal(getEffectiveOmegaValue(state, id, josh), 4);
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: opponentId });
  assert.equal(playerOf(state, id).graveyard.length, 1, "l'attacco non deve richiedere di scartare o macinare carte");
});

test("Josh Capoeira ottiene Omega fino alla fine della battaglia e poi torna al valore base", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  playerOf(state, id).troops[0] = makeTroop("josh-capoeira", { omega: 2, effect_id: "josh_capoeira_d6_combat_omega" });
  state = beginBattlePhase(state, id);
  state = withRandom(0.5, () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }));
  assert.equal(playerOf(state, id).troops[0].omega, 6);
  assert.equal(playerOf(state, id).troops[0].battleOmegaBase, 2);
  state = passBattlePriority(state, opponentId);
  state = passBattlePriority(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 2);
  assert.equal(playerOf(state, id).troops[0].battleOmegaBase, undefined);
});

test("Samu Giovediddi annulla l'attacco quando la moneta dà croce", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  playerOf(state, id).troops[0] = makeTroop("samu-giovediddi", { effect_id: "samu_giovediddi_coin_cancel_attack" });
  state = beginBattlePhase(state, id);
  state = withRandom(0.99, () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }));
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, id).troops[0].attacksThisTurn, 1);
});

test("Giorgia Queen guadagna Omega pari agli scudi del proprio controllore quando viene attaccata", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  const queen = makeTroop("giorgia-queen", { omega: 2, effect_id: "giorgia_queen_attacked_shield_omega" });
  playerOf(state, defenderId).troops[0] = queen;
  playerOf(state, defenderId).shields = 2;
  playerOf(state, attackerId).troops[0] = makeTroop("queen-attacker", { omega: 5 });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  assert.equal(playerOf(state, defenderId).troops[0].omega, 4);
});

test("Criminal Pumped riduce di 1 Omega l'attaccante quando la moneta dà testa", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("pumped-attacker", { omega: 5 });
  playerOf(state, defenderId).troops[0] = makeTroop("criminal-pumped", { effect_id: "criminal_pumped_coin_defender_reduce_attacker" });
  state = beginBattlePhase(state, attackerId);
  state = withRandom(0, () => declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 }));
  assert.equal(playerOf(state, attackerId).troops[0].omega, 4);
});

test("Lady Furiosa e Bat Down torna in mano quando viene distrutto uno scudo", () => {
  let state = keepAllMulligans(createFixture());
  const targetId = state.activePlayerId;
  const sourceId = state.players.find(p => p.id !== targetId).id;
  const lady = addCard(playerOf(state, targetId), "graveyard", makeTroop("lady-bat-down", { effect_id: "lady_furiosa_bat_down_return_from_grave_on_shield" }));
  state = applyDirectDamage(state, targetId, 1, { playerId: sourceId });
  assert.equal(playerOf(state, targetId).shields, 2);
  assert.ok(playerOf(state, targetId).hand.some(card => card.instanceId === lady.instanceId));
  assert.ok(!playerOf(state, targetId).graveyard.some(card => card.instanceId === lady.instanceId));
});

test("Criminal Moriarty guadagna 1 Omega per ogni scudo distrutto", () => {
  let state = keepAllMulligans(createFixture());
  const targetId = state.activePlayerId;
  const sourceId = state.players.find(p => p.id !== targetId).id;
  const moriarty = makeTroop("criminal-moriarty", { omega: 2, effect_id: "criminal_moriarty_shield_omega" });
  playerOf(state, targetId).troops[0] = moriarty;
  state = applyDirectDamage(state, targetId, 1, { playerId: sourceId });
  assert.equal(playerOf(state, targetId).troops[0].omega, 3);
});

test("Ivan Nosferatu fa pescare il controllore quando viene distrutto in combattimento", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("nosferatu-attacker", { omega: 6 });
  const nosferatu = makeTroop("ivan-nosferatu", { omega: 1, effect_id: "ivan_nosferatu_draw_on_destroy" });
  playerOf(state, defenderId).troops[0] = nosferatu;
  const handBefore = playerOf(state, defenderId).hand.length;
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === nosferatu.instanceId));
  assert.equal(playerOf(state, defenderId).hand.length, handBefore + 1);
});

test("Chef Watson recupera una Spell e guadagna +1 Omega a fine turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const spell = addCard(player, "graveyard", { id: "chef-watson-spell", game_type: "spell" });
  const chef = makeTroop("chef-watson", { omega: 3, effect_id: "chef_watson_end_turn_recover_spell_omega" });
  player.troops[0] = chef;
  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === spell.instanceId));
  assert.equal(playerOf(state, id).troops[0].omega, 4);
});


test("Salva anche me, Chef recupera un personaggio e mette la Spell in fondo al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const target = addCard(player, "graveyard", makeTroop("salva-chef-target"));
  const spell = addCard(player, "hand", { id: "salva-chef-spell", game_type: "spell", effect_id: "salva_anche_me_chef_recover_character", aura_cost: 1 });
  state = playSpell(state, id, spell.instanceId, { graveyardInstanceId: target.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, spell.instanceId);
});

test("L'inizio della fine riporta in mano una Truppa e distrugge quella avversaria", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const own = makeTroop("inizio-own");
  const enemy = makeTroop("inizio-enemy");
  playerOf(state, id).troops[0] = own;
  playerOf(state, opponentId).troops[0] = enemy;
  const spell = addCard(playerOf(state, id), "hand", {
    id: "inizio-fine-spell", game_type: "spell",
    effect_id: "l_inizio_della_fine_bounce_destroy", aura_cost: 1
  });
  state = playSpell(state, id, spell.instanceId, {
    ownTroopInstanceId: own.instanceId,
    enemyTroopInstanceId: enemy.instanceId
  });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === own.instanceId));
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === enemy.instanceId));
});

test("You are next, GOAT assegna un attacco aggiuntivo con un risultato almeno 3", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const attacker = makeTroop("you-are-next-attacker");
  playerOf(state, id).troops[0] = attacker;
  const spell = addCard(playerOf(state, id), "hand", {
    id: "you-are-next-spell", game_type: "spell",
    effect_id: "you_are_next_goat_roll_extra_attack", aura_cost: 1
  });
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: opponentId });
  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = withRandom(0.5, () => passBattlePriority(state, id));
  assert.equal(playerOf(state, id).troops[0].additionalAttacksThisTurn, 1);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === spell.instanceId));
});

test("Who is she? assegna all'attaccante Omega pari agli scudi del controllore", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const attacker = makeTroop("who-is-she-attacker", { omega: 2 });
  playerOf(state, id).troops[0] = attacker;
  playerOf(state, id).shields = 2;
  const spell = addCard(playerOf(state, id), "hand", {
    id: "who-is-she-spell", game_type: "spell",
    effect_id: "who_is_she_shields_attack_omega", aura_cost: 1
  });
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: opponentId });
  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = passBattlePriority(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 4);
});

test("Guardare ma non toccare rivela la mano e annulla l'attacco", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("guardare-attacker", { omega: 4 });
  const spell = addCard(playerOf(state, defenderId), "hand", {
    id: "guardare-spell", game_type: "spell",
    effect_id: "guardare_ma_non_toccare_reveal_negate_attack", aura_cost: 1
  });
  const shields = playerOf(state, defenderId).shields;
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, {});
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, defenderId).shields, shields);
});

test("My Secret rivela un personaggio e riduce di 3 Omega l'attaccante", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("my-secret-attacker", { omega: 5 });
  const revealed = addCard(playerOf(state, defenderId), "hand", makeTroop("my-secret-revealed-character"));
  const spell = addCard(playerOf(state, defenderId), "hand", {
    id: "my-secret-spell", game_type: "spell",
    effect_id: "my_secret_reveal_character_reduce_attacker_omega", aura_cost: 1
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, { revealCharacterInstanceId: revealed.instanceId });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 2);
});

test("I Am The Blade distrugge il difensore e fa pescare il giocatore difensore", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  const defender = makeTroop("blade-defender", { omega: 6 });
  playerOf(state, attackerId).troops[0] = makeTroop("blade-attacker", { omega: 2 });
  playerOf(state, defenderId).troops[0] = defender;
  const handBefore = playerOf(state, defenderId).hand.length;
  const spell = addCard(playerOf(state, attackerId), "hand", {
    id: "blade-spell", game_type: "spell",
    effect_id: "i_am_the_blade_destroy_defender_draw", aura_cost: 1
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, spell.instanceId, {});
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === defender.instanceId));
  assert.equal(playerOf(state, defenderId).hand.length, handBefore + 1);
});

test("L'Ascensione rimescola i bersagli dal cimitero e assegna il bonus Omega", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  const attacker = makeTroop("ascensione-attacker", { omega: 2 });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = makeTroop("ascensione-defender", { omega: 3 });
  const graveCards = [1,2].map(n => addCard(playerOf(state, attackerId), "graveyard", { id: "ascensione-grave-" + n, game_type: "spell" }));
  const spell = addCard(playerOf(state, attackerId), "hand", {
    id: "ascensione-spell", game_type: "spell",
    effect_id: "l_ascensione_graveyard_shuffle_combat_omega", aura_cost: 1
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, spell.instanceId, { graveyardInstanceIds: graveCards.map(card => card.instanceId) });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.ok(graveCards.every(card => playerOf(state, attackerId).deck.some(item => item.instanceId === card.instanceId)));
  assert.equal(playerOf(state, attackerId).troops[0].omega, 4);
});

test("Mary Holmes vs ??? scambia i valori Omega prima del combattimento", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  playerOf(state, attackerId).troops[0] = makeTroop("mary-vs-attacker", { omega: 2 });
  const defender = makeTroop("mary-vs-defender", { omega: 5 });
  playerOf(state, defenderId).troops[0] = defender;
  const spell = addCard(playerOf(state, attackerId), "hand", {
    id: "mary-vs-spell", game_type: "spell",
    effect_id: "mary_holmes_vs_swap_combat_omega", aura_cost: 1
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, spell.instanceId, {});
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 5);
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === defender.instanceId));
});

test("Possessione manda carte al cimitero e riduce l'Omega dell'attaccante", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(p => p.id !== attackerId).id;
  const attacker = makeTroop("possessione-attacker", { omega: 5 });
  playerOf(state, attackerId).troops[0] = attacker;
  const before = playerOf(state, defenderId).graveyard.length;
  const spell = addCard(playerOf(state, defenderId), "hand", {
    id: "possessione-spell", game_type: "spell",
    effect_id: "possessione_mill_reduce_enemy_omega", aura_cost: 1
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, { millCount: 2 });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 3);
  assert.equal(playerOf(state, defenderId).graveyard.length, before + 3, 'due carte macinate più la Spell risolta');
});

test("Ti presto 5 euro potenzia le Truppe CMP e fa pescare all'inizio del turno", () => {
  let state = keepAllMulligans(createFixture());
  const controllerId = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== controllerId).id;
  const dignitosa = makeTroop("ti-presto-dignitosa", { omega: 2, rarity_key: "dignitosa" });
  playerOf(state, controllerId).troops[0] = dignitosa;
  const event = addCard(playerOf(state, controllerId), "hand", makeEvent("ti-presto-event", "ti_presto_5_euro_draw_and_dignitosa_cmp_bonus"));
  state = playEvent(state, controllerId, event.instanceId);
  assert.equal(getEffectiveOmegaValue(state, controllerId, dignitosa), 3);
  const opponentBefore = playerOf(state, opponentId).hand.length;
  state = skipBattlePhase(state, controllerId);
  state = endTurn(state, controllerId);
  assert.equal(playerOf(state, opponentId).hand.length, opponentBefore + 2);
});

test("Mai far arrabbiare la sposa consente tre attivazioni e poi si autodistrugge", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const target = makeTroop("sposa-target", { omega: 1 });
  playerOf(state, id).troops[0] = target;
  const event = addCard(playerOf(state, id), "hand", makeEvent("sposa-event", "mai_far_arrabbiare_la_sposa_three_activations"));
  state = playEvent(state, id, event.instanceId);
  for (let n=1;n<=3;n+=1) {
    const discard = addCard(playerOf(state, id), "hand", { id: "sposa-discard-" + n, game_type: "spell" });
    state = activateEventAbility(state, id, { discardInstanceId: discard.instanceId, targetTroopInstanceId: target.instanceId });
  }
  assert.equal(playerOf(state, id).troops[0].omega, 10);
  assert.equal(state.eventZone, null);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === event.instanceId));
});

test("Final Battle recupera una Profetica e mette una carta in fondo al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const prophecy = { id: "final-battle-prophecy", instanceId: "final-battle-prophecy", game_type: "troop", rarity_key: "profetica" };
  playerOf(state, id).deck.push(prophecy);
  const bottom = addCard(playerOf(state, id), "hand", { id: "final-battle-bottom", game_type: "spell" });
  const event = addCard(playerOf(state, id), "hand", makeEvent("final-battle-event", "final_battle_search_prophetic_then_bottom"));
  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, { deckCardInstanceId: prophecy.instanceId, bottomHandInstanceId: bottom.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === prophecy.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});


test("My Secret rimette una carta dal cimitero in fondo al mazzo e dà +2 Omega temporanei", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const troop = makeTroop("my-secret-event-target", { omega: 3 });
  player.troops[0] = troop;
  const graveCard = addCard(player, "graveyard", { id: "my-secret-grave-card", game_type: "spell" });
  const event = addCard(player, "hand", makeEvent("my-secret-new-event", "my_secret_graveyard_bottom_buff_troop"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, {
    graveyardInstanceId: graveCard.instanceId,
    targetTroopInstanceId: troop.instanceId
  });

  assert.ok(!playerOf(state, id).graveyard.some(card => card.instanceId === graveCard.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, graveCard.instanceId);
  assert.equal(playerOf(state, id).troops[0].omega, 5);
  assert.equal(playerOf(state, id).troops[0].turnOmegaBonus, 2);

  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 3, "il bonus Omega deve scadere alla fine del turno");
});

test("Furiosa è nei guai! riporta una propria Truppa in mano e riduce di 2 Omega tutte le Truppe avversarie", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const own = makeTroop("furiosa-event-bounce");
  const enemyOne = makeTroop("furiosa-enemy-one", { omega: 4 });
  const enemyTwo = makeTroop("furiosa-enemy-two", { omega: 2 });
  playerOf(state, id).troops[0] = own;
  playerOf(state, opponentId).troops[0] = enemyOne;
  playerOf(state, opponentId).troops[1] = enemyTwo;
  const event = addCard(playerOf(state, id), "hand", makeEvent("furiosa-new-event", "furiosa_bounce_team_omega_debuff"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, { troopInstanceId: own.instanceId });

  assert.equal(playerOf(state, id).troops[0], null);
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === own.instanceId));
  assert.equal(playerOf(state, opponentId).troops[0].omega, 2);
  assert.equal(playerOf(state, opponentId).troops[1].omega, 0);
  assert.equal(playerOf(state, opponentId).troops[0].turnOmegaBonus, -2);
  assert.equal(playerOf(state, opponentId).troops[1].turnOmegaBonus, -2);

  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  assert.equal(playerOf(state, opponentId).troops[0].omega, 4);
  assert.equal(playerOf(state, opponentId).troops[1].omega, 2);
});

test("You are next, goat. assegna l'attacco aggiuntivo al giocatore attivo anche se non controlla l'Evento", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const activeId = state.activePlayerId;
  const eventOwnerId = state.players.find(player => player.id !== activeId).id;
  const attacker = makeTroop("you-are-next-event-attacker", { omega: 4 });
  const defender = makeTroop("you-are-next-event-defender", { omega: 2 });
  playerOf(state, activeId).troops[0] = attacker;
  playerOf(state, eventOwnerId).troops[0] = defender;
  const event = makeEvent("you-are-next-new-event", "you_are_next_goat_kill_coin_extra_attack");
  state.eventZone = {
    card: event, ownerId: eventOwnerId, controllerId: eventOwnerId,
    turnEffectUsed: false, turnPlayerId: activeId, turnNumber: state.turnNumber
  };

  state = beginBattlePhase(state, activeId);
  state = declareAttack(state, activeId, 0, {
    type: "troop", playerId: eventOwnerId, slotIndex: 0
  });
  state = passBattlePriority(state, eventOwnerId);
  state = withRandom(0, () => passBattlePriority(state, activeId));

  assert.ok(playerOf(state, eventOwnerId).graveyard.some(card => card.instanceId === defender.instanceId));
  assert.equal(playerOf(state, activeId).troops[0].additionalAttacksThisTurn, 1);
  assert.ok(state.log.some(entry => /You are next, goat\. lancia una moneta: testa/i.test(entry.message)));
});

test("Who is she? pesca una Truppa CMP e manda la prima carta avversaria al cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const drawn = makeTroop("who-is-she-cmp-drawn", { rarity_key: "cmp" });
  const milled = makeTroop("who-is-she-opponent-milled");
  playerOf(state, id).deck.unshift(drawn);
  playerOf(state, opponentId).deck.unshift(milled);
  const event = addCard(playerOf(state, id), "hand", makeEvent("who-is-she-new-event", "who_is_she_draw_dignitosa_mill"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, {});

  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === drawn.instanceId));
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === milled.instanceId));
  assert.ok(!playerOf(state, opponentId).deck.some(card => card.instanceId === milled.instanceId));
});

test("Who is she? non manda carte al cimitero avversario se pesca una carta non Dignitosa e non CMP", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const drawn = makeTroop("who-is-she-nondignitosa-drawn", { rarity_key: "non-dignitosa" });
  const milled = makeTroop("who-is-she-opponent-untouched");
  playerOf(state, id).deck.unshift(drawn);
  playerOf(state, opponentId).deck.unshift(milled);
  const event = addCard(playerOf(state, id), "hand", makeEvent("who-is-she-negative-event", "who_is_she_draw_dignitosa_mill"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, {});

  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === drawn.instanceId));
  assert.ok(playerOf(state, opponentId).deck.some(card => card.instanceId === milled.instanceId));
  assert.ok(!playerOf(state, opponentId).graveyard.some(card => card.instanceId === milled.instanceId));
});

test("Guardare ma non toccare impedisce a una Spell avversaria di distruggere le sue Truppe", () => {
  let state = keepAllMulligans(createFixture());
  const eventOwnerId = state.activePlayerId;
  const event = addCard(playerOf(state, eventOwnerId), "hand", makeEvent("guardare-new-event", "guardare_ma_non_toccare_reveal_hand_spell_protection"));
  state = playEvent(state, eventOwnerId, event.instanceId);
  state = skipBattlePhase(state, eventOwnerId);
  state = endTurn(state, eventOwnerId);

  const attackerId = state.activePlayerId;
  const attacker = makeTroop("guardare-spell-attacker", { omega: 5 });
  const protectedTroop = makeTroop("guardare-protected-troop", { omega: 6 });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, eventOwnerId).troops[0] = protectedTroop;
  playerOf(state, attackerId).aura = 1;
  const spell = addCard(playerOf(state, attackerId), "hand", {
    id: "guardare-incoming-spell",
    game_type: "spell",
    aura_cost: 1,
    effect_id: "i_am_the_blade_destroy_defender_draw"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: eventOwnerId, slotIndex: 0 });
  state = passBattlePriority(state, eventOwnerId);
  state = playBattleSpell(state, attackerId, spell.instanceId, {});
  state = passBattlePriority(state, eventOwnerId);
  state = passBattlePriority(state, attackerId);

  assert.equal(playerOf(state, eventOwnerId).troops[0].instanceId, protectedTroop.instanceId);
  assert.ok(!playerOf(state, eventOwnerId).graveyard.some(card => card.instanceId === protectedTroop.instanceId));
  assert.ok(state.log.some(entry => /Guardare ma non toccare impedisce alla Spell avversaria/i.test(entry.message)));
});

test("Final Battle con testa raddoppia Omega, porta a 3 attacchi totali e distrugge la Truppa a fine turno", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const attacker = makeTroop("final-battle-heads-attacker", {
    omega: 3,
    attacksThisTurn: 1,
    additionalAttacksThisTurn: 1
  });
  const defender = makeTroop("final-battle-heads-defender", { omega: 5 });
  playerOf(state, id).troops[0] = attacker;
  playerOf(state, opponentId).troops[0] = defender;
  playerOf(state, id).aura = 5;
  const spell = addCard(playerOf(state, id), "hand", {
    id: "final-battle-heads-spell", name: "Final Battle", game_type: "spell",
    aura_cost: 5, effect_id: "final_battle_coin_combat_buff_or_discard"
  });

  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "troop", playerId: opponentId, slotIndex: 0 });
  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = withRandom(0, () => passBattlePriority(state, id));

  assert.equal(playerOf(state, id).troops[0].omega, 6);
  assert.equal(playerOf(state, id).troops[0].additionalAttacksThisTurn, 2, "l'attacco in corso più due aggiuntivi fanno tre attacchi totali");
  assert.ok(state.delayedDestruction.some(entry => entry.instanceId === attacker.instanceId));
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === defender.instanceId));

  state = finishBattlePhase(state, id);
  state = endTurn(state, id);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === attacker.instanceId));
  assert.ok(!playerOf(state, id).troops.some(card => card?.instanceId === attacker.instanceId));
});

test("Final Battle con croce riduce di 3 Omega e permette all'avversario di scegliere la carta da scartare", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const attacker = makeTroop("final-battle-tails-attacker", { omega: 3 });
  const defender = makeTroop("final-battle-tails-defender", { omega: 4 });
  playerOf(state, id).troops[0] = attacker;
  playerOf(state, opponentId).troops[0] = defender;
  playerOf(state, id).aura = 5;
  const opponentDiscard = addCard(playerOf(state, opponentId), "hand", {
    id: "final-battle-random-discard", game_type: "spell"
  });
  const spell = addCard(playerOf(state, id), "hand", {
    id: "final-battle-tails-spell", name: "Final Battle", game_type: "spell",
    aura_cost: 5, effect_id: "final_battle_coin_combat_buff_or_discard"
  });

  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "troop", playerId: opponentId, slotIndex: 0 });
  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = withRandom(0.75, () => passBattlePriority(state, id));

  assert.equal(playerOf(state, opponentId).graveyard.find(card => card.instanceId === defender.instanceId)?.omega, 1);
  assert.equal(state.pendingRuleResolution?.type, "final_battle_discard_choice");
  assert.equal(state.pendingRuleResolution?.playerId, opponentId);
  assert.ok(!playerOf(state, opponentId).graveyard.some(card => card.instanceId === opponentDiscard.instanceId));
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === defender.instanceId));

  state = resolveFinalBattleDiscardChoice(state, opponentId, opponentDiscard.instanceId);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === opponentDiscard.instanceId));
  assert.equal(state.pendingRuleResolution, null);
  assert.equal(state.phase, "battle");
});


test("Final Battle completa automaticamente lo scarto se il timer scade", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const attacker = makeTroop("final-battle-timeout-attacker", { omega: 3 });
  const defender = makeTroop("final-battle-timeout-defender", { omega: 4 });
  playerOf(state, id).troops[0] = attacker;
  playerOf(state, opponentId).troops[0] = defender;
  playerOf(state, id).aura = 5;
  const spell = addCard(playerOf(state, id), "hand", {
    id: "final-battle-timeout-spell", name: "Final Battle", game_type: "spell",
    aura_cost: 5, effect_id: "final_battle_coin_combat_buff_or_discard"
  });

  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "troop", playerId: opponentId, slotIndex: 0 });
  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = withRandom(0.75, () => passBattlePriority(state, id));

  const automaticDiscard = playerOf(state, opponentId).hand[0];
  assert.ok(automaticDiscard);
  assert.equal(state.pendingRuleResolution?.type, "final_battle_discard_choice");

  state = expireTurn(state, id);

  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === automaticDiscard.instanceId));
  assert.equal(state.pendingRuleResolution, null);
  assert.equal(state.activePlayerId, opponentId);
});

test("Salva anche me, Chef! tappa 2 Aura e recupera un personaggio dal cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 3;
  const character = addCard(player, "graveyard", makeTroop("salva-chef-event-character"));
  const event = addCard(player, "hand", makeEvent("salva-chef-new-event", "salva_anche_me_chef_spend_two_aura_recover_character"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, { graveyardCharacterInstanceId: character.instanceId });

  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === character.instanceId));
  assert.ok(!playerOf(state, id).graveyard.some(card => card.instanceId === character.instanceId));
  assert.equal(playerOf(state, id).aura, 1);
  assert.equal(playerOf(state, id).auraTapped, 2);
});

test("Becoming Holmes rivela una carta Dignitosa o Non Dignitosa, cerca CMP/Profetica e mette una carta in fondo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const revealed = addCard(player, "hand", makeTroop("becoming-holmes-revealed", { rarity_key: "dignitosa" }));
  const bottom = addCard(player, "hand", { id: "becoming-holmes-bottom", game_type: "spell" });
  const found = addCard(player, "deck", makeTroop("becoming-holmes-found", { rarity_key: "profetica" }));
  const event = addCard(player, "hand", makeEvent("becoming-holmes-new-event", "becoming_holmes_reveal_search_cmp_prophetic_bottom"));

  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, {
    revealCharacterInstanceId: revealed.instanceId,
    deckCardInstanceId: found.instanceId,
    bottomHandInstanceId: bottom.instanceId
  });

  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === revealed.instanceId), "la carta rivelata resta in mano");
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === found.instanceId), "la Truppa cercata viene aggiunta alla mano");
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Scarta la prigione apre una scelta obbligatoria all'inizio del turno avversario", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== ownerId).id;
  const event = addCard(playerOf(state, ownerId), "hand", makeEvent("prigione-event", "scarta_la_prigione_discard_or_destroy"));
  const discard = addCard(playerOf(state, opponentId), "hand", { id: "prigione-discard", game_type: "spell" });
  state = playEvent(state, ownerId, event.instanceId);
  state = skipBattlePhase(state, ownerId);
  state = endTurn(state, ownerId);
  assert.equal(state.pendingRuleResolution.type, "scarta_la_prigione_choice");
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  state = resolveScartaLaPrigioneChoice(state, opponentId, { type: "discard", instanceId: discard.instanceId });
  assert.equal(state.pendingRuleResolution, null);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === discard.instanceId));
});

test("Scarta la prigione mantiene la propria scelta e poi riprende la pescata del Commander", () => {
  let state = keepAllMulligans(createFixture());
  const eventOwnerId = state.activePlayerId;
  const affectedPlayerId = state.players.find(player => player.id !== eventOwnerId).id;
  const affectedPlayer = playerOf(state, affectedPlayerId);
  affectedPlayer.commander.card.commander_activated_effect_id = "re_stregone_optional_reveal_non_troop_draw";
  const event = addCard(playerOf(state, eventOwnerId), "hand",
    makeEvent("prigione-with-re-stregone", "scarta_la_prigione_discard_or_destroy"));
  const discard = addCard(affectedPlayer, "hand", {
    id: "prigione-deferred-discard", name: "Carta da scartare", game_type: "spell"
  });

  state = playEvent(state, eventOwnerId, event.instanceId);
  state = skipBattlePhase(state, eventOwnerId);
  state = endTurn(state, eventOwnerId);

  assert.equal(state.pendingRuleResolution?.type, "scarta_la_prigione_choice");
  assert.equal(state.pendingRuleResolution.playerId, affectedPlayerId);
  assert.equal(state.pendingTurnStartDrawPlayerId, affectedPlayerId,
    "la pescata di inizio turno deve restare in attesa, non sovrascrivere la scelta dell'Evento");

  state = resolveScartaLaPrigioneChoice(state, affectedPlayerId, {
    type: "discard", instanceId: discard.instanceId
  });
  assert.equal(state.pendingRuleResolution?.type, "re_stregone_optional_reveal",
    "dopo la scelta dell'Evento deve comparire la scelta di rivelazione del Commander");
  assert.equal(state.pendingRuleResolution.playerId, affectedPlayerId);
  const drawn = playerOf(state, affectedPlayerId).hand.find(card =>
    card.instanceId === state.pendingRuleResolution.drawnInstanceId
  );
  assert.ok(drawn, "la normale carta di turno deve essere pescata dopo la scelta dell'Evento");
  assert.equal(state.pendingTurnStartDrawPlayerId, null);
});

test("Ci rivedremo recupera un personaggio pagando una carta dalla mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const target = addCard(playerOf(state, id), "graveyard", makeTroop("ci-rivedremo-target"));
  const bottom = addCard(playerOf(state, id), "hand", { id: "ci-rivedremo-bottom", game_type: "spell" });
  const event = addCard(playerOf(state, id), "hand", makeEvent("ci-rivedremo-event", "ci_rivedremo_put_bottom_recover_character"));
  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, { bottomHandInstanceId: bottom.instanceId, graveyardCharacterInstanceId: target.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Momento Game spende Aura e concede un attacco aggiuntivo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const troop = makeTroop("momento-game-target");
  playerOf(state, id).troops[0] = troop;
  playerOf(state, id).aura = 1;
  const event = addCard(playerOf(state, id), "hand", makeEvent("momento-game-event", "momento_game_spend_aura_extra_attack"));
  state = playEvent(state, id, event.instanceId);
  state = activateEventAbility(state, id, { troopInstanceId: troop.instanceId });
  assert.equal(playerOf(state, id).aura, 0);
  assert.equal(playerOf(state, id).auraTapped, 1);
  assert.equal(playerOf(state, id).troops[0].additionalAttacksThisTurn, 1);
});

test("Pit Niente Criminal Cup impedisce di attaccare gli scudi", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const event = addCard(playerOf(state, id), "hand", makeEvent("pit-cup-event", "pit_niente_criminal_cup_no_shield_attacks"));
  state = playEvent(state, id, event.instanceId);
  playerOf(state, id).troops[0] = makeTroop("pit-cup-attacker");
  state = beginBattlePhase(state, id);
  assert.throws(
    () => declareAttack(state, id, 0, { type: "player", playerId: opponentId }),
    error => error?.code === "SHIELD_ATTACKS_LOCKED"
  );
});

test("Goffis Dynasty potenzia Furiosa, Giorgia, Ivan e Criminal e rimescola una carta dal cimitero avversario", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const player = playerOf(state, id);
  const opponent = playerOf(state, opponentId);
  const target = addCard(opponent, "graveyard", { id: "goffis-target", game_type: "spell" });
  const families = ["Furiosa", "Giorgia", "Ivan", "Criminal"];
  const fieldCards = families.map(family => makeTroop("goffis-family-" + family, {
    omega: 2, character_family: family
  }));
  player.troops[0] = fieldCards[0];
  player.troops[1] = fieldCards[1];
  player.troops[2] = fieldCards[2];
  opponent.troops[0] = fieldCards[3];
  const event = addCard(player, "hand", makeEvent("goffis-event", "goffis_dynasty_family_bonus_recycle_opponent_grave"));
  state = playEvent(state, id, event.instanceId);

  for (const card of fieldCards) {
    const ownerId = playerOf(state, id).troops.some(item => item?.instanceId === card.instanceId) ? id : opponentId;
    assert.equal(getEffectiveOmegaValue(state, ownerId, card), 3, card.character_family + " should receive +1 Omega");
  }
  const marta = makeTroop("goffis-family-marta", { omega: 2, character_family: "Marta" });
  playerOf(state, id).troops[0] = marta;
  assert.equal(getEffectiveOmegaValue(state, id, marta), 2, "Marta is not part of the four-family bonus");

  state = withRandom(0, () => activateEventAbility(state, id, { opponentGraveyardInstanceId: target.instanceId }));
  assert.ok(playerOf(state, opponentId).deck.some(card => card.instanceId === target.instanceId));
  assert.ok(!playerOf(state, opponentId).graveyard.some(card => card.instanceId === target.instanceId));
});

test("My Secret Parte 2 annulla gli attacchi dell'avversario", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const controllerId = state.activePlayerId;
  const attackerId = state.players.find(p => p.id !== controllerId).id;
  const event = addCard(playerOf(state, controllerId), "hand", makeEvent("my-secret-part2-event", "my_secret_part_2_reveal_negate_attack"));
  state = playEvent(state, controllerId, event.instanceId);
  state = skipBattlePhase(state, controllerId);
  state = endTurn(state, controllerId);
  playerOf(state, attackerId).troops[0] = makeTroop("my-secret-part2-attacker");
  const controllerShields = playerOf(state, controllerId).shields;
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: controllerId });
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, controllerId).shields, controllerShields);
});

test("Giavengers applica e rimuove il bonus famiglia Mary quando l'Evento viene sostituito", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const mary = makeTroop("giavengers-mary", { omega: 2, character_family: "Mary" });
  playerOf(state, id).troops[0] = mary;
  const event = addCard(playerOf(state, id), "hand", makeEvent("giavengers-event", "giavengers_family_omega_graveyard_cycle"));
  state = playEvent(state, id, event.instanceId);
  assert.equal(playerOf(state, id).troops[0].omega, 3);
  const replacement = addCard(playerOf(state, id), "hand", makeEvent("giavengers-replacement", "pit_niente_criminal_cup_no_shield_attacks"));
  state = playEvent(state, id, replacement.instanceId);
  assert.equal(playerOf(state, id).troops[0].omega, 2);
});

test("Giavengers recupera una carta dal cimitero e ne scarta una dalla mano una volta per turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const recovered = addCard(playerOf(state, id), "graveyard", { id: "giavengers-recovered", game_type: "spell" });
  const discard = addCard(playerOf(state, id), "hand", { id: "giavengers-discard", game_type: "spell" });
  const event = addCard(playerOf(state, id), "hand", makeEvent("giavengers-action-event", "giavengers_family_omega_graveyard_cycle"));
  state = playEvent(state, id, event.instanceId);
  state = activateEventTurnEffect(state, id, recovered.instanceId, discard.instanceId);
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === recovered.instanceId));
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === discard.instanceId));
  assert.throws(
    () => activateEventTurnEffect(state, id, recovered.instanceId, recovered.instanceId),
    error => error?.code === "EVENT_TURN_ACTION_NOT_AVAILABLE"
  );
});


test("El Pharaon recupera 1 Aura riciclando una carta e limita l'abilità a una volta per turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const target = addCard(player, "graveyard", { id: "pharaon-recycle", game_type: "spell" });
  player.commander.card.commander_activated_effect_id = "el_pharaon_recycle_grave_gain_aura";
  const auraBefore = player.aura;
  state = activateCommanderAbility(state, id, { graveyardInstanceId: target.instanceId });
  assert.equal(playerOf(state, id).aura, auraBefore + 1);
  assert.ok(playerOf(state, id).deck.some(card => card.instanceId === target.instanceId));
  assert.throws(
    () => activateCommanderAbility(state, id, { graveyardInstanceId: target.instanceId }),
    error => error?.code === "COMMANDER_ABILITY_ALREADY_USED"
  );
});

test("Bera e Kuma mette fino a due carte in fondo e pesca lo stesso numero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const first = addCard(player, "hand", { id: "bera-kuma-hand-1", game_type: "spell" });
  const second = addCard(player, "hand", { id: "bera-kuma-hand-2", game_type: "spell" });
  const before = player.hand.length;
  player.commander.card.commander_activated_effect_id = "bera_e_kuma_bottom_up_to_two_draw_same";
  state = activateCommanderAbility(state, id, { handInstanceIds: [first.instanceId, second.instanceId] });
  assert.equal(playerOf(state, id).hand.length, before);
  assert.ok(playerOf(state, id).deck.includes(playerOf(state, id).deck.find(card => card.instanceId === first.instanceId)));
  assert.ok(playerOf(state, id).deck.some(card => card.instanceId === first.instanceId));
  assert.ok(playerOf(state, id).deck.some(card => card.instanceId === second.instanceId));
});

test("Criminal Dux scarta una carta e assegna +1 Omega temporaneo ai personaggi idonei", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const discard = addCard(player, "hand", { id: "dux-ability-discard", game_type: "spell" });
  const dignitosa = makeTroop("dux-dignitosa", { rarity_key: "dignitosa", omega: 2 });
  const nonDignitosa = makeTroop("dux-non-dignitosa", { rarity_key: "non-dignitosa", omega: 3 });
  const cmp = makeTroop("dux-cmp", { rarity_key: "cmp", omega: 4 });
  player.troops[0] = dignitosa;
  player.troops[1] = nonDignitosa;
  player.troops[2] = cmp;
  player.commander.card.commander_activated_effect_id = "criminal_dux_discard_team_buff";
  state = activateCommanderAbility(state, id, { discardInstanceId: discard.instanceId });
  assert.equal(playerOf(state, id).troops[0].omega, 3);
  assert.equal(playerOf(state, id).troops[1].omega, 4);
  assert.equal(playerOf(state, id).troops[2].omega, 4);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === discard.instanceId));
});

test("Stefano Montezuma paga 1 Aura, pesca e mette una carta in fondo al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 1;
  const bottom = addCard(player, "hand", { id: "montezuma-bottom", game_type: "spell" });
  player.commander.card.commander_activated_effect_id = "stefano_montezuma_pay_aura_draw_bottom";
  state = activateCommanderAbility(state, id, { bottomHandInstanceId: bottom.instanceId });
  assert.equal(playerOf(state, id).aura, 0);
  assert.equal(playerOf(state, id).auraTapped, 1);
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Vullo Trumpo paga 1 Aura e manda la prima carta avversaria al cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  playerOf(state, id).aura = 1;
  const top = playerOf(state, opponentId).deck[0];
  playerOf(state, id).commander.card.commander_activated_effect_id = "vullo_trumpo_pay_aura_mill_opponent";
  state = activateCommanderAbility(state, id, {});
  assert.equal(playerOf(state, id).aura, 0);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === top.instanceId));
});

test("Lady Furiosa chiede all'avversario quale carta scartare dalla propria mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const discard = addCard(playerOf(state, id), "hand", { id: "lady-commander-discard", game_type: "spell" });
  const opponentDiscard = playerOf(state, opponentId).hand[1];
  const deckBefore = playerOf(state, opponentId).deck.map(card => card.instanceId);
  playerOf(state, id).commander.card.commander_activated_effect_id = "lady_furiosa_commander_discard_pressure";

  state = activateCommanderAbility(state, id, { discardInstanceId: discard.instanceId });
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === discard.instanceId));
  assert.equal(state.pendingRuleResolution?.type, "lady_furiosa_discard_choice");
  assert.equal(state.pendingRuleResolution?.playerId, opponentId);
  assert.ok(playerOf(state, opponentId).hand.some(card => card.instanceId === opponentDiscard.instanceId));
  assert.deepEqual(playerOf(state, opponentId).deck.map(card => card.instanceId), deckBefore);

  state = resolveLadyFuriosaDiscardChoice(state, opponentId, { type: "discard", instanceId: opponentDiscard.instanceId });
  assert.equal(state.pendingRuleResolution, null);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === opponentDiscard.instanceId));
  assert.deepEqual(playerOf(state, opponentId).deck.map(card => card.instanceId), deckBefore);
});

test("Lady Furiosa permette all'avversario di mandare al cimitero le prime due carte del mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const discard = addCard(playerOf(state, id), "hand", { id: "lady-commander-discard-mill", game_type: "spell" });
  const topTwo = playerOf(state, opponentId).deck.slice(0, 2).map(card => card.instanceId);
  const opponentHand = playerOf(state, opponentId).hand.map(card => card.instanceId);
  playerOf(state, id).commander.card.commander_activated_effect_id = "lady_furiosa_commander_discard_pressure";

  state = activateCommanderAbility(state, id, { discardInstanceId: discard.instanceId });
  assert.equal(state.pendingRuleResolution?.playerId, opponentId);
  state = resolveLadyFuriosaDiscardChoice(state, opponentId, { type: "mill" });
  assert.equal(state.pendingRuleResolution, null);
  assert.ok(topTwo.every(instanceId => playerOf(state, opponentId).graveyard.some(card => card.instanceId === instanceId)));
  assert.deepEqual(playerOf(state, opponentId).hand.map(card => card.instanceId), opponentHand);
});

test("Lady Furiosa manda automaticamente due carte al cimitero se l'avversario non ha carte in mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const discard = addCard(playerOf(state, id), "hand", { id: "lady-commander-no-hand", game_type: "spell" });
  playerOf(state, opponentId).hand = [];
  const topTwo = playerOf(state, opponentId).deck.slice(0, 2).map(card => card.instanceId);
  playerOf(state, id).commander.card.commander_activated_effect_id = "lady_furiosa_commander_discard_pressure";

  state = activateCommanderAbility(state, id, { discardInstanceId: discard.instanceId });
  assert.equal(state.pendingRuleResolution, null);
  assert.ok(topTwo.every(instanceId => playerOf(state, opponentId).graveyard.some(card => card.instanceId === instanceId)));
});

test("Iaio e Bisio mette le carte selezionate in fondo e potenzia tutti i personaggi", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const selected = addCard(player, "hand", { id: "iaio-bisio-selected", game_type: "spell" });
  const first = makeTroop("iaio-bisio-field-1", { omega: 2 });
  const second = makeTroop("iaio-bisio-field-2", { omega: 4 });
  player.troops[0] = first;
  player.troops[1] = second;
  player.commander.card.commander_activated_effect_id = "iaio_e_bisio_hand_bottom_team_omega";
  state = activateCommanderAbility(state, id, { handInstanceIds: [selected.instanceId] });
  assert.equal(playerOf(state, id).troops[0].omega, 3);
  assert.equal(playerOf(state, id).troops[1].omega, 5);
  assert.ok(playerOf(state, id).deck.some(card => card.instanceId === selected.instanceId));
});

test("Giorgia D'Arco sostituisce automaticamente la pescata con la scelta tra le prime due carte", () => {
  let state = createFixture();
  const id = state.startingPlayerId;
  const player = playerOf(state, id);
  player.commander.card.commander_activated_effect_id = "giorgia_darco_replace_draw_two";
  const first = player.deck[0];
  const second = player.deck[1];
  const buried = player.deck[5];
  const firstId = first.instanceId;
  const secondId = second.instanceId;
  const buriedId = buried.instanceId;

  state = keepAllMulligans(state);
  const pending = state.pendingRuleResolution;
  assert.equal(pending?.type, "giorgia_darco_draw_choice");
  assert.deepEqual(pending.revealedInstanceIds, [firstId, secondId]);
  assert.equal(playerOf(state, id).deck[0].instanceId, firstId,
    "le carte restano in cima al mazzo finché il giocatore non sceglie");
  assert.throws(
    () => resolveGiorgiaDarcoDrawChoice(state, id, buriedId),
    error => error?.code === "GIOGIA_DARCO_DRAW_CHOICE_REQUIRED"
  );

  state = resolveGiorgiaDarcoDrawChoice(state, id, secondId);
  const resolved = playerOf(state, id);
  assert.ok(resolved.hand.some(card => card.instanceId === secondId));
  assert.equal(resolved.deck.at(-1).instanceId, firstId);
  assert.equal(state.pendingRuleResolution, null);
  assert.throws(
    () => activateCommanderAbility(state, id, {}),
    error => error?.code === "COMMANDER_ABILITY_AUTOMATIC"
  );
});

test("Ivan Kira programma la distruzione alla fine del suo prossimo turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const target = makeTroop("ivan-kira-delayed-target");
  playerOf(state, opponentId).troops[0] = target;
  playerOf(state, id).aura = 2;
  playerOf(state, id).commander.card.commander_activated_effect_id = "ivan_kira_pay_two_delayed_destroy";
  state = activateCommanderAbility(state, id, { targetTroopInstanceId: target.instanceId });
  assert.equal(playerOf(state, id).aura, 0);
  assert.equal(state.delayedDestruction.length, 1);
  assert.equal(state.delayedDestruction[0].dueTurnNumber, state.turnNumber + 2);
  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  state = skipBattlePhase(state, state.activePlayerId);
  state = endTurn(state, state.activePlayerId);
  assert.ok(playerOf(state, opponentId).troops.some(card => card?.instanceId === target.instanceId));
  state = skipBattlePhase(state, state.activePlayerId);
  state = endTurn(state, state.activePlayerId);
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === target.instanceId));
});

test("Re Stregone permette di rivelare la carta appena pescata e pesca un'altra carta se non è una Truppa", () => {
  let state = createFixture();
  const id = state.startingPlayerId;
  const player = playerOf(state, id);
  player.commander.card.commander_activated_effect_id = "re_stregone_optional_reveal_non_troop_draw";
  const event = makeEvent("re-stregone-revealed-event", "pit_niente_criminal_cup_no_shield_attacks");
  player.deck[0] = event;
  const extraDrawnId = player.deck[1].instanceId;
  const handBefore = player.hand.length;

  state = keepAllMulligans(state);
  assert.equal(state.pendingRuleResolution?.type, "re_stregone_optional_reveal");
  assert.equal(state.pendingRuleResolution.drawnInstanceId, event.instanceId);
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === event.instanceId),
    "la carta appena pescata resta in mano durante la scelta");
  assert.throws(
    () => activateCommanderAbility(state, id, {}),
    error => error?.code === "RULE_PENDING"
  );

  state = resolveReStregoneRevealChoice(state, id, true);
  const resolved = playerOf(state, id);
  assert.ok(resolved.hand.some(card => card.instanceId === event.instanceId));
  assert.ok(resolved.hand.some(card => card.instanceId === extraDrawnId),
    "la carta extra viene pescata perché la rivelata non è una Truppa");
  assert.equal(resolved.hand.length, handBefore + 2);
  assert.equal(state.pendingRuleResolution, null);
  assert.throws(
    () => activateCommanderAbility(state, id, {}),
    error => error?.code === "COMMANDER_ABILITY_AUTOMATIC"
  );
});

test("Giorgia D'Arco sul campo distrugge l'Evento e guadagna +1 Omega", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const event = addCard(player, "hand", makeEvent("giorgia-darco-active-event", "pit_niente_criminal_cup_no_shield_attacks"));
  state = playEvent(state, id, event.instanceId);
  const commander = playerOf(state, id).commander;
  commander.zone = "field";
  commander.card.commander_field_activated_effect_id = "giorgia_darco_destroy_event_gain_omega";
  commander.card.omega = 4;
  state = activateCommanderFieldAbility(state, id, {});
  assert.equal(state.eventZone, null);
  assert.equal(playerOf(state, id).commander.card.omega, 5);
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === event.instanceId));
});

test("Lady Furiosa Commander sul campo recupera una Spell e manda la cima del mazzo al cimitero", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const spell = addCard(player, "graveyard", { id: "lady-field-spell", game_type: "spell" });
  const milled = player.deck[0];
  player.commander.zone = "field";
  player.commander.card.commander_field_activated_effect_id = "lady_furiosa_commander_recover_spell_mill";
  state = activateCommanderFieldAbility(state, id, { graveyardSpellInstanceId: spell.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === spell.instanceId));
  assert.ok(playerOf(state, id).graveyard.some(card => card.instanceId === milled.instanceId));
  assert.throws(
    () => activateCommanderFieldAbility(state, id, { graveyardSpellInstanceId: spell.instanceId }),
    error => error?.code === "COMMANDER_FIELD_ABILITY_ALREADY_USED"
  );
});

test("El Pharaon Ramon assegna +1 Omega agli altri personaggi quando entra in campo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const troop = makeTroop("pharaon-team-troop", { omega: 2 });
  player.troops[0] = troop;
  player.aura = 10;
  player.commander.card.commander_enter_effect_id = "el_pharaon_team_omega_on_enter";
  state = commanderEntersField(state, id, {});
  assert.equal(playerOf(state, id).commander.zone, "field");
  assert.equal(playerOf(state, id).commander.slotIndex, 1);
  assert.equal(playerOf(state, id).troops[0].omega, 3);
  assert.equal(playerOf(state, id).aura, 4);
});


test("Lara Croft Furiosa recupera una Spell dal cimitero e mette una carta in fondo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const target = addCard(playerOf(state, id), "graveyard", { id: "lara-croft-spell", game_type: "spell" });
  const bottom = addCard(playerOf(state, id), "hand", { id: "lara-croft-bottom", game_type: "spell" });
  const troop = addCard(playerOf(state, id), "hand", makeTroop("lara-croft", { effect_id: "lara_croft_furiosa_recover_spell_event" }));
  state = playTroop(state, id, troop.instanceId, null, {
    graveyardCardInstanceId: target.instanceId,
    bottomHandInstanceId: bottom.instanceId
  });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Ferdi Cinema Lovers registra la rivelazione della mano avversaria", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const opponentHandCount = playerOf(state, opponentId).hand.length;
  const troop = addCard(playerOf(state, id), "hand", makeTroop("ferdi-cinema", { effect_id: "ferdi_cinema_lovers_reveal_opponent_hand" }));
  state = playTroop(state, id, troop.instanceId);
  const reveal = state.log.find(entry => entry.message.includes("rivela la propria mano grazie a Ferdi Cinema Lovers"));
  assert.ok(reveal);
  assert.equal(reveal.cards.length, opponentHandCount);
});

test("Enry Goat mette una carta dal cimitero in fondo e guadagna +3 Omega temporaneo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const recycled = addCard(player, "graveyard", { id: "enry-goat-recycled", game_type: "spell" });
  const troop = makeTroop("enry-goat", { omega: 2, effect_id: "enry_goat_graveyard_bottom_omega_three" });
  player.troops[0] = troop;
  state = activateTroopAbility(state, id, troop.instanceId, { graveyardInstanceId: recycled.instanceId });
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, recycled.instanceId);
  assert.equal(playerOf(state, id).troops[0].omega, 5);
  assert.equal(playerOf(state, id).troops[0].turnOmegaBase, 2);
});

test("The Iacker non consuma l'attivazione con scelte incomplete o duplicate", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const troop = makeTroop("the-iacker-invalid-selection", { effect_id: "the_iacker_opponent_top_three_once_turn" });
  playerOf(state, id).troops[0] = troop;
  const original = playerOf(state, opponentId).deck.slice(0, 3).map(card => card.instanceId);

  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: [original[0], original[1]] }),
    error => error?.code === "IACKER_ORDER_INVALID"
  );
  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: [original[0], original[0], original[2]] }),
    error => error?.code === "IACKER_ORDER_INVALID"
  );
  const sparse = [];
  sparse[1] = original[1];
  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: sparse }),
    error => error?.code === "IACKER_ORDER_INVALID"
  );
  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: [original[0], original[1], "not-on-top"] }),
    error => error?.code === "IACKER_ORDER_INVALID"
  );
  assert.deepEqual(playerOf(state, opponentId).deck.slice(0, 3).map(card => card.instanceId), original,
    "input incompleti o duplicati non devono modificare il mazzo avversario");
  assert.equal(playerOf(state, id).troops[0].effectUseByTurn, undefined,
    "un tentativo non valido non deve consumare l'uso per turno");

  const reordered = [original[2], original[0], original[1]];
  state = activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: reordered });
  assert.deepEqual(playerOf(state, opponentId).deck.slice(0, 3).map(card => card.instanceId), reordered,
    "dopo una selezione valida l'abilità deve essere ancora disponibile e applicarsi");
});

test("The Iacker riordina correttamente anche quando all'avversario restano soltanto due carte", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const troop = makeTroop("the-iacker-short-deck", { effect_id: "the_iacker_opponent_top_three_once_turn" });
  const opponent = playerOf(state, opponentId);
  opponent.deck = opponent.deck.slice(0, 2);
  playerOf(state, id).troops[0] = troop;
  const original = opponent.deck.map(card => card.instanceId);
  const reordered = [...original].reverse();

  state = activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: reordered });
  assert.deepEqual(playerOf(state, opponentId).deck.map(card => card.instanceId), reordered);
  assert.equal(playerOf(state, id).troops[0].effectUseByTurn.the_iacker_opponent_top_three_once_turn, state.turnNumber);
});

test("The Iacker non consuma l'abilità se il mazzo avversario è vuoto", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const troop = makeTroop("the-iacker-empty-deck", { effect_id: "the_iacker_opponent_top_three_once_turn" });
  playerOf(state, id).troops[0] = troop;
  playerOf(state, opponentId).deck = [];

  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: [] }),
    error => error?.code === "IACKER_OPPONENT_DECK_EMPTY"
  );
  assert.equal(playerOf(state, id).troops[0].effectUseByTurn, undefined);
});

test("The Iacker si può evocare rivelando un'altra Truppa della famiglia Iaio dalla mano", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 6;
  const iaioWoods = addCard(player, "hand", makeTroop("iaio-the-woods-for-iacker", {
    name: "Iaio The Woods",
    rarity_key: "non-dignitosa",
    character_family: "Iaio"
  }));
  const iacker = addCard(player, "hand", makeTroop("the-iacker-summon-test", {
    name: "The Iacker",
    rarity_key: "dignitosa",
    character_family: "Iaio",
    aura_cost: 4,
    omega: 3,
    effect_id: "the_iacker_opponent_top_three_once_turn"
  }));

  state = playTroop(state, id, iacker.instanceId);

  assert.ok(playerOf(state, id).troops.some(card => card?.instanceId === iacker.instanceId),
    "The Iacker deve entrare sul terreno");
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === iaioWoods.instanceId),
    "Iaio The Woods viene rivelata, non scartata né consumata");
  assert.equal(playerOf(state, id).aura, 2);
  assert.ok(state.log.some(entry => entry.type === "card_revealed" && entry.card?.instanceId === iaioWoods.instanceId));
});

test("The Iacker non si evoca se non ha una Truppa valida della famiglia Iaio da rivelare automaticamente", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 6;
  const wrongFamily = addCard(player, "hand", makeTroop("not-iaio-reveal", {
    name: "Josh Capoeira",
    rarity_key: "non-dignitosa",
    character_family: "Josh"
  }));
  const iacker = addCard(player, "hand", makeTroop("the-iacker-invalid-summon", {
    name: "The Iacker",
    rarity_key: "dignitosa",
    character_family: "Iaio",
    aura_cost: 4,
    omega: 3,
    effect_id: "the_iacker_opponent_top_three_once_turn"
  }));
  const handBefore = player.hand.map(card => card.instanceId);

  assert.throws(
    () => playTroop(state, id, iacker.instanceId),
    error => error?.code === "CHARACTER_REVEAL_REQUIRED"
  );
  assert.deepEqual(playerOf(state, id).hand.map(card => card.instanceId), handBefore);
  assert.equal(playerOf(state, id).aura, 6);
  assert.equal(playerOf(state, id).troops.filter(Boolean).length, 0);
});

test("The Iacker riordina le prime tre carte avversarie e non si riattiva nello stesso turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const troop = makeTroop("the-iacker", { effect_id: "the_iacker_opponent_top_three_once_turn" });
  playerOf(state, id).troops[0] = troop;
  const original = playerOf(state, opponentId).deck.slice(0, 3).map(card => card.instanceId);
  const reordered = [...original].reverse();
  state = activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: reordered });
  assert.deepEqual(playerOf(state, opponentId).deck.slice(0, 3).map(card => card.instanceId), reordered);
  assert.throws(
    () => activateTroopAbility(state, id, troop.instanceId, { orderedInstanceIds: original }),
    error => error?.code === "TROOP_ABILITY_ALREADY_USED"
  );
});

test("Bera Demon Slayer recupera una Spell dal mazzo e mette una carta della mano in fondo quando attacca", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(p => p.id !== id).id;
  const player = playerOf(state, id);
  const spell = { id: "bera-demon-deck-spell", instanceId: "bera-demon-deck-spell", game_type: "spell" };
  player.deck.unshift(spell);
  const bottom = addCard(player, "hand", { id: "bera-demon-bottom", game_type: "spell" });
  player.troops[0] = makeTroop("bera-demon-slayer", { effect_id: "bera_demon_slayer_attack_fetch_spell_bottom_hand" });
  state = beginBattlePhase(state, id);
  state = declareAttack(state, id, 0, { type: "player", playerId: opponentId }, {
    deckSpellInstanceId: spell.instanceId,
    bottomHandInstanceId: bottom.instanceId
  });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === spell.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Becoming Holmes si arma e cerca una Truppa della stessa famiglia dopo la prima distruzione successiva", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  owner.aura = 2;

  const sameFamily = addCard(owner, "deck", makeTroop("becoming-holmes-ferdi-deck", {
    name: "Ferdi Dignitosa", character_family: "Ferdi"
  }));
  const otherFamily = addCard(owner, "deck", makeTroop("becoming-holmes-kuma-deck", {
    name: "Kuma", character_family: "Kuma"
  }));
  const spell = addCard(owner, "hand", {
    id: "becoming-holmes-spell",
    name: "Becoming Holmes",
    game_type: "spell",
    aura_cost: 2,
    effect_id: "becoming_holmes_search_same_character_on_troop_destroy"
  });

  state = playSpell(state, ownerId, spell.instanceId);
  assert.ok(playerOf(state, ownerId).graveyard.some(card => card.instanceId === spell.instanceId),
    "Becoming Holmes si risolve e va nel cimitero");
  assert.equal(state.pendingTroopDestroyedSpellEffects.length, 1);
  assert.ok(playerOf(state, ownerId).deck.some(card => card.instanceId === sameFamily.instanceId),
    "la ricerca non deve anticipare il momento della distruzione");

  const ownAttacker = makeTroop("becoming-holmes-own-attacker", {
    name: "Ferdi Non Dignitoso", omega: 1, character_family: "Ferdi"
  });
  const enemyDefender = makeTroop("becoming-holmes-enemy-defender", { omega: 6, character_family: "Ivan" });
  playerOf(state, ownerId).troops[0] = ownAttacker;
  playerOf(state, opponentId).troops[0] = enemyDefender;

  state = beginBattlePhase(state, ownerId);
  state = declareAttack(state, ownerId, 0, {
    type: "troop", playerId: opponentId, slotIndex: 0
  });
  state = passBattlePriority(state, opponentId);
  state = passBattlePriority(state, ownerId);

  assert.ok(playerOf(state, ownerId).graveyard.some(card => card.instanceId === ownAttacker.instanceId));
  assert.ok(playerOf(state, ownerId).hand.some(card => card.instanceId === sameFamily.instanceId),
    "la Truppa della stessa famiglia deve essere aggiunta alla mano dopo la distruzione");
  assert.ok(playerOf(state, ownerId).deck.some(card => card.instanceId === otherFamily.instanceId),
    "la ricerca non deve prendere una carta di una famiglia diversa");
  assert.equal(state.pendingTroopDestroyedSpellEffects.length, 0,
    "il trigger viene consumato alla prima distruzione utile");
});

test("Lesbian Love riconosce le famiglie Giorgia, Mary e Furiosa e le due carte singole #19 e #71", () => {
  for (const family of ["Giorgia", "Mary", "Furiosa"]) {
    assert.equal(isWomanTroop(makeTroop("woman-family-" + family, { character_family: family })), true,
      family + " deve essere riconosciuta come famiglia femminile");
  }

  assert.equal(isWomanTroop(makeTroop("gabray-punk-rocker", {
    name: "Gabray Punk Rocker", public_number: 19, character_family: "Vullo"
  })), true, "Gabray Punk Rocker (#19) è una delle due eccezioni singole");
  assert.equal(isWomanTroop(makeTroop("criminal-bombshell", {
    name: "Criminal Bombshell", public_number: 71, character_family: "Criminal"
  })), true, "Criminal Bombshell (#71) è una delle due eccezioni singole");

  for (const family of ["Josh", "Iaio", "Bisio", "Ferdi", "Bera", "Kuma", "Vullo", "Criminal", "Chef", "Ste", "Samu", "Pit", "Marchett", "Enry", "Ivan"]) {
    assert.equal(isWomanTroop(makeTroop("man-family-" + family, { character_family: family })), false,
      family + " non deve essere conteggiata come famiglia femminile");
  }
  assert.equal(isWomanTroop({
    name: "Carta non Truppa",
    game_type: "spell",
    public_number: 71,
    character_family: "Giorgia"
  }), false, "la classificazione vale soltanto per le Truppe");
});

test("Lesbian Love costa 5 Aura e distrugge tutte le Truppe avversarie se controlli esattamente 2 Truppe donna", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  owner.aura = 5;
  owner.troops[0] = makeTroop("lesbian-love-giorgia", { character_family: "Giorgia" });
  owner.troops[1] = makeTroop("lesbian-love-mary", { character_family: "Mary" });
  owner.troops[2] = makeTroop("lesbian-love-male-ivan", { character_family: "Ivan" });
  const enemyOne = makeTroop("lesbian-love-enemy-one", { character_family: "Marta" });
  const enemyTwo = makeTroop("lesbian-love-enemy-two", { character_family: "Marta" });
  const enemyThree = makeTroop("lesbian-love-enemy-three", { character_family: "Ivan" });
  opponent.troops = [enemyOne, enemyTwo, enemyThree];

  // Un Becoming Holmes già risolto dal difensore deve reagire anche alle
  // distruzioni causate da una Spell, non soltanto a quelle in combattimento.
  const recoveredMarta = addCard(opponent, "deck", makeTroop("lesbian-love-marta-search", {
    name: "Marta dal mazzo", character_family: "Marta"
  }));
  state.pendingTroopDestroyedSpellEffects.push({
    id: "lesbian-love-pending-becoming-holmes",
    controllerId: opponentId,
    sourceCard: { id: "becoming-holmes-source", name: "Becoming Holmes" }
  });
  const spell = addCard(owner, "hand", {
    id: "lesbian-love-spell",
    name: "Lesbian Love",
    game_type: "spell",
    aura_cost: 5,
    effect_id: "lesbian_love_destroy_enemy_troops_if_exactly_two"
  });

  state = playSpell(state, ownerId, spell.instanceId);

  assert.equal(playerOf(state, ownerId).aura, 0, "il costo Aura 5 viene pagato");
  assert.ok(playerOf(state, ownerId).graveyard.some(card => card.instanceId === spell.instanceId));
  assert.deepEqual(playerOf(state, ownerId).troops.map(card => card?.instanceId), [
    "lesbian-love-giorgia", "lesbian-love-mary", "lesbian-love-male-ivan"
  ], "le Truppe del controllore restano sul campo, compreso il maschio");
  assert.deepEqual(playerOf(state, opponentId).troops, [null, null, null],
    "tutte le Truppe avversarie devono essere distrutte, senza distinzione di genere");
  assert.ok([enemyOne, enemyTwo, enemyThree].every(card =>
    playerOf(state, opponentId).graveyard.some(item => item.instanceId === card.instanceId)));
  assert.ok(playerOf(state, opponentId).hand.some(card => card.instanceId === recoveredMarta.instanceId),
    "la distruzione di massa deve attivare il trigger Becoming Holmes del proprietario delle Truppe distrutte");
  assert.equal(state.pendingTroopDestroyedSpellEffects.length, 0);
});

test("Lesbian Love conta Gabray Punk Rocker #19 e Criminal Bombshell #71 come le due donne richieste", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  owner.aura = 5;
  owner.troops[0] = makeTroop("lesbian-love-gabray", {
    name: "Gabray Punk Rocker", public_number: 19, character_family: "Vullo"
  });
  owner.troops[1] = makeTroop("lesbian-love-bombshell", {
    name: "Criminal Bombshell", public_number: 71, character_family: "Criminal"
  });
  owner.troops[2] = makeTroop("lesbian-love-male-ferdi", { character_family: "Ferdi" });
  playerOf(state, opponentId).troops[0] = makeTroop("lesbian-love-singleton-test-target");

  const spell = addCard(owner, "hand", {
    id: "lesbian-love-singletons-spell",
    name: "Lesbian Love",
    game_type: "spell",
    aura_cost: 5,
    effect_id: "lesbian_love_destroy_enemy_troops_if_exactly_two"
  });
  state = playSpell(state, ownerId, spell.instanceId);
  assert.equal(playerOf(state, opponentId).troops[0], null,
    "le due carte singole devono soddisfare il requisito anche in presenza di una Truppa maschile");
});

test("Lesbian Love non si risolve se controlli una o tre Truppe donna e non consuma Aura", () => {
  const scenarios = [
    {
      name: "una donna e due uomini",
      troops: [
        makeTroop("lesbian-love-one-woman", { character_family: "Giorgia" }),
        makeTroop("lesbian-love-one-man", { character_family: "Ivan" }),
        makeTroop("lesbian-love-second-man", { character_family: "Josh" })
      ]
    },
    {
      name: "tre donne",
      troops: [
        makeTroop("lesbian-love-three-women-one", { character_family: "Giorgia" }),
        makeTroop("lesbian-love-three-women-two", { character_family: "Mary" }),
        makeTroop("lesbian-love-three-women-three", { character_family: "Furiosa" })
      ]
    }
  ];

  for (const scenario of scenarios) {
    let state = keepAllMulligans(createFixture());
    const ownerId = state.activePlayerId;
    const opponentId = state.players.find(player => player.id !== ownerId).id;
    const owner = playerOf(state, ownerId);
    const enemy = makeTroop("lesbian-love-invalid-enemy-" + scenario.name);
    owner.aura = 5;
    owner.troops = [...scenario.troops];
    playerOf(state, opponentId).troops[0] = enemy;
    const spell = addCard(owner, "hand", {
      id: "lesbian-love-invalid-spell-" + scenario.name,
      name: "Lesbian Love",
      game_type: "spell",
      aura_cost: 5,
      effect_id: "lesbian_love_destroy_enemy_troops_if_exactly_two"
    });
    const handBefore = owner.hand.map(card => card.instanceId);

    assert.throws(
      () => playSpell(state, ownerId, spell.instanceId),
      error => error?.code === "LESBIAN_LOVE_REQUIRES_EXACTLY_TWO_WOMEN",
      scenario.name + ": devono essere contate soltanto le donne e devono essere esattamente due"
    );
    assert.equal(playerOf(state, ownerId).aura, 5, scenario.name + ": Aura non consumata");
    assert.deepEqual(playerOf(state, ownerId).hand.map(card => card.instanceId), handBefore,
      scenario.name + ": la Spell resta in mano");
    assert.equal(playerOf(state, opponentId).troops[0].instanceId, enemy.instanceId,
      scenario.name + ": il bersaglio non viene distrutto");
  }
});

test("Vullo Re dei Giochi evoca Vullo Blatta soltanto all'inizio del proprio turno", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const blatta = addCard(playerOf(state, ownerId), "hand", makeTroop("vullo-blatta-start-turn", { name: "Vullo Blatta" }));
  playerOf(state, ownerId).troops[0] = makeTroop("vullo-re-start-turn", { effect_id: "vullo_re_dei_giochi_summon_vullo_blatta" });

  state = skipBattlePhase(state, ownerId);
  state = endTurn(state, ownerId);
  assert.ok(!playerOf(state, ownerId).troops.some(card => card?.instanceId === blatta.instanceId),
    "l'effetto non deve attivarsi all'inizio del turno avversario");
  assert.ok(playerOf(state, ownerId).hand.some(card => card.instanceId === blatta.instanceId));

  state = skipBattlePhase(state, opponentId);
  state = endTurn(state, opponentId);
  assert.ok(playerOf(state, ownerId).troops.some(card => card?.instanceId === blatta.instanceId));
  assert.ok(!playerOf(state, ownerId).hand.some(card => card.instanceId === blatta.instanceId));
});

test("Vullo Re riconosce il marcatore Vullo Blatta in mano e ne applica il bonus Omega", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const re = makeTroop("vullo-re-marker-hand", {
    omega: 4,
    effect_id: "vullo_re_dei_giochi_summon_vullo_blatta"
  });
  const marker = addCard(playerOf(state, ownerId), "hand", makeTroop("vullo-marker-hand", {
    name: "Segnalino speciale",
    effect_id: "vullo_blatta_marker",
    omega: 1
  }));
  playerOf(state, ownerId).troops[0] = re;

  state = skipBattlePhase(state, ownerId);
  state = endTurn(state, ownerId);
  state = skipBattlePhase(state, opponentId);
  state = endTurn(state, opponentId);

  const owner = playerOf(state, ownerId);
  assert.ok(owner.troops.some(card => card?.instanceId === marker.instanceId),
    "il marcatore deve essere riconosciuto anche senza nome o numero pubblico");
  assert.equal(getEffectiveOmegaValue(state, ownerId, owner.troops[0]), 5);
});

test("Vullo Re non evoca una seconda Blatta se il marcatore è già sul campo", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const marker = makeTroop("vullo-marker-field", {
    name: "Segnalino speciale",
    effect_id: "vullo_blatta_marker"
  });
  const duplicate = addCard(playerOf(state, ownerId), "hand", makeTroop("vullo-named-duplicate", {
    name: "Vullo Blatta"
  }));
  playerOf(state, ownerId).troops[0] = makeTroop("vullo-re-no-duplicate", {
    effect_id: "vullo_re_dei_giochi_summon_vullo_blatta"
  });
  playerOf(state, ownerId).troops[1] = marker;

  state = skipBattlePhase(state, ownerId);
  state = endTurn(state, ownerId);
  state = skipBattlePhase(state, opponentId);
  state = endTurn(state, opponentId);

  const owner = playerOf(state, ownerId);
  assert.equal(owner.troops.filter(card => card && (
    card.effect_id === "vullo_blatta_marker"
    || Number(card.public_number) === 90
    || String(card.name || "").trim().toLowerCase() === "vullo blatta"
  )).length, 1,
  "un marcatore già sul campo deve impedire una seconda evocazione");
  assert.ok(owner.hand.some(card => card.instanceId === duplicate.instanceId));
});


test("Il timer risolve Scarta la prigione scartando la prima carta della mano", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  const event = addCard(playerOf(state, firstPlayerId), "hand", makeEvent("expire-prison-event", "scarta_la_prigione_discard_or_destroy"));
  state = playEvent(state, firstPlayerId, event.instanceId);
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const timedOutPlayerId = state.activePlayerId;
  assert.equal(state.pendingRuleResolution.type, "scarta_la_prigione_choice");
  const player = playerOf(state, timedOutPlayerId);
  const discarded = player.hand[0];
  const next = expireTurn(state, timedOutPlayerId);
  assert.equal(next.pendingRuleResolution?.type, "scarta_la_prigione_choice");
  assert.equal(next.pendingRuleResolution.playerId, next.activePlayerId);
  assert.notEqual(next.pendingRuleResolution.playerId, timedOutPlayerId);
  assert.ok(playerOf(next, timedOutPlayerId).graveyard.some(card => card.instanceId === discarded.instanceId));
  assert.notEqual(next.activePlayerId, timedOutPlayerId);
});

test("Il timer risolve Scarta la prigione distruggendo una Truppa se la mano è vuota", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.activePlayerId;
  const event = addCard(playerOf(state, firstPlayerId), "hand", makeEvent("expire-prison-empty-event", "scarta_la_prigione_discard_or_destroy"));
  state = playEvent(state, firstPlayerId, event.instanceId);
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const timedOutPlayerId = state.activePlayerId;
  const player = playerOf(state, timedOutPlayerId);
  const troop = makeTroop("expire-prison-destroyed");
  player.troops[0] = troop;
  player.hand = [];
  const next = expireTurn(state, timedOutPlayerId);
  assert.equal(next.pendingRuleResolution?.type, "scarta_la_prigione_choice");
  assert.equal(next.pendingRuleResolution.playerId, next.activePlayerId);
  assert.notEqual(next.pendingRuleResolution.playerId, timedOutPlayerId);
  assert.ok(playerOf(next, timedOutPlayerId).graveyard.some(card => card.instanceId === troop.instanceId));
  assert.equal(playerOf(next, timedOutPlayerId).troops[0], null);
  assert.notEqual(next.activePlayerId, timedOutPlayerId);
});

test("Il timer risolve la scelta pendente di Bera e Kuma e poi chiude il turno", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponentCard = addCard(playerOf(state, opponentId), "graveyard", makeTroop("expire-bera-opponent-grave"));
  owner.commander.card.commander_enter_effect_id = "bera_e_kuma_each_player_bottom_grave";
  owner.aura = 10;
  state = commanderEntersField(state, ownerId, {});
  assert.equal(state.pendingRuleResolution.type, "bera_e_kuma_graveyard_choice");
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  const next = expireTurn(state, ownerId);
  assert.equal(next.pendingRuleResolution, null);
  assert.equal(playerOf(next, opponentId).deck.at(-1).instanceId, opponentCard.instanceId);
  assert.equal(next.activePlayerId, opponentId);
});

test("Il timer risolve la scelta pendente di Vullo Trumpo scartando la prima carta", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  const firstHandCard = opponent.hand[0];
  owner.commander.card.commander_enter_effect_id = "vullo_trumpo_coin_discard_or_destroy";
  owner.aura = 10;
  state = withRandom(0, () => commanderEntersField(state, ownerId, {}));
  assert.equal(state.pendingRuleResolution.type, "vullo_trumpo_choice");
  assert.equal(state.pendingRuleResolution.playerId, opponentId);
  const next = expireTurn(state, ownerId);
  assert.equal(next.pendingRuleResolution, null);
  assert.ok(playerOf(next, opponentId).graveyard.some(card => card.instanceId === firstHandCard.instanceId));
  assert.equal(next.activePlayerId, opponentId);
});

test("Il timer risolve un pareggio Omega pendente prima di chiudere il turno", () => {
  let state = keepAllMulligans(createFixture());
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("expire-omega-attacker");
  const defender = makeTroop("expire-omega-defender");
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = defender;
  state.pendingRuleResolution = {
    type: "omega_tie",
    attackerId,
    attackerSlot: 0,
    defenderId,
    defenderSlot: 0
  };
  const next = expireTurn(state, attackerId);
  assert.equal(next.pendingRuleResolution, null);
  assert.ok(playerOf(next, attackerId).graveyard.some(card => card.instanceId === attacker.instanceId));
  assert.ok(playerOf(next, defenderId).graveyard.some(card => card.instanceId === defender.instanceId));
  assert.equal(next.activePlayerId, defenderId);
});


function createDeckValidationInput() {
  const cardsById = {};
  const deck = [];
  const ownedCards = {};
  for (let index = 1; index <= 12; index += 1) {
    const id = "validation-troop-" + index;
    cardsById[id] = { id, name: id, game_type: "troop", rarity_key: "non-dignitosa", aura_cost: 1, omega: 2 };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards[id] = 1;
  }
  for (let index = 1; index <= 5; index += 1) {
    const id = "validation-spell-" + index;
    cardsById[id] = { id, name: id, game_type: "spell", aura_cost: 1 };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards[id] = 1;
  }
  for (let index = 1; index <= 3; index += 1) {
    const id = "validation-event-" + index;
    cardsById[id] = { id, name: id, game_type: "event", aura_cost: 0 };
    deck.push({ card_id: id, quantity: 1 });
    ownedCards[id] = 1;
  }
  cardsById.commander = { id: "commander", name: "Commander", game_type: "commander", aura_cost: 1 };
  ownedCards.commander = 1;
  const players = ["p1", "p2"].map(id => ({
    id, name: id, deck: deck.map(item => ({ ...item })),
    ownedCards: { ...ownedCards }, commander: "commander"
  }));
  return { players, cardsById, random: () => 0 };
}

test("i bonus Omega di battaglia e di turno si sommano e scadono indipendentemente", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const attacker = makeTroop("stacked-duration-attacker", {
    omega: 2,
    effect_id: "josh_capoeira_d6_combat_omega"
  });
  playerOf(state, id).troops[0] = attacker;
  playerOf(state, id).shields = 3;
  playerOf(state, id).aura = Math.max(1, playerOf(state, id).aura);
  const spell = addCard(playerOf(state, id), "hand", {
    id: "stacked-duration-who-is-she",
    game_type: "spell",
    effect_id: "who_is_she_shields_attack_omega",
    aura_cost: 1
  });

  state = beginBattlePhase(state, id);
  state = withRandom(0.5, () => declareAttack(state, id, 0, {
    type: "player", playerId: opponentId
  }));
  assert.equal(playerOf(state, id).troops[0].omega, 6,
    "Josh Capoeira ottiene +4 Omega temporaneo fino alla fine della battaglia");

  state = passBattlePriority(state, opponentId);
  state = playBattleSpell(state, id, spell.instanceId, {});
  state = passBattlePriority(state, opponentId);
  state = passBattlePriority(state, id);

  assert.equal(playerOf(state, id).troops[0].omega, 5,
    "dopo la battaglia deve restare soltanto il bonus +3 di Who is she?");
  state = expireTurn(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 2,
    "alla fine del turno devono essere rimossi anche i bonus residui");
  assert.equal(playerOf(state, id).troops[0].turnOmegaBase, undefined);
  assert.equal(playerOf(state, id).troops[0].battleOmegaBase, undefined);
});

test("una quantità posseduta non numerica non abilita l'inserimento di una carta nel mazzo", () => {
  for (const useMap of [false, true]) {
    const input = createDeckValidationInput();
    const counts = { ...input.players[0].ownedCards, "validation-troop-1": Number.NaN };
    input.players[0].ownedCards = useMap ? new Map(Object.entries(counts)) : counts;
    assert.throws(
      () => createGameState(input),
      error => error?.code === "CARD_NOT_OWNED"
    );
  }
});

test("una quantità Commander non numerica non supera il controllo di proprietà", () => {
  for (const useMap of [false, true]) {
    const input = createDeckValidationInput();
    const counts = { ...input.players[0].ownedCards, commander: Number.NaN };
    input.players[0].ownedCards = useMap ? new Map(Object.entries(counts)) : counts;
    assert.throws(
      () => createGameState(input),
      error => error?.code === "COMMANDER_NOT_OWNED"
    );
  }
});

test("il motore rifiuta due giocatori con lo stesso ID", () => {
  const input = createDeckValidationInput();
  input.players[1].id = input.players[0].id;
  assert.throws(
    () => createGameState(input),
    error => error?.code === "DUPLICATE_PLAYER_ID"
  );
});


test("Criminal Moriarty conserva il bonus permanente agli scudi dopo la scadenza di un bonus temporaneo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== id).id;
  const moriarty = makeTroop("moriarty-stacked-bonus", {
    name: "Criminal Moriarty",
    omega: 5,
    effect_id: "criminal_moriarty_shield_omega",
    turnOmegaBase: 2,
    turnOmegaBonus: 3
  });
  playerOf(state, id).troops[0] = moriarty;

  state = applyDirectDamage(state, opponentId, 1, { playerId: id });
  assert.equal(playerOf(state, id).troops[0].omega, 6,
    "la distruzione dello scudo deve aggiungere +1 Omega al valore temporaneo corrente");

  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 3,
    "alla scadenza del bonus temporaneo deve restare il +1 permanente di Criminal Moriarty");
  assert.equal(playerOf(state, id).troops[0].turnOmegaBase, undefined);
});


test("My Secret Parte 2 rimuove i bonus fino a fine battaglia quando annulla l'attacco", () => {
  let state = keepAllMulligans(createFixture());
  const controllerId = state.activePlayerId;
  const attackerId = state.players.find(player => player.id !== controllerId).id;
  const event = addCard(playerOf(state, controllerId), "hand",
    makeEvent("my-secret-temp-buff-event", "my_secret_part_2_reveal_negate_attack"));
  state = playEvent(state, controllerId, event.instanceId);
  state = skipBattlePhase(state, controllerId);
  state = endTurn(state, controllerId);

  const attacker = makeTroop("my-secret-capoeira", {
    omega: 2,
    effect_id: "josh_capoeira_d6_combat_omega"
  });
  playerOf(state, attackerId).troops[0] = attacker;
  state = beginBattlePhase(state, attackerId);
  state = withRandom(0.5, () => declareAttack(state, attackerId, 0, {
    type: "player", playerId: controllerId
  }));

  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 2,
    "un attacco annullato non deve lasciare attivi i bonus fino a fine battaglia");
  assert.equal(playerOf(state, attackerId).troops[0].battleOmegaBase, undefined);
  assert.equal(playerOf(state, attackerId).troops[0].battleOmegaBonus, undefined);
});

test("Giavengers si somma ai valori Omega assegnati dai dadi all'ingresso e viene rimosso correttamente", () => {
  const scenarios = [
    { effect: "enry_god_mode_d6_enter_coin_attack", family: "Mary", roll: 4, random: 0.5 },
    { effect: "kuma_dungeon_master_d6_enter_omega", family: "Chef", roll: 4, random: 0.5 },
    { effect: "marchetts_mathemathician_d4_omega_draw_four", family: "Ste", roll: 4, random: 0.999999 },
    { effect: "stefano_k_d6_enter_destroy_shield_six", family: "Mary", roll: 6, random: 0.999999 }
  ];

  for (const [index, scenario] of scenarios.entries()) {
    let state = keepAllMulligans(createFixture());
    const playerId = state.activePlayerId;
    const player = playerOf(state, playerId);
    const event = addCard(player, "hand", makeEvent(
      "giavengers-dice-" + index,
      "giavengers_family_omega_graveyard_cycle"
    ));
    state = playEvent(state, playerId, event.instanceId);

    const troop = addCard(playerOf(state, playerId), "hand", makeTroop(
      "dice-troop-" + index,
      { omega: 1, effect_id: scenario.effect, character_family: scenario.family }
    ));
    state = withRandom(scenario.random, () => playTroop(state, playerId, troop.instanceId));

    const entered = playerOf(state, playerId).troops.find(card => card?.instanceId === troop.instanceId);
    assert.equal(entered.omega, scenario.roll + 1,
      scenario.effect + " deve conservare il +1 di Giavengers dopo aver assegnato Omega con il dado");

    state = destroyEvent(state, { playerId });
    const afterEvent = playerOf(state, playerId).troops.find(card => card?.instanceId === troop.instanceId);
    assert.equal(afterEvent.omega, scenario.roll,
      scenario.effect + " deve perdere soltanto il bonus Giavengers quando l'Evento termina");
  }
});

test("Mary Holmes vs scambia l'Omega senza perdere gli effetti temporanei alla fine del combattimento", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);

  const josh = makeTroop("mary-vs-josh-capoeira", {
    omega: 2,
    effect_id: "josh_capoeira_d6_combat_omega"
  });
  const target = makeTroop("mary-vs-target", { omega: 5 });
  attacker.troops[0] = josh;
  defender.troops[0] = target;
  const spell = addCard(defender, "hand", {
    id: "mary-holmes-vs-layered",
    cardId: "mary-holmes-vs-layered",
    instanceId: "mary-holmes-vs-layered",
    name: "Mary Holmes vs ???",
    game_type: "spell",
    effect_id: "mary_holmes_vs_swap_combat_omega",
    aura_cost: 0
  });

  state = beginBattlePhase(state, attackerId);
  state = withRandom(0.5, () => declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  }));
  assert.equal(playerOf(state, attackerId).troops[0].omega, 6,
    "Josh Capoeira deve ricevere il bonus Omega fino alla fine della battaglia");

  state = playBattleSpell(state, defenderId, spell.instanceId);
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  const attackerInGraveyard = playerOf(state, attackerId).graveyard.find(card => card.instanceId === josh.instanceId);
  assert.ok(attackerInGraveyard, "lo scambio lascia Josh con 5 Omega contro i 6 del difensore, quindi viene distrutto");
  assert.equal(attackerInGraveyard.omega, 1,
    "dopo la scadenza del bonus di battaglia resta il valore base ricalibrato dallo scambio");
  assert.equal(attackerInGraveyard.battleOmegaBase, undefined);
  assert.equal(attackerInGraveyard.battleOmegaBonus, undefined);
  assert.equal(playerOf(state, defenderId).troops[0].omega, 6,
    "il valore scambiato sul difensore deve restare dopo la battaglia");
});

test("Giorgia Gothic Doll non può chiudere una catena di Spell ancora aperta", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);

  const attackerTroop = makeTroop("gothic-open-chain-attacker", { omega: 2 });
  const gothic = makeTroop("gothic-open-chain-defender", {
    omega: 3,
    effect_id: "giorgia_gothic_doll_discard_negate_attack"
  });
  attacker.troops[0] = attackerTroop;
  defender.troops[0] = gothic;
  attacker.aura = 2;

  const spell = addCard(attacker, "hand", {
    id: "gothic-open-chain-who-is-she",
    name: "Who is she?",
    game_type: "spell",
    effect_id: "who_is_she_shields_attack_omega",
    aura_cost: 1
  });
  const discard = addCard(defender, "hand", {
    id: "gothic-open-chain-discard",
    game_type: "spell",
    aura_cost: 0
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop",
    playerId: defenderId,
    slotIndex: 0
  });
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, spell.instanceId);

  assert.equal(state.battle.stack.length, 1);
  assert.throws(
    () => resolveTroopDefenseAbility(state, defenderId, gothic.instanceId, {
      discardInstanceId: discard.instanceId
    }),
    error => error?.code === "DEFENSE_ABILITY_CHAIN_OPEN"
  );

  assert.equal(state.battle.stack.length, 1, "la catena deve restare intatta dopo il rifiuto");
  assert.equal(state.battle.stack[0].card.instanceId, spell.instanceId);
  assert.ok(playerOf(state, defenderId).hand.some(card => card.instanceId === discard.instanceId),
    "la carta scelta per lo scarto non deve essere consumata");
  assert.ok(playerOf(state, defenderId).troops.some(card => card?.instanceId === gothic.instanceId),
    "Giorgia Gothic Doll deve restare sul campo");

  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.ok(playerOf(state, attackerId).graveyard.some(card => card.instanceId === spell.instanceId),
    "la Spell deve risolversi e raggiungere il cimitero, non sparire");
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === gothic.instanceId),
    "dopo la risoluzione della Spell l'attacco deve essere normalmente risolto");
});

test("Giorgia Gothic Doll annulla Josh Capoeira mantenendo la riduzione permanente dopo il cleanup di battaglia", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);

  const josh = makeTroop("josh-capoeira-vs-gothic", {
    omega: 2,
    effect_id: "josh_capoeira_d6_combat_omega"
  });
  const gothic = makeTroop("giorgia-gothic-vs-josh", {
    omega: 3,
    effect_id: "giorgia_gothic_doll_discard_negate_attack"
  });
  attacker.troops[0] = josh;
  defender.troops[0] = gothic;
  const discard = addCard(defender, "hand", {
    id: "gothic-defense-discard",
    game_type: "spell"
  });

  state = beginBattlePhase(state, attackerId);
  state = withRandom(0.5, () => declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  }));
  assert.equal(playerOf(state, attackerId).troops[0].omega, 6);
  assert.equal(state.phase, "battle_response");

  state = resolveTroopDefenseAbility(state, defenderId, gothic.instanceId, {
    discardInstanceId: discard.instanceId
  });
  const survivingJosh = playerOf(state, attackerId).troops[0];
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(survivingJosh.omega, 1,
    "la riduzione di 1 Omega di Giorgia deve restare dopo la rimozione del bonus +4 di Josh Capoeira");
  assert.equal(survivingJosh.battleOmegaBase, undefined);
  assert.equal(survivingJosh.battleOmegaBonus, undefined);
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === discard.instanceId));
});


test("Re Stregone considera soltanto la carta appena pescata e non un Evento sepolto nel mazzo", () => {
  let state = createFixture();
  const id = state.startingPlayerId;
  const player = playerOf(state, id);
  player.commander.card.commander_activated_effect_id = "re_stregone_optional_reveal_non_troop_draw";
  const drawn = player.deck[0];
  drawn.game_type = "troop";
  drawn.effect_id = "";
  const buriedEvent = makeEvent("re-stregone-buried-event", "pit_niente_criminal_cup_no_shield_attacks");
  player.deck[5] = buriedEvent;

  state = keepAllMulligans(state);
  assert.equal(state.pendingRuleResolution?.type, "re_stregone_optional_reveal");
  assert.equal(state.pendingRuleResolution.drawnInstanceId, drawn.instanceId);
  const revealedState = resolveReStregoneRevealChoice(state, id, true);
  const resolved = playerOf(revealedState, id);
  assert.ok(resolved.hand.some(card => card.instanceId === drawn.instanceId),
    "la carta appena pescata è quella che viene rivelata");
  assert.ok(!resolved.hand.some(card => card.instanceId === buriedEvent.instanceId),
    "l'Evento più in profondità non deve essere scelto al posto della carta pescata");
  assert.ok(resolved.deck.some(card => card.instanceId === buriedEvent.instanceId),
    "l'Evento sepolto resta nel mazzo");
  assert.ok(revealedState.log.some(entry => entry.message.includes("rivela " + drawn.name + " grazie a Re Stregone")));
});

test("le scelte automatiche di Giorgia e Sburrazio vengono completate dal timer con una scelta predefinita", () => {
  let giorgiaState = createFixture();
  const giorgiaId = giorgiaState.startingPlayerId;
  const giorgia = playerOf(giorgiaState, giorgiaId);
  giorgia.commander.card.commander_activated_effect_id = "giorgia_darco_replace_draw_two";
  const giorgiaFirst = giorgia.deck[0];
  giorgiaState = keepAllMulligans(giorgiaState);
  assert.equal(giorgiaState.pendingRuleResolution?.type, "giorgia_darco_draw_choice");
  giorgiaState = expireTurn(giorgiaState, giorgiaId);
  assert.equal(giorgiaState.pendingRuleResolution, null);
  assert.ok(playerOf(giorgiaState, giorgiaId).hand.some(card => card.instanceId === giorgiaFirst.instanceId));

  let reState = createFixture();
  const reId = reState.startingPlayerId;
  const rePlayer = playerOf(reState, reId);
  rePlayer.commander.card.commander_activated_effect_id = "re_stregone_optional_reveal_non_troop_draw";
  const timeoutEvent = makeEvent("re-stregone-timeout-event", "pit_niente_criminal_cup_no_shield_attacks");
  rePlayer.deck[0] = timeoutEvent;
  const cardAfterDraw = rePlayer.deck[1];
  const handBefore = rePlayer.hand.length;
  reState = keepAllMulligans(reState);
  assert.equal(reState.pendingRuleResolution?.type, "re_stregone_optional_reveal");
  reState = expireTurn(reState, reId);
  assert.equal(reState.pendingRuleResolution, null);
  assert.ok(playerOf(reState, reId).hand.some(card => card.instanceId === timeoutEvent.instanceId));
  assert.ok(playerOf(reState, reId).deck.some(card => card.instanceId === cardAfterDraw.instanceId),
    "allo scadere del timer la scelta predefinita è non rivelare e non pescare una seconda carta");
  assert.equal(playerOf(reState, reId).hand.length, handBefore + 1);
});

test("una catena di Spell risolve in ordine inverso e combina i trigger di morte con la pescata della Spell", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  const attackingTroop = makeTroop("chain-spell-attacker", { omega: 2 });
  const ivan = makeTroop("chain-spell-ivan-nosferatu", {
    omega: 6,
    effect_id: "ivan_nosferatu_draw_on_destroy"
  });
  attacker.troops[0] = attackingTroop;
  defender.troops[0] = ivan;

  const blade = addCard(attacker, "hand", {
    id: "chain-spell-blade",
    game_type: "spell",
    effect_id: "i_am_the_blade_destroy_defender_draw",
    aura_cost: 1
  });
  const possession = addCard(defender, "hand", {
    id: "chain-spell-possession",
    game_type: "spell",
    effect_id: "possessione_mill_reduce_enemy_omega",
    aura_cost: 1
  });
  const defenderHandBefore = defender.hand.length;
  const defenderDeckBefore = defender.deck.length;
  const milled = defender.deck[0];

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  });

  // The defender passes so the attacker can start the chain.
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, blade.instanceId);
  state = playBattleSpell(state, defenderId, possession.instanceId, { millCount: 1 });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  const resolvedAttacker = playerOf(state, attackerId);
  const resolvedDefender = playerOf(state, defenderId);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(resolvedDefender.troops[0], null);
  assert.ok(resolvedDefender.graveyard.some(card => card.instanceId === ivan.instanceId));
  assert.ok(resolvedDefender.graveyard.some(card => card.instanceId === possession.instanceId));
  assert.ok(resolvedAttacker.graveyard.some(card => card.instanceId === blade.instanceId));
  assert.ok(resolvedDefender.graveyard.some(card => card.instanceId === milled.instanceId),
    "Possessione deve risolversi prima e mandare al cimitero la prima carta del mazzo");

  assert.equal(resolvedDefender.hand.length, defenderHandBefore + 1,
    "il difensore lancia una Spell e poi pesca una carta per Ivan Nosferatu e una per I Am The Blade");
  assert.equal(resolvedDefender.deck.length, defenderDeckBefore - 3,
    "una carta viene macinata da Possessione e due vengono pescate dai trigger concatenati");
});


test("Criminal Dux pesca anche quando un personaggio alleato vince in difesa", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);

  attacker.troops[0] = makeTroop("criminal-dux-defence-attacker", { omega: 2 });
  defender.troops[0] = makeTroop("criminal-dux-defence-winner", { omega: 5 });
  defender.commander.zone = "field";
  defender.commander.card.commander_passive_effect_id = "criminal_dux_winning_combat_draw";
  const handBefore = defender.hand.length;
  const deckBefore = defender.deck.length;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop",
    playerId: defenderId,
    slotIndex: 0
  });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  assert.equal(playerOf(state, attackerId).troops[0], null,
    "la Truppa attaccante deve essere distrutta dalla difesa con Omega superiore");
  assert.equal(playerOf(state, defenderId).troops[0].instanceId, "criminal-dux-defence-winner");
  assert.equal(playerOf(state, defenderId).hand.length, handBefore + 1,
    "Criminal Dux deve pescare anche quando il proprio personaggio vince in difesa");
  assert.equal(playerOf(state, defenderId).deck.length, deckBefore - 1);
});

test("Criminal Dux non pesca quando il personaggio alleato perde in difesa", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);

  attacker.troops[0] = makeTroop("criminal-dux-defence-loser-attacker", { omega: 5 });
  defender.troops[0] = makeTroop("criminal-dux-defence-loser", { omega: 2 });
  defender.commander.zone = "field";
  defender.commander.card.commander_passive_effect_id = "criminal_dux_winning_combat_draw";
  const handBefore = defender.hand.length;
  const deckBefore = defender.deck.length;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop",
    playerId: defenderId,
    slotIndex: 0
  });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  assert.equal(playerOf(state, defenderId).troops[0], null);
  assert.equal(playerOf(state, defenderId).hand.length, handBefore,
    "il trigger non deve attivarsi quando il personaggio del controllore viene sconfitto");
  assert.equal(playerOf(state, defenderId).deck.length, deckBefore);
});

test("Marchett Nazgull può attaccare direttamente gli scudi anche con Truppe avversarie sul campo", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const nazgull = makeTroop("marchett-nazgull-direct-test", {
    omega: 5,
    effect_id: "marchett_nazgull_direct_shields"
  });
  const blocker = makeTroop("marchett-nazgull-blocker", { omega: 2 });
  playerOf(state, attackerId).troops[0] = nazgull;
  playerOf(state, defenderId).troops[0] = blocker;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "player",
    playerId: defenderId
  });

  assert.equal(state.phase, "battle_response");
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  assert.equal(playerOf(state, defenderId).shields, 2,
    "Marchett Nazgull deve poter colpire uno scudo nonostante la presenza di un difensore");
  assert.equal(playerOf(state, defenderId).troops[0].instanceId, blocker.instanceId,
    "l'attacco diretto non deve distruggere o rimuovere la Truppa avversaria");
  assert.equal(playerOf(state, attackerId).troops[0].attacksThisTurn, 1);
});

test("una Truppa normale non può aggirare la protezione degli scudi e il tentativo non consuma l'attacco", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("ordinary-direct-attacker", { omega: 5 });
  playerOf(state, attackerId).troops[0] = attacker;
  playerOf(state, defenderId).troops[0] = makeTroop("ordinary-direct-blocker");

  state = beginBattlePhase(state, attackerId);
  assert.throws(
    () => declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId }),
    error => error?.code === "SHIELDS_PROTECTED_BY_TROOPS"
  );
  assert.equal(Number(playerOf(state, attackerId).troops[0].attacksThisTurn || 0), 0);
  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
});

test("l'Evento che protegge gli scudi blocca anche Marchett Nazgull", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const player = playerOf(state, attackerId);
  const event = addCard(player, "hand", makeEvent(
    "marchett-nazgull-shield-lock-event",
    "pit_niente_criminal_cup_no_shield_attacks"
  ));
  player.troops[0] = makeTroop("marchett-nazgull-event-locked", {
    effect_id: "marchett_nazgull_direct_shields"
  });
  playerOf(state, defenderId).troops[0] = makeTroop("marchett-nazgull-event-blocker");
  state = playEvent(state, attackerId, event.instanceId);
  state = beginBattlePhase(state, attackerId);

  assert.throws(
    () => declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId }),
    error => error?.code === "SHIELD_ATTACKS_LOCKED"
  );
  assert.equal(playerOf(state, defenderId).shields, 3);
  assert.equal(Number(playerOf(state, attackerId).troops[0].attacksThisTurn || 0), 0);
});

test("Call Me Pit potenzia permanentemente tutte le Truppe alleate quando dichiara un attacco", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("call-me-pit-attacker", {
    omega: 2,
    effect_id: "call_me_pit_team_omega_on_attack"
  });
  const allyOne = makeTroop("call-me-pit-ally-one", { omega: 3 });
  const allyTwo = makeTroop("call-me-pit-ally-two", { omega: 4 });
  const defender = makeTroop("call-me-pit-defender", { omega: 1 });
  playerOf(state, attackerId).troops = [attacker, allyOne, allyTwo];
  playerOf(state, defenderId).troops[0] = defender;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop",
    playerId: defenderId,
    slotIndex: 0
  });

  assert.equal(playerOf(state, attackerId).troops[0].omega, 3);
  assert.equal(playerOf(state, attackerId).troops[1].omega, 4);
  assert.equal(playerOf(state, attackerId).troops[2].omega, 5);
  assert.equal(playerOf(state, defenderId).troops[0].omega, 1,
    "il bonus deve riguardare soltanto le Truppe del controllore di Call Me Pit");

  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  assert.equal(playerOf(state, attackerId).troops[0].omega, 3,
    "il bonus non deve essere rimosso dal cleanup della battaglia");
  assert.equal(playerOf(state, attackerId).troops[1].omega, 4);
  assert.equal(playerOf(state, attackerId).troops[2].omega, 5);
  assert.equal(playerOf(state, defenderId).troops[0], null);
});


test("Vullo Re non scambia un Evento chiamato Vullo Blatta per la Truppa da evocare", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const fakeBlatta = addCard(playerOf(state, ownerId), "hand", makeEvent(
    "vullo-blatta-fake-event",
    "pit_niente_criminal_cup_no_shield_attacks"
  ));
  fakeBlatta.name = "Vullo Blatta";
  playerOf(state, ownerId).troops[0] = makeTroop("vullo-re-no-fake-summon", {
    effect_id: "vullo_re_dei_giochi_summon_vullo_blatta"
  });

  state = skipBattlePhase(state, ownerId);
  state = endTurn(state, ownerId);
  state = skipBattlePhase(state, opponentId);
  state = endTurn(state, opponentId);

  const owner = playerOf(state, ownerId);
  assert.ok(owner.hand.some(card => card.instanceId === fakeBlatta.instanceId),
    "un Evento con lo stesso nome non deve essere consumato come se fosse Vullo Blatta");
  assert.equal(owner.troops.some(card => card?.instanceId === fakeBlatta.instanceId), false);
});

test("Bisio Gang evoca BisiOrezza nello slot scelto e attiva il bonus Omega", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const playerId = state.activePlayerId;
  const owner = playerOf(state, playerId);
  const bisio = makeTroop("bisio-gang-enter-slot-test", {
    name: "Bisio Gang",
    effect_id: "bisio_gang_summon_bisiorezza_bonus",
    omega: 3
  });
  const handBisiorezza = makeTroop("bisiorezza-hand-test", { name: "BisiOrezza" });
  const graveyardBisiorezza = makeTroop("bisiorezza-graveyard-test", { name: "BisiOrezza" });
  addCard(owner, "hand", bisio);
  addCard(owner, "hand", handBisiorezza);
  addCard(owner, "graveyard", graveyardBisiorezza);
  owner.troops = [makeTroop("bisio-existing-troop"), null, null];

  state = playTroop(state, playerId, bisio.instanceId, null, {
    bisiorezzaInstanceId: graveyardBisiorezza.instanceId,
    bisiorezzaSlotIndex: 2
  });

  const resolvedOwner = playerOf(state, playerId);
  assert.equal(resolvedOwner.troops[1].instanceId, bisio.instanceId,
    "Bisio Gang deve occupare il primo slot libero");
  assert.equal(resolvedOwner.troops[2].instanceId, graveyardBisiorezza.instanceId,
    "BisiOrezza deve raggiungere lo slot scelto, anche se proviene dal cimitero");
  assert.ok(resolvedOwner.hand.some(card => card.instanceId === handBisiorezza.instanceId),
    "la BisiOrezza non selezionata deve restare in mano");
  assert.equal(resolvedOwner.graveyard.some(card => card.instanceId === graveyardBisiorezza.instanceId), false);
  assert.equal(getEffectiveOmegaValue(state, playerId, resolvedOwner.troops[1]), 4,
    "Bisio Gang deve guadagnare +1 Omega quando BisiOrezza è sul terreno");
});

test("Bisio Gang non consuma BisiOrezza se non rimane uno slot libero dopo il suo ingresso", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const playerId = state.activePlayerId;
  const owner = playerOf(state, playerId);
  const bisio = makeTroop("bisio-gang-no-extra-slot-test", {
    name: "Bisio Gang",
    effect_id: "bisio_gang_summon_bisiorezza_bonus"
  });
  const bisiorezza = makeTroop("bisiorezza-no-extra-slot-test", { name: "BisiOrezza" });
  addCard(owner, "hand", bisio);
  addCard(owner, "hand", bisiorezza);
  owner.troops = [makeTroop("occupied-slot-one"), makeTroop("occupied-slot-two"), null];

  state = playTroop(state, playerId, bisio.instanceId, null, {
    bisiorezzaInstanceId: bisiorezza.instanceId,
    bisiorezzaSlotIndex: 2
  });

  const resolvedOwner = playerOf(state, playerId);
  assert.ok(resolvedOwner.troops.some(card => card?.instanceId === bisio.instanceId),
    "Bisio Gang deve comunque entrare nello slot libero");
  assert.ok(resolvedOwner.hand.some(card => card.instanceId === bisiorezza.instanceId),
    "BisiOrezza non deve essere rimossa dalla mano se manca spazio");
  assert.ok(state.log.some(entry => /non resta uno slot libero per evocare BisiOrezza/i.test(entry.message || "")),
    "la cronaca deve spiegare perché la seconda Truppa non è stata evocata");
});

test("l'attacco all'ultimo scudo completa la partita e risolve i trigger di scudo", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = makeTroop("last-shield-attacker", { omega: 5 });
  const moriarty = makeTroop("last-shield-moriarty", {
    name: "Criminal Moriarty",
    effect_id: "criminal_moriarty_shield_omega",
    omega: 3
  });
  playerOf(state, attackerId).troops = [attacker, moriarty, null];
  playerOf(state, defenderId).shields = 1;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "player",
    playerId: defenderId
  });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  assert.equal(playerOf(state, defenderId).shields, 0);
  assert.equal(state.status, "finished");
  assert.equal(state.phase, "finished");
  assert.equal(state.finishReason, "shields");
  assert.equal(state.winnerId, attackerId);
  assert.equal(playerOf(state, attackerId).troops[1].omega, 4,
    "il trigger di Criminal Moriarty deve essere risolto prima della chiusura della partita");
  const shieldHitLog = state.log.find(entry => /restano 0 scudi/.test(entry.message || ""));
  assert.ok(shieldHitLog);
  assert.equal(shieldHitLog.card?.instanceId, attacker.instanceId,
    "il resoconto del colpo agli scudi deve conservare la carta attaccante");
  assert.deepEqual(shieldHitLog.target, { type: "player", playerId: defenderId },
    "il resoconto deve identificare esplicitamente gli scudi del difensore");
});

test("Bisio Gang non evoca un Evento che ha soltanto il nome BisiOrezza", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const playerId = state.activePlayerId;
  const owner = playerOf(state, playerId);
  const bisio = makeTroop("bisio-gang-fake-bisiorezza-test", {
    name: "Bisio Gang",
    effect_id: "bisio_gang_summon_bisiorezza_bonus"
  });
  const fakeBisiorezza = addCard(owner, "hand", makeEvent("fake-bisiorezza-event", "pit_niente_criminal_cup_no_shield_attacks"));
  fakeBisiorezza.name = "BisiOrezza";
  addCard(owner, "hand", bisio);
  owner.troops = [null, null, null];

  state = playTroop(state, playerId, bisio.instanceId, null, {});

  const resolvedOwner = playerOf(state, playerId);
  assert.ok(resolvedOwner.hand.some(card => card.instanceId === fakeBisiorezza.instanceId),
    "un Evento chiamato BisiOrezza deve restare in mano");
  assert.equal(resolvedOwner.troops.some(card => card?.instanceId === fakeBisiorezza.instanceId), false);
  assert.ok(state.log.some(entry => /non trova BisiOrezza in mano o nel cimitero/i.test(entry.message || "")));
});


test("il secondo giocatore inizia il suo primo turno con 3 Aura e poi guadagna 2 Aura per turno", () => {
  let state = keepAllMulligans(createFixture());
  const firstPlayerId = state.startingPlayerId;
  const secondPlayerId = state.players.find(player => player.id !== firstPlayerId).id;

  assert.equal(playerOf(state, firstPlayerId).aura, 2);
  assert.equal(playerOf(state, firstPlayerId).turnsStarted, 1);
  assert.equal(playerOf(state, secondPlayerId).aura, 0);

  state = startSecondTurn(state);
  assert.equal(state.activePlayerId, secondPlayerId);
  assert.equal(playerOf(state, secondPlayerId).aura, 3);
  assert.equal(playerOf(state, secondPlayerId).turnsStarted, 1);

  state = startSecondTurn(state);
  state = startSecondTurn(state);
  assert.equal(state.activePlayerId, secondPlayerId);
  assert.equal(playerOf(state, secondPlayerId).aura, 5);
  assert.equal(playerOf(state, secondPlayerId).turnsStarted, 2);
});


test("il bonus iniziale del secondo giocatore è corretto anche nei salvataggi precedenti senza contatore turni", () => {
  let state = keepAllMulligans(createFixture());
  const secondPlayerId = state.players.find(player => player.id !== state.startingPlayerId).id;
  delete playerOf(state, secondPlayerId).turnsStarted;

  state = startSecondTurn(state);
  assert.equal(state.activePlayerId, secondPlayerId);
  assert.equal(playerOf(state, secondPlayerId).aura, 3);
  assert.equal(playerOf(state, secondPlayerId).turnsStarted, 1);
});


test("Il Commander non si schiera se tutti gli slot Truppa sono occupati", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.troops = [
    makeTroop("commander-slot-full-1"),
    makeTroop("commander-slot-full-2"),
    makeTroop("commander-slot-full-3")
  ];
  player.aura = 10;
  assert.throws(
    () => commanderEntersField(state, id, {}),
    error => error?.code === "NO_FREE_COMMANDER_SLOT"
  );
  assert.equal(playerOf(state, id).commander.zone, "commander");
  assert.equal(playerOf(state, id).aura, 10);
});

test("Le Truppe nuove evitano lo slot riservato al Commander schierato", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.troops = [makeTroop("commander-slot-existing"), null, null];
  player.aura = 10;
  state = commanderEntersField(state, id, {});
  assert.equal(playerOf(state, id).commander.slotIndex, 1);
  const troop = addCard(playerOf(state, id), "hand", makeTroop("commander-slot-new-troop"));
  state = playTroop(state, id, troop.instanceId);
  assert.equal(playerOf(state, id).troops[1], null);
  assert.equal(playerOf(state, id).troops[2].instanceId, troop.instanceId);
});

test("Giorgia Ballerina rimette un Evento selezionato dal cimitero in fondo al mazzo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const event = addCard(player, "graveyard", makeEvent("giorgia-ballerina-event", "pit_niente_criminal_cup_no_shield_attacks"));
  const troop = addCard(player, "hand", makeTroop("giorgia-ballerina", { effect_id: "giorgia_ballerina_bottom_event_draw" }));
  state = playTroop(state, id, troop.instanceId, null, { graveyardEventInstanceId: event.instanceId });
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, event.instanceId);
  assert.ok(playerOf(state, id).hand.length > 0);
});

test("Bera Alien Surgeon richiede la selezione del personaggio e della carta da mettere in fondo", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const target = addCard(player, "graveyard", makeTroop("bera-alien-target"));
  const bottom = addCard(player, "hand", { id: "bera-alien-bottom", game_type: "spell" });
  const troop = addCard(player, "hand", makeTroop("bera-alien", { effect_id: "bera_alien_surgeon_recover_character_bottom_hand" }));
  assert.throws(
    () => playTroop(state, id, troop.instanceId, null, { bottomHandInstanceId: bottom.instanceId }),
    error => error?.code === "BERA_ALIEN_GRAVEYARD_TARGET_REQUIRED"
  );
  state = playTroop(state, id, troop.instanceId, null, { graveyardCharacterInstanceId: target.instanceId, bottomHandInstanceId: bottom.instanceId });
  assert.ok(playerOf(state, id).hand.some(card => card.instanceId === target.instanceId));
  assert.equal(playerOf(state, id).deck.at(-1).instanceId, bottom.instanceId);
});

test("Kuma Teddy Bear evoca dal cimitero nello slot libero e paga l'Aura aggiuntiva", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  player.aura = 10;
  player.troops = [makeTroop("kuma-existing"), null, null];
  const target = addCard(player, "graveyard", makeTroop("kuma-revived"));
  const troop = addCard(player, "hand", makeTroop("kuma-teddy-bear", {
    effect_id: "kuma_teddy_bear_pay_aura_summon_grave",
    aura_cost: 1
  }));
  state = playTroop(state, id, troop.instanceId, null, { graveyardCharacterInstanceId: target.instanceId });
  assert.equal(playerOf(state, id).troops[1].instanceId, troop.instanceId);
  assert.equal(playerOf(state, id).troops[2].instanceId, target.instanceId);
  assert.equal(playerOf(state, id).aura, 8);
});


test("My Secret pt. 2 ricicla una carta, annulla l'attacco e manda al cimitero la cima del mazzo avversario", () => {
  let state = keepAllMulligans(createFixture());
  state = startSecondTurn(state);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("my-secret-pt2-attacker", { omega: 2 });
  defender.aura = 3;
  const recycled = addCard(defender, "graveyard", { id: "my-secret-pt2-recycled", name: "Carta da riciclare", game_type: "spell" });
  const spell = addCard(defender, "hand", {
    id: "my-secret-pt2-spell", name: "My Secret pt. 2", game_type: "spell",
    aura_cost: 3, effect_id: "my_secret_part_2_recycle_cancel_attack_mill"
  });
  const opponentTop = attacker.deck[0];

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  state = playBattleSpell(state, defenderId, spell.instanceId, { graveyardInstanceId: recycled.instanceId });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  assert.equal(state.phase, "battle");
  assert.equal(state.battle, null);
  assert.equal(playerOf(state, defenderId).deck.at(-1).instanceId, recycled.instanceId);
  assert.ok(!playerOf(state, defenderId).graveyard.some(card => card.instanceId === recycled.instanceId));
  assert.ok(playerOf(state, attackerId).graveyard.some(card => card.instanceId === opponentTop.instanceId));
  assert.equal(playerOf(state, defenderId).shields, 3, "l'attacco diretto annullato non danneggia gli scudi");
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === spell.instanceId));
});

test("Mai fare arrabbiare la sposa pesca e rivela un Personaggio dopo che una Truppa avversaria distrugge la propria", () => {
  let state = keepAllMulligans(createFixture());
  state = startSecondTurn(state);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("mai-sposa-attacker", { omega: 5 });
  attacker.troops[1] = makeTroop("mai-sposa-extra-target", { omega: 1 });
  defender.troops[0] = makeTroop("mai-sposa-defender", { omega: 2 });
  const revealed = makeTroop("mai-sposa-revealed-character", { omega: 3 });
  defender.deck.unshift(revealed);
  defender.aura = 3;
  const spell = addCard(defender, "hand", {
    id: "mai-sposa-spell", name: "Mai fare arrabbiare la sposa", game_type: "spell",
    aura_cost: 3, effect_id: "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = playBattleSpell(state, defenderId, spell.instanceId, {});
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  assert.equal(state.pendingRuleResolution?.type, "mai_fare_arrabbiare_la_sposa_destroy_choice");
  assert.equal(state.pendingRuleResolution?.playerId, defenderId);
  assert.ok(playerOf(state, defenderId).hand.some(card => card.instanceId === revealed.instanceId));
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === spell.instanceId));
  assert.ok(!playerOf(state, defenderId).troops[0], "la Truppa difensiva viene distrutta dal combattimento");

  state = resolveMaiFareArrabbiareLaSposaChoice(state, defenderId, attacker.troops[1].instanceId);
  assert.equal(state.pendingRuleResolution, null);
  assert.equal(state.phase, "battle");
  assert.ok(!playerOf(state, attackerId).troops[1], "la Truppa avversaria selezionata viene distrutta");
});

test("Ti presto 5 euro assegna Omega pari al Personaggio rivelato e un secondo attacco solo dopo la vittoria", () => {
  let state = keepAllMulligans(createFixture());
  state = startSecondTurn(state);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("ti-presto-attacker", { omega: 2 });
  defender.troops[0] = makeTroop("ti-presto-defender", { omega: 4 });
  attacker.aura = 5;
  const revealed = addCard(attacker, "hand", makeTroop("ti-presto-revealed", { omega: 3 }));
  const spell = addCard(attacker, "hand", {
    id: "ti-presto-spell", name: "Ti presto 5 euro", game_type: "spell",
    aura_cost: 5, effect_id: "ti_presto_5_euro_reveal_omega_and_extra_attack"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = passBattlePriority(state, defenderId);
  state = playBattleSpell(state, attackerId, spell.instanceId, { revealCharacterInstanceId: revealed.instanceId });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);

  const survivingTroop = playerOf(state, attackerId).troops[0];
  assert.equal(survivingTroop.omega, 5);
  assert.equal(survivingTroop.attacksThisTurn, 1);
  assert.equal(getTroopAttackAllowance(state, attackerId, survivingTroop), 2);
  assert.ok(playerOf(state, attackerId).hand.some(card => card.instanceId === revealed.instanceId), "il Personaggio viene rivelato, non scartato");
});

test("GiAvengers dà +3 Omega soltanto alle Truppe proprie delle famiglie Ste, Chef e Mary fino a fine turno", () => {
  let state = keepAllMulligans(createFixture());
  const id = state.activePlayerId;
  const player = playerOf(state, id);
  const opponent = playerOf(state, state.players.find(item => item.id !== id).id);
  player.aura = 4;
  player.troops[0] = makeTroop("giavengers-ste", { omega: 2, character_family: "Ste" });
  player.troops[1] = makeTroop("giavengers-chef", { omega: 3, character_family: "Chef" });
  player.troops[2] = makeTroop("giavengers-other", { omega: 1, character_family: "Furiosa" });
  opponent.troops[0] = makeTroop("giavengers-opponent-ste", { omega: 2, character_family: "Ste" });
  const spell = addCard(player, "hand", {
    id: "giavengers-spell", name: "GiAvengers", game_type: "spell",
    aura_cost: 4, effect_id: "giavengers_own_family_plus_three_omega"
  });

  state = playSpell(state, id, spell.instanceId);
  assert.equal(playerOf(state, id).troops[0].omega, 5);
  assert.equal(playerOf(state, id).troops[1].omega, 6);
  assert.equal(playerOf(state, id).troops[2].omega, 1);
  assert.equal(playerOf(state, opponent.id).troops[0].omega, 2);

  state = skipBattlePhase(state, id);
  state = endTurn(state, id);
  assert.equal(playerOf(state, id).troops[0].omega, 2, "il bonus temporaneo viene rimosso alla fine del turno");
  assert.equal(playerOf(state, id).troops[1].omega, 3);
});


test("Ti presto 5 euro usa l'assegnazione immediata dell'attacco aggiuntivo del motore multiplayer", () => {
  let state = keepAllMulligans(createFixture());
  state = startSecondTurn(state);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("ti-presto-defending-opponent", { omega: 2 });
  defender.troops[0] = makeTroop("ti-presto-defending-own", { omega: 3 });
  defender.aura = 5;
  const revealed = addCard(defender, "hand", makeTroop("ti-presto-defending-revealed", { omega: 3 }));
  const spell = addCard(defender, "hand", {
    id: "ti-presto-defending-spell", name: "Ti presto 5 euro", game_type: "spell",
    aura_cost: 5, effect_id: "ti_presto_5_euro_reveal_omega_and_extra_attack"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = playBattleSpell(state, defenderId, spell.instanceId, { revealCharacterInstanceId: revealed.instanceId });
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  const survivingTroop = playerOf(state, defenderId).troops[0];
  assert.equal(survivingTroop.omega, 6);
  assert.equal(Number(survivingTroop.attacksThisTurn) || 0, 0);
  assert.equal(Number(survivingTroop.additionalAttacksThisTurn) || 0, 1);
  assert.equal(getTroopAttackAllowance(state, defenderId, survivingTroop), 2,
    "il motore multiplayer assegna subito l'attacco aggiuntivo al difensore che ha vinto");
  assert.equal(state.pendingAdditionalAttackGrants, undefined,
    "il motore multiplayer non usa una coda di attacchi differiti");
  assert.ok(!playerOf(state, attackerId).troops[0], "la Truppa attaccante viene distrutta dal difensore potenziato");
  assert.ok(playerOf(state, defenderId).hand.some(card => card.instanceId === revealed.instanceId));

  state = finishBattlePhase(state, attackerId);
  state = endTurn(state, attackerId);
  assert.equal(state.activePlayerId, defenderId);
  const troopForNextTurn = playerOf(state, defenderId).troops[0];
  assert.equal(troopForNextTurn.attacksThisTurn, 0);
  assert.equal(Number(troopForNextTurn.additionalAttacksThisTurn) || 0, 0);
  assert.equal(getTroopAttackAllowance(state, defenderId, troopForNextTurn), 1,
    "all'inizio del turno successivo il motore multiplayer azzera il bonus temporaneo");
});


test("Mai fare arrabbiare la sposa viene risolta automaticamente quando scade il timer", () => {
  let state = keepAllMulligans(createFixture());
  state = startSecondTurn(state);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("mai-sposa-timeout-attacker", { omega: 5 });
  attacker.troops[1] = makeTroop("mai-sposa-timeout-target", { omega: 1 });
  defender.troops[0] = makeTroop("mai-sposa-timeout-defender", { omega: 2 });
  defender.deck.unshift(makeTroop("mai-sposa-timeout-revealed"));
  defender.aura = 3;
  const spell = addCard(defender, "hand", {
    id: "mai-sposa-timeout-spell", name: "Mai fare arrabbiare la sposa", game_type: "spell",
    aura_cost: 3, effect_id: "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy"
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  state = playBattleSpell(state, defenderId, spell.instanceId, {});
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);
  assert.equal(state.pendingRuleResolution?.type, "mai_fare_arrabbiare_la_sposa_destroy_choice");

  state = expireTurn(state, attackerId);
  assert.equal(state.pendingRuleResolution, null);
  assert.ok(!playerOf(state, attackerId).troops[0], "alla scadenza viene distrutta la prima Truppa avversaria disponibile");
  assert.equal(state.activePlayerId, defenderId);
});


test("Vullo Trumpo può distruggere anche il Commander avversario sul campo", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== ownerId).id;
  const owner = playerOf(state, ownerId);
  const opponent = playerOf(state, opponentId);
  owner.aura = 6; // Paga il costo di 6 Aura del Commander prima di testarne l’effetto d’ingresso.
  owner.commander.card.commander_enter_effect_id = "vullo_trumpo_coin_discard_or_destroy";
  opponent.commander.zone = "field";
  opponent.commander.slotIndex = 2;
  const targetCommander = opponent.commander.card;
  const oldRandom = Math.random;
  try { Math.random = () => 0; state = commanderEntersField(state, ownerId, {}); }
  finally { Math.random = oldRandom; }

  assert.equal(state.pendingRuleResolution?.type, "vullo_trumpo_choice");
  state = resolveVulloTrumpoChoice(state, opponentId, { type: "destroy", instanceId: targetCommander.instanceId });
  assert.equal(playerOf(state, opponentId).commander.zone, "graveyard");
  assert.ok(playerOf(state, opponentId).graveyard.some(card => card.instanceId === targetCommander.instanceId));
  assert.equal(state.pendingRuleResolution, null);
});


test("priorità di battaglia: l'auto-pass considera solo Spell legali, supportate e pagabili", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  attacker.troops[0] = makeTroop("auto-priority-attacker", { omega: 4 });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  const defenderAfterAttack = playerOf(state, defenderId);

  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "nessuna Spell in mano significa nessuna risposta legale");

  const tooExpensive = addCard(defenderAfterAttack, "hand", {
    id: "auto-priority-expensive", game_type: "spell", aura_cost: 3,
    effect_id: "furiosa_e_nei_guai_negate_attack_reduce_omega"
  });
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "una Spell con costo superiore all'Aura disponibile non deve bloccare il passaggio");

  defenderAfterAttack.aura = 3;
  assert.equal(hasPlayableBattleSpell(state, defenderId), true,
    "una Spell di risposta con contesto valido e Aura sufficiente mantiene la priorità");

  defenderAfterAttack.hand = defenderAfterAttack.hand.filter(card => card.instanceId !== tooExpensive.instanceId);
  const mainOnly = addCard(defenderAfterAttack, "hand", {
    id: "auto-priority-main-only", game_type: "spell", aura_cost: 0,
    effect_id: "salva_anche_me_chef_recover_character"
  });
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "una Spell riservata alla fase principale non costituisce una risposta");

  defenderAfterAttack.hand = defenderAfterAttack.hand.filter(card => card.instanceId !== mainOnly.instanceId);
  const wrongContext = addCard(defenderAfterAttack, "hand", {
    id: "auto-priority-wrong-context", game_type: "spell", aura_cost: 0,
    effect_id: "you_are_next_goat_roll_extra_attack"
  });
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "una Spell riservata al giocatore attaccante non blocca il passaggio del difensore");

  state.battle.priorityPlayerId = attackerId;
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "solo il giocatore che detiene la priorità può avere una risposta disponibile");
  assert.ok(wrongContext);
});

test("priorità di battaglia: una Spell di difesa contro una Truppa resta attivabile", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("auto-priority-troop-attacker", { omega: 4 });
  defender.troops[0] = makeTroop("auto-priority-troop-defender", { omega: 2 });
  defender.aura = 3;
  addCard(defender, "hand", {
    id: "auto-priority-defense-spell", game_type: "spell", aura_cost: 3,
    effect_id: "furiosa_e_nei_guai_negate_attack_reduce_omega"
  });
  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  assert.equal(hasPlayableBattleSpell(state, defenderId), true);
});



test("priorità di battaglia: My Secret resta disponibile se c'è un Personaggio da rivelare", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("auto-priority-my-secret-attacker");
  defender.aura = 3;
  addCard(defender, "hand", {
    id: "auto-priority-my-secret", game_type: "spell", aura_cost: 3,
    effect_id: "my_secret_reveal_character_reduce_attacker_omega"
  });
  addCard(defender, "hand", makeTroop("auto-priority-my-secret-reveal"));

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  assert.equal(hasPlayableBattleSpell(state, defenderId), true);
  const defenderAfterAttack = playerOf(state, defenderId);
  defenderAfterAttack.hand = defenderAfterAttack.hand.filter(card =>
    !["troop", "commander"].includes(card.game_type)
  );
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "My Secret non è attivabile se manca un Personaggio da rivelare");
});

test("priorità di battaglia: My Secret pt. 2 resta disponibile se c'è una carta nel cimitero", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("auto-priority-my-secret-two-attacker");
  defender.aura = 3;
  addCard(defender, "hand", {
    id: "auto-priority-my-secret-two", game_type: "spell", aura_cost: 3,
    effect_id: "my_secret_part_2_recycle_cancel_attack_mill"
  });
  addCard(defender, "graveyard", {
    id: "auto-priority-my-secret-two-recycle", game_type: "spell", aura_cost: 1
  });

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "player", playerId: defenderId });
  assert.equal(hasPlayableBattleSpell(state, defenderId), true);
  playerOf(state, defenderId).graveyard = [];
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "My Secret pt. 2 non è attivabile se il cimitero è vuoto");
});

test("priorità di battaglia: Ti presto 5 euro resta disponibile con un Personaggio da rivelare", () => {
  let state = startSecondTurn(keepAllMulligans(createFixture()));
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  const defender = playerOf(state, defenderId);
  attacker.troops[0] = makeTroop("auto-priority-ti-presto-attacker");
  defender.troops[0] = makeTroop("auto-priority-ti-presto-defender");
  defender.aura = 3;
  addCard(defender, "hand", {
    id: "auto-priority-ti-presto", game_type: "spell", aura_cost: 3,
    effect_id: "ti_presto_5_euro_reveal_omega_and_extra_attack"
  });
  addCard(defender, "hand", makeTroop("auto-priority-ti-presto-reveal"));

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, { type: "troop", playerId: defenderId, slotIndex: 0 });
  assert.equal(hasPlayableBattleSpell(state, defenderId), true);
  playerOf(state, defenderId).hand = playerOf(state, defenderId).hand.filter(card =>
    !["troop", "commander"].includes(card.game_type)
  );
  assert.equal(hasPlayableBattleSpell(state, defenderId), false,
    "Ti presto 5 euro non è attivabile se manca un Personaggio da rivelare");
});

test("Final Battle e Non si molla rifiutano i combattimenti con un Commander", () => {
  for (const commanderSide of ["attacker", "defender"]) {
    let state = startSecondTurn(keepAllMulligans(createFixture()));
    const attackerId = state.activePlayerId;
    const defenderId = state.players.find(player => player.id !== attackerId).id;
    const attacker = playerOf(state, attackerId);
    const defender = playerOf(state, defenderId);
    let attackSlot;
    let targetSlot;

    if (commanderSide === "attacker") {
      attacker.commander.zone = "field";
      attacker.commander.slotIndex = 2;
      attackSlot = 2;
      targetSlot = 0;
      defender.troops[0] = makeTroop("commander-attacks-troop-defender");
    } else {
      attacker.troops[0] = makeTroop("troop-attacks-commander-attacker");
      defender.commander.zone = "field";
      defender.commander.slotIndex = 2;
      attackSlot = 0;
      targetSlot = 2;
    }

    attacker.aura = 5;
    const finalBattle = addCard(attacker, "hand", {
      id: "final-battle-vs-commander-" + commanderSide,
      name: "Final Battle",
      game_type: "spell",
      aura_cost: 5,
      effect_id: "final_battle_coin_combat_buff_or_discard"
    });

    state = beginBattlePhase(state, attackerId);
    state = declareAttack(state, attackerId, attackSlot, {
      type: "troop", playerId: defenderId, slotIndex: targetSlot
    });
    state = passBattlePriority(state, defenderId);

    assert.equal(hasPlayableBattleSpell(state, attackerId), false,
      "Final Battle non deve bloccare la priorità se uno dei combattenti è un Commander");
    assert.throws(
      () => playBattleSpell(state, attackerId, finalBattle.instanceId),
      error => error?.code === "FINAL_BATTLE_REQUIRES_CHARACTER_COMBAT"
    );
    assert.equal(playerOf(state, attackerId).aura, 5,
      "Final Battle non deve consumare Aura in un combattimento con un Commander");
    assert.ok(playerOf(state, attackerId).hand.some(card => card.instanceId === finalBattle.instanceId),
      "Final Battle deve restare in mano se il combattimento non è tra due Truppe");
  }

  for (const commanderSide of ["attacker", "defender"]) {
    let state = startSecondTurn(keepAllMulligans(createFixture()));
    const attackerId = state.activePlayerId;
    const defenderId = state.players.find(player => player.id !== attackerId).id;
    const attacker = playerOf(state, attackerId);
    const defender = playerOf(state, defenderId);
    let attackSlot;
    let targetSlot;

    if (commanderSide === "attacker") {
      attacker.commander.zone = "field";
      attacker.commander.slotIndex = 2;
      attackSlot = 2;
      targetSlot = 0;
      defender.troops[0] = makeTroop("commander-attacks-troop-non-si-molla");
    } else {
      attacker.troops[0] = makeTroop("troop-attacks-commander-non-si-molla");
      defender.commander.zone = "field";
      defender.commander.slotIndex = 2;
      attackSlot = 0;
      targetSlot = 2;
    }

    defender.aura = 2;
    const nonSiMolla = addCard(defender, "hand", {
      id: "non-si-molla-vs-commander-" + commanderSide,
      name: "Non si molla",
      game_type: "spell",
      aura_cost: 2,
      effect_id: "non_si_molla_battle_revenge_coin"
    });

    state = beginBattlePhase(state, attackerId);
    state = declareAttack(state, attackerId, attackSlot, {
      type: "troop", playerId: defenderId, slotIndex: targetSlot
    });

    assert.equal(hasPlayableBattleSpell(state, defenderId), false,
      "Non si molla non deve essere considerata una risposta legale contro un Commander");
    assert.throws(
      () => playBattleSpell(state, defenderId, nonSiMolla.instanceId),
      error => error?.code === "NON_SI_MOLLA_REQUIRES_CHARACTER_COMBAT"
    );
    assert.equal(playerOf(state, defenderId).aura, 2,
      "Non si molla non deve consumare Aura in un combattimento con un Commander");
    assert.ok(playerOf(state, defenderId).hand.some(card => card.instanceId === nonSiMolla.instanceId),
      "Non si molla deve restare in mano se il combattimento non è tra due Truppe");
  }
});

