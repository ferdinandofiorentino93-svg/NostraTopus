import assert from "node:assert/strict";
import test from "node:test";

import {
  activateTroopAbility,
  activateCommanderFieldAbility,
  beginBattlePhase,
  canTroopAttack,
  commanderEntersField,
  createGameState,
  declareAttack,
  destroyEvent,
  endTurn,
  finishBattlePhase,
  getEffectiveOmegaValue,
  getSpellActivationTiming,
  getTroopAttackAllowance,
  passBattlePriority,
  performMulligan,
  playBattleSpell,
  playEvent,
  playSpell,
  playTroop,
  resolveTroopDefenseAbility,
  skipBattlePhase
} from "../src/topoloni-goat-engine.js";

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function withSeed(seed, callback) {
  const original = Math.random;
  const random = seededRandom(seed);
  Math.random = random;
  try {
    return callback(random);
  } finally {
    Math.random = original;
  }
}

function createCards() {
  const cardsById = {};
  const troopDefinitions = [
    ["vullo-re", "Vullo Re dei Giochi", "vullo_re_dei_giochi_summon_vullo_blatta"],
    ["vullo-blatta", "Vullo Blatta", ""],
    ["gli-intelligenti", "Gli Intelligenti", "gli_intelligenti_three_attacks"],
    ["stefano-k", "Stefano K", "stefano_k_d6_enter_destroy_shield_six"],
    ["criminal-bombshell", "Criminal Bombshell", "criminal_bombshell_coin_destroy_attack_extra"],
    ["pisellone-pit", "Pisellone Pit", "pisellone_pit_enter_reduce_enemy_omega"],
    ["marchett-tekken", "Marchett Tekken King", "marchett_tekken_king_d4_attack_omega"],
    ["samu-giovediddi", "Samu Giovediddi", "samu_giovediddi_coin_cancel_attack"],
    ["giorgia-queen", "Giorgia Queen", "giorgia_queen_attacked_shield_omega"],
    ["criminal-pumped", "Criminal Pumped", "criminal_pumped_coin_defender_reduce_attacker"],
    ["giorgia-gothic", "Giorgia Gothic Doll", "giorgia_gothic_doll_discard_negate_attack"],
    ["ivan-nosferatu", "Ivan Nosferatu", "ivan_nosferatu_draw_on_destroy"]
  ];
  troopDefinitions.forEach(([id, name, effect_id], index) => {
    cardsById[id] = {
      id, name, game_type: "troop", rarity_key: "non-dignitosa",
      aura_cost: 2, omega: (index % 3) + 1,
      ...(effect_id ? { effect_id } : {}),
      ...(id === "vullo-blatta" ? { public_number: 90 } : {})
    };
  });

  const spellDefinitions = [
    ["spell-furiosa", "Furiosa è nei guai!", "furiosa_e_nei_guai_negate_attack_reduce_omega"],
    ["spell-guardare", "Guardare ma non toccare", "guardare_ma_non_toccare_reveal_negate_attack"],
    ["spell-who", "Who is she?", "who_is_she_shields_attack_omega"],
    ["spell-next", "You are next, GOAT", "you_are_next_goat_roll_extra_attack"],
    ["spell-blade", "I Am The Blade", "i_am_the_blade_destroy_defender_draw"]
  ];
  spellDefinitions.forEach(([id, name, effect_id]) => {
    cardsById[id] = { id, name, game_type: "spell", effect_id, aura_cost: 1 };
  });

  const eventDefinitions = [
    ["event-pit", "Pit Niente Criminal Cup", "pit_niente_criminal_cup_no_shield_attacks"],
    ["event-giavengers", "Giavengers", "giavengers_family_omega_graveyard_cycle"],
    ["event-ti-presto", "Ti presto 5 euro", "ti_presto_5_euro_draw_and_dignitosa_cmp_bonus"]
  ];
  eventDefinitions.forEach(([id, name, effect_id]) => {
    cardsById[id] = { id, name, game_type: "event", effect_id, aura_cost: 0 };
  });

  cardsById.commander = {
    id: "commander", name: "Criminal Dux", game_type: "commander",
    commander_passive_effect_id: "criminal_dux_winning_combat_draw", aura_cost: 6
  };
  return cardsById;
}

function createSimulationFixture(seed) {
  const cardsById = createCards();
  const ids = Object.keys(cardsById).filter(id => id !== "commander");
  const deck = ids.map(card_id => ({ card_id, quantity: 1 }));
  const ownedCards = [
    ...ids.map(card_id => ({ card_id, quantity: 1 })),
    { card_id: "commander", quantity: 1 }
  ];
  const players = ["p1", "p2"].map((id, index) => ({
    id,
    name: index === 0 ? "Topolino A" : "Topolino B",
    deck: deck.map(entry => ({ ...entry })),
    ownedCards: ownedCards.map(entry => ({ ...entry })),
    commander: "commander"
  }));
  return createGameState({
    players,
    cardsById,
    random: seededRandom(seed)
  });
}

