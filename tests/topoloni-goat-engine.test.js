import assert from "node:assert/strict";
import test from "node:test";

import {
  beginBattlePhase,
  createGameState,
  commanderEntersField,
  declareAttack,
  endTurn,
  getEffectiveOmegaValue,
  getTroopAttackAllowance,
  passBattlePriority,
  performMulligan,
  playBattleSpell,
  playEvent,
  playTroop,
  resolveBeraKumaGraveyardChoice,
  resolveTroopDefenseAbility,
  resolveVulloTrumpoChoice,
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

test("Re Stregone scarta la carta selezionata e distrugge l'Evento attivo", () => {
  let state = keepAllMulligans(createFixture());
  const ownerId = state.activePlayerId;
  const owner = playerOf(state, ownerId);
  owner.aura = 10;
  owner.commander.card.commander_enter_effect_id = "re_stregone_discard_destroy_event";
  const event = addCard(owner, "hand", makeEvent("event-active", "pit_niente_criminal_cup_no_shield_attacks"));
  const discard = addCard(owner, "hand", { id: "re-stregone-cost", name: "Carta da scartare", game_type: "spell" });
  state = playEvent(state, ownerId, event.instanceId);
  state = commanderEntersField(state, ownerId, { discardInstanceId: discard.instanceId });
  assert.equal(state.eventZone, null);
  assert.equal(playerOf(state, ownerId).graveyard.some(card => card.instanceId === event.instanceId), true);
  assert.equal(playerOf(state, ownerId).graveyard.some(card => card.instanceId === discard.instanceId), true);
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


test("Stefano BBQ King conta tutti i personaggi nei cimiteri, inclusi i Commander", () => {
  const bbq = makeTroop("bbq-king", { omega: 1, effect_id: "stefano_bbq_king_graveyard_character_count" });
  const ownGraveTroop = makeTroop("bbq-own-grave");
  const enemyGraveCommander = { id: "bbq-enemy-commander", instanceId: "bbq-enemy-commander", game_type: "commander" };
  const spell = { id: "bbq-spell", instanceId: "bbq-spell", game_type: "spell" };
  const state = { players: [
    { id: "p1", troops: [bbq], commander: { zone: "commander", card: {} }, graveyard: [ownGraveTroop, spell], hand: [], deck: [] },
    { id: "p2", troops: [], commander: { zone: "commander", card: {} }, graveyard: [enemyGraveCommander], hand: [], deck: [] }
  ], eventZone: null };
  assert.equal(getEffectiveOmegaValue(state, "p1", bbq), 3);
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
  const blatta = makeTroop("vullo-blatta", { effect_id: "vullo_blatta_marker" });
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