function playerOf(state, id) {
  return state.players.find(player => player.id === id);
}

function keepAllMulligans(state) {
  let next = state;
  while (next.phase === "mulligan") {
    next = performMulligan(next, next.mulligan.playerId, []);
  }
  return next;
}

function addCard(player, zone, card) {
  const value = { ...card, instanceId: card.instanceId || `simulation:${player.id}:${card.id}` };
  player[zone].push(value);
  return value;
}

function makeTroop(id, overrides = {}) {
  return {
    id, cardId: id, instanceId: id, name: id,
    game_type: "troop", rarity_key: "non-dignitosa",
    aura_cost: 1, omega: 2, ...overrides
  };
}

function makeEvent(id, effectId) {
  return {
    id, cardId: id, instanceId: id, name: id,
    game_type: "event", effect_id: effectId, aura_cost: 0
  };
}

function assertStateIntegrity(state, label) {
  assert.ok(["active", "finished"].includes(state.status), label + ": stato partita non valido");
  assert.equal(state.players.length, 2, label + ": numero giocatori errato");
  assert.ok(state.players.some(player => player.id === state.activePlayerId), label + ": giocatore attivo assente");

  const seen = new Map();
  const remember = (card, zone) => {
    if (!card) return;
    assert.ok(card.instanceId, label + ": carta senza instanceId in " + zone);
    assert.ok(!seen.has(card.instanceId),
      label + ": carta duplicata " + card.instanceId + " in " + zone + " e " + seen.get(card.instanceId));
    seen.set(card.instanceId, zone);
  };

  for (const player of state.players) {
    assert.equal(player.troops.length, 3, label + ": il campo deve avere tre slot");
    assert.ok(Number.isInteger(player.shields) && player.shields >= 0 && player.shields <= 3,
      label + ": numero scudi fuori dai limiti");
    assert.ok(Number.isFinite(Number(player.aura)) && Number(player.aura) >= 0
      && Number.isFinite(Number(player.auraTapped)) && Number(player.auraTapped) >= 0,
      label + ": Aura negativa o non numerica");
    assert.ok(Number(player.aura) + Number(player.auraTapped) <= 10,
      label + ": Aura totale oltre il limite di 10");
    for (const card of player.deck) {
      assert.ok(["troop", "spell", "event"].includes(card.game_type), label + ": carta non valida nel mazzo");
      remember(card, player.id + ".deck");
    }
    for (const card of player.hand) {
      assert.ok(["troop", "spell", "event"].includes(card.game_type), label + ": carta non valida in mano");
      remember(card, player.id + ".hand");
    }
    for (const card of player.graveyard) remember(card, player.id + ".graveyard");
    for (const card of player.troops) {
      if (card) {
        assert.equal(card.game_type, "troop", label + ": carta non Truppa sul campo");
        const attacks = Number(card.attacksThisTurn) || 0;
        const extras = Number(card.additionalAttacksThisTurn) || 0;
        assert.ok(Number.isInteger(attacks) && attacks >= 0, label + ": contatore attacchi non valido");
        assert.ok(Number.isInteger(extras) && extras >= 0, label + ": contatore attacchi aggiuntivi non valido");
        assert.ok(attacks <= getTroopAttackAllowance(state, player.id, card),
          label + ": una Truppa ha superato il numero massimo di attacchi");
      }
      remember(card, player.id + ".troops");
    }
    assert.ok(["commander", "field", "graveyard"].includes(player.commander?.zone),
      label + ": zona Commander non valida");
    assert.equal(player.commander?.card?.game_type, "commander", label + ": carta Commander non valida");
    if (player.commander?.zone !== "graveyard") remember(player.commander?.card, player.id + ".commander");
  }
  if (state.eventZone?.card) {
    assert.equal(state.eventZone.card.game_type, "event", label + ": carta non Evento nella Zona Evento");
    assert.ok(state.players.some(player => player.id === state.eventZone.controllerId),
      label + ": controllore Evento assente");
  }
  remember(state.eventZone?.card, "eventZone");
  for (const item of state.battle?.stack || []) {
    assert.equal(item.card.game_type, "spell", label + ": carta non Spell nella catena");
    assert.ok(state.players.some(player => player.id === item.controllerId),
      label + ": controllore Spell assente");
    remember(item.card, "battle.stack");
  }

  if (state.phase === "battle_response") {
    assert.ok(state.battle, label + ": finestra di risposta senza combattimento");
  }
  if (state.battle) {
    assert.equal(state.phase, "battle_response", label + ": combattimento presente fuori dalla finestra di risposta");
    assert.ok(state.players.some(player => player.id === state.battle.priorityPlayerId),
      label + ": priorità battaglia assegnata a un giocatore inesistente");
    assert.ok(state.players.some(player => player.id === state.battle.attack.attackerId),
      label + ": attaccante battaglia assente");
    assert.ok(Number.isInteger(state.battle.attack.attackerSlot)
      && state.battle.attack.attackerSlot >= 0 && state.battle.attack.attackerSlot < 3,
      label + ": slot attaccante battaglia non valido");
    assert.ok(state.players.some(player => player.id === state.battle.attack.target.playerId),
      label + ": bersaglio battaglia assente");
  }
  if (state.status === "finished") assert.equal(state.phase, "finished", label + ": partita conclusa con fase non conclusa");

  assert.equal(seen.size, 42, label + ": il numero totale di carte non coincide (20 per mazzo + 2 Commander)");
  if (state.pendingRuleResolution) {
    assert.ok(["scarta_la_prigione_choice", "bera_e_kuma_graveyard_choice", "vullo_trumpo_choice", "omega_tie"]
      .includes(state.pendingRuleResolution.type), label + ": scelta pendente sconosciuta");
    if (state.pendingRuleResolution.type === "omega_tie") {
      assert.ok(state.players.some(player => player.id === state.pendingRuleResolution.attackerId),
        label + ": attaccante del pareggio Omega assente");
      assert.ok(state.players.some(player => player.id === state.pendingRuleResolution.defenderId),
        label + ": difensore del pareggio Omega assente");
    } else {
      assert.ok(state.players.some(player => player.id === state.pendingRuleResolution.playerId),
        label + ": proprietario della scelta pendente assente");
    }
  }
}

function battleSpellFor(state, playerId) {
  const player = playerOf(state, playerId);
  const attack = state.battle?.attack;
  if (!attack) return null;
  for (const card of player.hand) {
    if (card.game_type !== "spell" || getSpellActivationTiming(card) !== "battle_response") continue;
    if (Number(card.aura_cost) > player.aura) continue;
    const id = card.effect_id;
    const attacking = attack.attackerId === playerId;
    if (attacking && ["you_are_next_goat_roll_extra_attack", "who_is_she_shields_attack_omega"].includes(id)) return card;
    if (!attacking && ["furiosa_e_nei_guai_negate_attack_reduce_omega", "guardare_ma_non_toccare_reveal_negate_attack"].includes(id)) return card;
    if (attacking && id === "i_am_the_blade_destroy_defender_draw" && attack.target.type === "troop") {
      const defender = playerOf(state, attack.target.playerId);
      if (defender.troops[attack.target.slotIndex]) return card;
    }
  }
  return null;
}

function resolveBattle(state) {
  let next = state;
  let passes = 0;
  while (next.status === "active" && next.phase === "battle_response") {
    const priority = next.battle.priorityPlayerId;
    const spell = battleSpellFor(next, priority);
    if (spell) next = playBattleSpell(next, priority, spell.instanceId);
    else next = passBattlePriority(next, priority);
    passes += 1;
    assert.ok(passes <= 30, "la catena di Spell non si è risolta");
    assertStateIntegrity(next, "risoluzione battaglia");
  }
  return next;
}

function playOneAffordableTroop(state, playerId) {
  let next = state;
  const player = playerOf(next, playerId);
  const commanderSlot = player.commander?.zone === "field" ? Number(player.commander.slotIndex) : -1;
  const slot = player.troops.findIndex((card, index) => !card && index !== commanderSlot);
  if (slot < 0) return next;
  const card = player.hand
    .filter(item => item.game_type === "troop" && Number(item.aura_cost) <= player.aura)
    .sort((a, b) => Number(a.aura_cost) - Number(b.aura_cost))[0];
  if (!card) return next;
  return playTroop(next, playerId, card.instanceId, slot);
}

function playOneEvent(state, playerId) {
  const event = playerOf(state, playerId).hand.find(card => card.game_type === "event");
  return event ? playEvent(state, playerId, event.instanceId) : state;
}

function simulateMatch(seed) {
  return withSeed(seed, () => {
    let state = keepAllMulligans(createSimulationFixture(seed));
    assertStateIntegrity(state, "setup seed " + seed);
    let loop = 0;

    while (state.status === "active" && loop < 80) {
      loop += 1;
      const playerId = state.activePlayerId;
      state = playOneEvent(state, playerId);
      assertStateIntegrity(state, "evento seed " + seed + " turno " + loop);

      state = playOneAffordableTroop(state, playerId);
      assertStateIntegrity(state, "truppa seed " + seed + " turno " + loop);

      const player = playerOf(state, playerId);
      if (state.status === "active" && player.commander.zone === "commander" && player.aura >= Number(player.commander.card.aura_cost) && player.troops.some(slot => !slot)) {
        state = commanderEntersField(state, playerId);
        assertStateIntegrity(state, "Commander seed " + seed + " turno " + loop);
      }
      if (state.status !== "active") break;

      state = beginBattlePhase(state, playerId);
      assertStateIntegrity(state, "inizio battaglia seed " + seed + " turno " + loop);

      for (let slot = 0; slot < 3 && state.status === "active"; slot += 1) {
        let extraGuard = 0;
        while (state.status === "active" && state.phase === "battle" && extraGuard < 5) {
          extraGuard += 1;
          const attacker = playerOf(state, playerId).troops[slot];
          if (!attacker || !canTroopAttack(state, playerId, attacker)) break;
          const opponentId = state.players.find(item => item.id !== playerId).id;
          const defender = playerOf(state, opponentId);
          const defenderSlot = defender.troops.findIndex(Boolean);
          const commanderSlot = defender.commander?.zone === "field" ? Number(defender.commander.slotIndex) : -1;
          let target;
          if (defenderSlot >= 0) {
            target = { type: "troop", playerId: opponentId, slotIndex: defenderSlot };
          } else if (commanderSlot >= 0) {
            target = { type: "troop", playerId: opponentId, slotIndex: commanderSlot };
          } else {
            const eventId = state.eventZone?.card?.effect_id;
            const shieldLocked = eventId === "pit_niente_criminal_cup_no_shield_attacks"
              || (eventId === "lesbian_love_lock_shield_attacks_three_turns" && Number(state.eventZone.turnsRemaining) > 0);
            if (shieldLocked) break;
            target = { type: "player", playerId: opponentId };
          }
          const payment = {};
          if (target.type === "troop") {
            const defendingTroop = commanderSlot === target.slotIndex
              ? defender.commander.card
              : defender.troops[target.slotIndex];
            if (defendingTroop?.effect_id === "giorgia_gothic_doll_discard_negate_attack" && defender.hand.length) {
              payment.defenseDiscardInstanceId = defender.hand[0].instanceId;
            }
          }
          state = declareAttack(state, playerId, slot, target, payment);
          assertStateIntegrity(state, "attacco dichiarato seed " + seed + " turno " + loop);
          if (state.phase === "battle_response") state = resolveBattle(state);
          assertStateIntegrity(state, "attacco risolto seed " + seed + " turno " + loop);
          if (state.phase !== "battle" || state.status !== "active") break;
        }
      }

      if (state.status !== "active") break;
      state = finishBattlePhase(state, playerId);
      assertStateIntegrity(state, "fine battaglia seed " + seed + " turno " + loop);

      state = playOneAffordableTroop(state, playerId);
      assertStateIntegrity(state, "seconda fase seed " + seed + " turno " + loop);
      if (state.status === "active") {
        state = endTurn(state, playerId);
        assertStateIntegrity(state, "fine turno seed " + seed + " turno " + loop);
      }
    }

    assert.equal(state.status, "finished", "la partita seed " + seed + " non è terminata entro 80 turni");
    assert.ok(["shields", "deck_exhaustion"].includes(state.finishReason),
      "la partita seed " + seed + " è terminata per una causa inattesa: " + state.finishReason);
    return state;
  });
}

test("un attacco non può essere dichiarato contro uno slot difensivo vuoto", () => {
  let state = keepAllMulligans(createSimulationFixture(901));
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const attackerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== attackerId).id;
  const troop = playerOf(state, attackerId).hand.find(card => card.game_type === "troop");
  state = playTroop(state, attackerId, troop.instanceId, 0);
  state = beginBattlePhase(state, attackerId);
  assert.throws(
    () => declareAttack(state, attackerId, 0, { type: "troop", playerId: opponentId, slotIndex: 0 }),
    error => error?.code === "EMPTY_DEFENDER_SLOT"
  );
});

test("un aumento permanente di Omega non viene perso alla scadenza di un bonus temporaneo", () => {
  let state = keepAllMulligans(createSimulationFixture(902));
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const enry = makeTroop("enry-temporary", {
    omega: 2,
    effect_id: "enry_goat_graveyard_bottom_omega_three"
  });
  player.troops[0] = enry;
  const recycled = addCard(player, "graveyard", { id: "enry-recycled", game_type: "spell" });

  state = activateTroopAbility(state, playerId, enry.instanceId, {
    graveyardInstanceId: recycled.instanceId
  });
  assert.equal(playerOf(state, playerId).troops[0].omega, 5);

  playerOf(state, playerId).commander.card.commander_enter_effect_id = "el_pharaon_team_omega_on_enter";
  playerOf(state, playerId).aura = 10;
  state = commanderEntersField(state, playerId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 6);

  state = skipBattlePhase(state, playerId);
  state = endTurn(state, playerId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 3);
});

test("il bonus Giavengers resta attivo dopo la scadenza di un bonus Omega temporaneo", () => {
  let state = keepAllMulligans(createSimulationFixture(903));
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const enry = makeTroop("enry-giavengers", {
    omega: 2,
    effect_id: "enry_goat_graveyard_bottom_omega_three",
    character_family: "Mary"
  });
  player.troops[0] = enry;
  const recycled = addCard(player, "graveyard", { id: "giavengers-recycled", game_type: "spell" });

  state = activateTroopAbility(state, playerId, enry.instanceId, {
    graveyardInstanceId: recycled.instanceId
  });
  const giavengers = addCard(playerOf(state, playerId), "hand", makeEvent(
    "giavengers-event",
    "giavengers_family_omega_graveyard_cycle"
  ));
  state = playEvent(state, playerId, giavengers.instanceId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 6);

  state = skipBattlePhase(state, playerId);
  state = endTurn(state, playerId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 3);

  state = destroyEvent(state, { playerId });
  assert.equal(playerOf(state, playerId).troops[0].omega, 2);
});

test("Giavengers e bonus permanenti convivono con un bonus Omega temporaneo in entrambi gli ordini di scadenza", () => {
  let state = keepAllMulligans(createSimulationFixture(904));
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const troop = makeTroop("enry-multiple-omega", {
    omega: 2,
    effect_id: "enry_goat_graveyard_bottom_omega_three",
    character_family: "Mary"
  });
  player.troops[0] = troop;
  const recycled = addCard(player, "graveyard", { id: "multiple-omega-recycled", game_type: "spell" });

  state = activateTroopAbility(state, playerId, troop.instanceId, {
    graveyardInstanceId: recycled.instanceId
  });
  assert.equal(playerOf(state, playerId).troops[0].omega, 5);

  const giavengers = addCard(playerOf(state, playerId), "hand", makeEvent(
    "giavengers-multiple-event",
    "giavengers_family_omega_graveyard_cycle"
  ));
  state = playEvent(state, playerId, giavengers.instanceId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 6);

  playerOf(state, playerId).commander.card.commander_enter_effect_id = "el_pharaon_team_omega_on_enter";
  playerOf(state, playerId).aura = 10;
  state = commanderEntersField(state, playerId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 7);

  state = destroyEvent(state, { playerId });
  assert.equal(playerOf(state, playerId).troops[0].omega, 6);
  state = skipBattlePhase(state, playerId);
  state = endTurn(state, playerId);
  assert.equal(playerOf(state, playerId).troops[0].omega, 3);
});

test("Mary Rabbits termina subito la partita se la sua pescata svuota entrambi i mazzi", () => {
  let state = keepAllMulligans(createSimulationFixture(905));
  const playerId = state.activePlayerId;
  const player = playerOf(state, playerId);
  const troop = player.hand.find(card => card.game_type === "troop");
  assert.ok(troop, "serve una Truppa in mano per il test");

  troop.effect_id = "mary_rabbits_before_ko_topdeck_character_draw";
  troop.name = "Mary Rabbits";

  for (const owner of state.players) {
    const characterIndex = owner.deck.findIndex(card => card.game_type === "troop");
    assert.ok(characterIndex >= 0, "serve una Truppa in cima a ciascun mazzo");
    const [lastCharacter] = owner.deck.splice(characterIndex, 1);
    owner.graveyard.push(...owner.deck.splice(0));
    owner.deck.push(lastCharacter);
  }

  state = playTroop(state, playerId, troop.instanceId, 0);
  assert.equal(playerOf(state, playerId).deck.length, 0);
  assert.equal(playerOf(state, state.players.find(item => item.id !== playerId).id).deck.length, 0);
  assert.equal(state.status, "finished");
  assert.equal(state.finishReason, "deck_exhaustion");
  assert.equal(state.winnerId, null, "con tre scudi a testa il risultato deve essere un pareggio");
  assertStateIntegrity(state, "Mary Rabbits deck exhaustion");
});

test("la pescata di Ivan Nosferatu dopo la distruzione in battaglia controlla subito i mazzi vuoti", () => {
  let state = keepAllMulligans(createSimulationFixture(906));
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);

  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  let attacker = playerOf(state, attackerId);
  let defender = playerOf(state, defenderId);

  const attackingTroop = attacker.hand.find(card => card.game_type === "troop");
  assert.ok(attackingTroop);
  attackingTroop.name = "Truppa attaccante di test";
  attackingTroop.effect_id = "";
  attackingTroop.effectId = "";
  attackingTroop.omega = 4;
  state = playTroop(state, attackerId, attackingTroop.instanceId, 0);
  attacker = playerOf(state, attackerId);
  defender = playerOf(state, defenderId);

  const defenderIndex = defender.hand.findIndex(card => card.game_type === "troop");
  assert.ok(defenderIndex >= 0);
  const [ivan] = defender.hand.splice(defenderIndex, 1);
  ivan.name = "Ivan Nosferatu";
  ivan.effect_id = "ivan_nosferatu_draw_on_destroy";
  ivan.omega = 1;
  defender.troops[0] = ivan;

  attacker.graveyard.push(...attacker.deck.splice(0));
  const lastCard = defender.deck.pop();
  assert.ok(lastCard, "il difensore deve avere una ultima carta da pescare");
  defender.graveyard.push(...defender.deck.splice(0));
  defender.deck.push(lastCard);

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  });
  state = passBattlePriority(state, defenderId);
  state = passBattlePriority(state, attackerId);
  attacker = playerOf(state, attackerId);
  defender = playerOf(state, defenderId);

  assert.equal(defender.deck.length, 0);
  assert.equal(attacker.deck.length, 0);
  assert.equal(state.status, "finished");
  assert.equal(state.finishReason, "deck_exhaustion");
  assert.equal(state.winnerId, null);
  assertStateIntegrity(state, "Ivan Nosferatu deck exhaustion");
});

test("le Spell non ancora risolte restano nel cimitero se la partita termina durante la catena", () => {
  let state = keepAllMulligans(createSimulationFixture(120045));
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);

  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  let attacker = playerOf(state, attackerId);
  let defender = playerOf(state, defenderId);
  attacker.aura = 10;
  defender.aura = 10;
  attacker.auraTapped = 0;
  defender.auraTapped = 0;

  const takeEffectToHand = (player, id) => {
    for (const zone of ["hand", "deck", "graveyard"]) {
      const index = player[zone].findIndex(card => card.effect_id === id);
      if (index >= 0) {
        const [card] = player[zone].splice(index, 1);
        player.hand.push(card);
        return card;
      }
    }
    assert.fail("Effetto carta non disponibile: " + id);
  };

  const attackerTroopIndex = attacker.hand.findIndex(card => card.game_type === "troop");
  assert.ok(attackerTroopIndex >= 0);
  const [attackingTroop] = attacker.hand.splice(attackerTroopIndex, 1);
  attackingTroop.name = "Attaccante test";
  attackingTroop.effect_id = "";
  attackingTroop.omega = 5;
  attacker.troops[0] = attackingTroop;

  const defenderTroopIndex = defender.hand.findIndex(card => card.game_type === "troop");
  assert.ok(defenderTroopIndex >= 0);
  const [ivan] = defender.hand.splice(defenderTroopIndex, 1);
  ivan.name = "Ivan Nosferatu";
  ivan.effect_id = "ivan_nosferatu_draw_on_destroy";
  ivan.omega = 1;
  defender.troops[0] = ivan;

  const blade = takeEffectToHand(attacker, "i_am_the_blade_destroy_defender_draw");
  const furiosa = takeEffectToHand(defender, "furiosa_e_nei_guai_negate_attack_reduce_omega");
  const guardare = takeEffectToHand(defender, "guardare_ma_non_toccare_reveal_negate_attack");

  attacker.graveyard.push(...attacker.deck.splice(0));
  const lastCard = defender.deck.shift();
  assert.ok(lastCard);
  defender.graveyard.push(...defender.deck.splice(0));
  defender.deck.push(lastCard);

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  });
  state = playBattleSpell(state, defenderId, furiosa.instanceId);
  state = playBattleSpell(state, attackerId, blade.instanceId);
  state = playBattleSpell(state, defenderId, guardare.instanceId);
  state = passBattlePriority(state, attackerId);
  state = passBattlePriority(state, defenderId);

  assert.equal(state.status, "finished");
  assert.equal(state.finishReason, "deck_exhaustion");
  assert.equal(playerOf(state, defenderId).deck.length, 0);
  assertStateIntegrity(state, "spell stack after deck exhaustion");
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === furiosa.instanceId),
    "la Spell non risolta deve essere comunque collocata in una zona valida");
  assert.ok(playerOf(state, attackerId).graveyard.some(card => card.instanceId === blade.instanceId));
  assert.ok(playerOf(state, defenderId).graveyard.some(card => card.instanceId === guardare.instanceId));
});

test("un attacco con costo obbligatorio non pagato lascia intatto lo stato della partita", () => {
  let state = keepAllMulligans(createSimulationFixture(120046));
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);

  const attackerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== attackerId).id;
  const attacker = playerOf(state, attackerId);
  attacker.aura = 10;
  attacker.auraTapped = 0;
  const troopIndex = attacker.hand.findIndex(card => card.game_type === "troop");
  assert.ok(troopIndex >= 0);
  const [joshOsi] = attacker.hand.splice(troopIndex, 1);
  joshOsi.name = "Josh Osi";
  joshOsi.effect_id = "josh_osi_graveyard_omega_and_attack_cost";
  attacker.troops[0] = joshOsi;

  state = beginBattlePhase(state, attackerId);
  const before = JSON.stringify(state);
  assert.throws(
    () => declareAttack(state, attackerId, 0, { type: "player", playerId: opponentId }),
    error => error?.code === "JOSH_OSI_ATTACK_COST"
  );
  assert.equal(JSON.stringify(state), before,
    "un tentativo non valido non deve consumare attacchi, carte o risorse nello stato originale");
  assert.equal(playerOf(state, attackerId).troops[0].attacksThisTurn || 0, 0);
});

test("Giorgia Gothic Doll non può annullare un attacco diretto a un'altra Truppa", () => {
  let state = keepAllMulligans(createSimulationFixture(130001));
  const firstPlayerId = state.activePlayerId;
  state = skipBattlePhase(state, firstPlayerId);
  state = endTurn(state, firstPlayerId);
  const attackerId = state.activePlayerId;
  const defenderId = state.players.find(player => player.id !== attackerId).id;
  let attacker = playerOf(state, attackerId);
  let defender = playerOf(state, defenderId);

  const troopIndex = attacker.hand.findIndex(card => card.game_type === "troop");
  assert.ok(troopIndex >= 0);
  const [attackingTroop] = attacker.hand.splice(troopIndex, 1);
  attackingTroop.effect_id = "";
  attackingTroop.omega = 5;
  attacker.troops[0] = attackingTroop;

  const targetIndex = defender.hand.findIndex(card => card.game_type === "troop");
  const gothicIndex = defender.hand.findIndex((card, index) => index !== targetIndex && card.game_type === "troop");
  assert.ok(targetIndex >= 0 && gothicIndex >= 0);
  const [targetTroop] = defender.hand.splice(targetIndex, 1);
  const [gothic] = defender.hand.splice(defender.hand.findIndex(card => card.game_type === "troop"), 1);
  targetTroop.effect_id = "";
  targetTroop.omega = 1;
  gothic.name = "Giorgia Gothic Doll";
  gothic.effect_id = "giorgia_gothic_doll_discard_negate_attack";
  defender.troops[0] = targetTroop;
  defender.troops[1] = gothic;

  state = beginBattlePhase(state, attackerId);
  state = declareAttack(state, attackerId, 0, {
    type: "troop", playerId: defenderId, slotIndex: 0
  });
  const discardCard = playerOf(state, defenderId).hand[0];
  assert.ok(discardCard);
  const before = JSON.stringify(state);

  assert.throws(
    () => resolveTroopDefenseAbility(state, defenderId, gothic.instanceId, {
      discardInstanceId: discardCard.instanceId
    }),
    error => error?.code === "DEFENSE_TARGET_MISMATCH"
  );
  assert.equal(JSON.stringify(state), before, "il tentativo non valido non deve modificare la battaglia");
});

test("l'abilità sul campo di Lady Furiosa conclude la partita se il suo mill esaurisce entrambi i mazzi", () => {
  let state = keepAllMulligans(createSimulationFixture(130002));
  const playerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== playerId).id;
  const player = playerOf(state, playerId);
  const opponent = playerOf(state, opponentId);

  const spellIndex = player.hand.findIndex(card => card.game_type === "spell");
  assert.ok(spellIndex >= 0);
  const [spell] = player.hand.splice(spellIndex, 1);
  player.graveyard.push(spell);

  const lastCard = player.deck.pop();
  assert.ok(lastCard);
  player.graveyard.push(...player.deck.splice(0));
  player.deck.push(lastCard);
  opponent.graveyard.push(...opponent.deck.splice(0));

  player.commander.zone = "field";
  player.commander.card.commander_field_activated_effect_id = "lady_furiosa_commander_recover_spell_mill";
  state = activateCommanderFieldAbility(state, playerId, {
    graveyardSpellInstanceId: spell.instanceId
  });

  assert.equal(playerOf(state, playerId).deck.length, 0);
  assert.equal(playerOf(state, opponentId).deck.length, 0);
  assert.equal(state.status, "finished");
  assert.equal(state.finishReason, "deck_exhaustion");
  assertStateIntegrity(state, "Lady Furiosa Commander mill");
});

test("una Spell principale che svuota entrambi i mazzi tramite Ivan Nosferatu termina subito la partita", () => {
  let state = keepAllMulligans(createSimulationFixture(130003));
  const playerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== playerId).id;
  let player = playerOf(state, playerId);
  let opponent = playerOf(state, opponentId);

  const takeFromZones = (owner, predicate, zones = ["hand", "deck", "graveyard"]) => {
    for (const zone of zones) {
      const index = owner[zone].findIndex(predicate);
      if (index >= 0) return owner[zone].splice(index, 1)[0];
    }
    assert.fail("Carta di prova non trovata nelle zone: " + owner.id);
  };

  const spell = takeFromZones(player, card => card.game_type === "troop");
  spell.name = "L'inizio della fine";
  spell.game_type = "spell";
  spell.effect_id = "l_inizio_della_fine_bounce_destroy";
  spell.aura_cost = 0;
  player.hand.push(spell);

  const ownTroop = takeFromZones(player, card => card.game_type === "troop");
  ownTroop.name = "Truppa da riprendere";
  ownTroop.game_type = "troop";
  ownTroop.effect_id = "";
  ownTroop.omega = 3;
  player.troops[0] = ownTroop;

  const ivan = takeFromZones(opponent, card => card.game_type === "troop");
  ivan.name = "Ivan Nosferatu";
  ivan.game_type = "troop";
  ivan.effect_id = "ivan_nosferatu_draw_on_destroy";
  ivan.omega = 1;
  opponent.troops[0] = ivan;

  player.graveyard.push(...player.deck.splice(0));
  const lastDraw = opponent.deck.pop();
  assert.ok(lastDraw, "l'avversario deve avere una carta da pescare con Ivan Nosferatu");
  opponent.graveyard.push(...opponent.deck.splice(0));
  opponent.deck.push(lastDraw);

  state = playSpell(state, playerId, spell.instanceId, {
    ownTroopInstanceId: ownTroop.instanceId,
    enemyTroopInstanceId: ivan.instanceId
  });

  assert.equal(playerOf(state, playerId).deck.length, 0);
  assert.equal(playerOf(state, opponentId).deck.length, 0);
  assert.equal(state.status, "finished",
    "la risoluzione della Spell deve verificare subito l'esaurimento di entrambi i mazzi");
  assert.equal(state.phase, "finished");
  assert.equal(state.finishReason, "deck_exhaustion");
  assert.equal(state.winnerId, null);
  assertStateIntegrity(state, "main spell and Ivan Nosferatu deck exhaustion");
});

test("una Spell restituita in fondo al mazzo non provoca una falsa fine partita", () => {
  let state = keepAllMulligans(createSimulationFixture(130004));
  const playerId = state.activePlayerId;
  const opponentId = state.players.find(player => player.id !== playerId).id;
  const player = playerOf(state, playerId);
  const opponent = playerOf(state, opponentId);

  const takeFromZones = (owner, predicate) => {
    for (const zone of ["hand", "deck", "graveyard"]) {
      const index = owner[zone].findIndex(predicate);
      if (index >= 0) return owner[zone].splice(index, 1)[0];
    }
    assert.fail("Carta di prova non trovata nelle zone di " + owner.id);
  };

  const spell = takeFromZones(player, card => card.game_type === "spell");
  spell.name = "Salva anche me, Chef";
  spell.effect_id = "salva_anche_me_chef_recover_character";
  spell.aura_cost = 0;
  player.hand.push(spell);

  const recoveredCharacter = takeFromZones(player, card => card.game_type === "troop");
  player.graveyard.push(recoveredCharacter);
  player.graveyard.push(...player.deck.splice(0));
  opponent.graveyard.push(...opponent.deck.splice(0));

  state = playSpell(state, playerId, spell.instanceId, {
    graveyardInstanceId: recoveredCharacter.instanceId
  });

  const afterPlayer = playerOf(state, playerId);
  assert.equal(state.status, "active",
    "il controllo di esaurimento deve avvenire dopo il ritorno della Spell nel mazzo");
  assert.equal(state.phase, "main");
  assert.equal(state.finishReason, null);
  assert.equal(afterPlayer.deck.length, 1);
  assert.ok(afterPlayer.deck.some(card => card.instanceId === spell.instanceId),
    "la Spell deve essere rimessa in fondo al mazzo");
  assert.ok(afterPlayer.hand.some(card => card.instanceId === recoveredCharacter.instanceId),
    "il personaggio recuperato deve arrivare in mano");
  assertStateIntegrity(state, "Spell restituita al mazzo dopo la risoluzione");
});

test("duemilacinquecento partite simulate con catene di Spell e trigger casuali mantengono lo stato coerente", () => {
  for (let seed = 1; seed <= 2500; seed += 1) {
    const state = simulateMatch(seed * 7919);
    assert.equal(state.status, "finished");
    assertStateIntegrity(state, "risultato finale seed " + seed);
  }
});


test("altre duemilacinquecento partite simulate mantengono coerenti zone, priorità e conteggio delle carte", () => {
  for (let seed = 2501; seed <= 5000; seed += 1) {
    const state = simulateMatch(seed * 7919);
    assert.equal(state.status, "finished");
    assertStateIntegrity(state, "stress round 5 seed " + seed);
  }
});


test("altre duemilacinquecento partite simulate mantengono coerenti i turni e le evocazioni a inizio turno", () => {
  for (let seed = 5001; seed <= 7500; seed += 1) {
    const state = simulateMatch(seed * 7919);
    assert.equal(state.status, "finished");
    assertStateIntegrity(state, "stress round 6 seed " + seed);
  }
});
