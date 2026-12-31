import assert from "node:assert/strict";
import test from "node:test";

import { buildSynergyDeck, runComputerStep } from "../src/topoloni-goat-ai.js";
import { createGameState } from "../src/topoloni-goat-engine.js";

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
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

function makeCatalogue() {
  const troops = [
    ["vullo-re", "Vullo Re dei Giochi", "vullo_re_dei_giochi_summon_vullo_blatta", "vullo"],
    ["vullo-blatta", "Vullo Blatta", "", "vullo"],
    ["gli-intelligenti", "Gli Intelligenti", "gli_intelligenti_three_attacks", "vullo"],
    ["stefano-k", "Stefano K", "stefano_k_d6_enter_destroy_shield_six", "vullo"],
    ["criminal-bombshell", "Criminal Bombshell", "criminal_bombshell_coin_destroy_attack_extra", "criminal"],
    ["pisellone-pit", "Pisellone Pit", "pisellone_pit_enter_reduce_enemy_omega", "criminal"],
    ["marchett-tekken", "Marchett Tekken King", "marchett_tekken_king_d4_attack_omega", "criminal"],
    ["samu-giovediddi", "Samu Giovediddi", "samu_giovediddi_coin_cancel_attack", "criminal"],
    ["giorgia-queen", "Giorgia Queen", "giorgia_queen_attacked_shield_omega", "holmes"],
    ["criminal-pumped", "Criminal Pumped", "criminal_pumped_coin_defender_reduce_attacker", "holmes"],
    ["giorgia-gothic", "Giorgia Gothic Doll", "giorgia_gothic_doll_discard_negate_attack", "holmes"],
    ["ivan-nosferatu", "Ivan Nosferatu", "ivan_nosferatu_draw_on_destroy", "holmes"]
  ].map(([id, name, effect_id, character_family], index) => ({
    id,
    name,
    game_type: "troop",
    rarity_key: "non-dignitosa",
    aura_cost: 2,
    omega: (index % 4) + 1,
    effect_id,
    character_family
  }));

  const spells = [
    ["spell-furiosa", "Furiosa è nei guai!", "furiosa_e_nei_guai_negate_attack_reduce_omega"],
    ["spell-guardare", "Guardare ma non toccare", "guardare_ma_non_toccare_reveal_negate_attack"],
    ["spell-who", "Who is she?", "who_is_she_shields_attack_omega"],
    ["spell-next", "You are next, GOAT", "you_are_next_goat_roll_extra_attack"],
    ["spell-blade", "I Am The Blade", "i_am_the_blade_destroy_defender_draw"]
  ].map(([id, name, effect_id]) => ({
    id, name, game_type: "spell", effect_id, aura_cost: 1
  }));

  const events = [
    ["event-pit", "Pit Niente Criminal Cup", "pit_niente_criminal_cup_no_shield_attacks"],
    ["event-giavengers", "Giavengers", "giavengers_family_omega_graveyard_cycle"],
    ["event-ti-presto", "Ti presto 5 euro", "ti_presto_5_euro_draw_and_dignitosa_cmp_bonus"]
  ].map(([id, name, effect_id]) => ({
    id, name, game_type: "event", effect_id, aura_cost: 0
  }));

  const commanders = [
    {
      id: "commander-dux", name: "Criminal Dux", game_type: "commander",
      rarity_key: "profetica", aura_cost: 6, omega: 5,
      commander_passive_effect_id: "criminal_dux_winning_combat_draw"
    },
    {
      id: "commander-re-stregone", name: "Re Stregone Sburrazio", game_type: "commander",
      rarity_key: "profetica", aura_cost: 6, omega: 5,
      commander_activated_effect_id: "re_stregone_optional_reveal_non_troop_draw",
      commander_enter_effect_id: "re_stregone_recover_event_from_graveyard"
    },
    {
      id: "commander-bera-kuma", name: "Bera e Kuma", game_type: "commander",
      rarity_key: "profetica", aura_cost: 6, omega: 5,
      commander_enter_effect_id: "bera_e_kuma_each_player_bottom_grave"
    },
    {
      id: "commander-lady-furiosa", name: "Lady Furiosa", game_type: "commander",
      rarity_key: "profetica", aura_cost: 6, omega: 5,
      commander_field_activated_effect_id: "lady_furiosa_commander_recover_spell_mill"
    }
  ];
  return { catalogue: [...troops, ...spells, ...events], commanders };
}

function getAllCards(state) {
  const cards = [];
  for (const player of state.players) {
    cards.push(...player.deck, ...player.hand, ...player.graveyard);
    cards.push(...player.troops.filter(Boolean));
    if (player.commander?.zone !== "graveyard" && player.commander?.card) {
      cards.push(player.commander.card);
    }
  }
  if (state.eventZone?.card) cards.push(state.eventZone.card);
  for (const entry of state.battle?.stack || []) {
    if (entry.card) cards.push(entry.card);
  }
  return cards;
}

function assertMatchIntegrity(state, label) {
  assert.ok(["active", "finished"].includes(state.status), label + ": stato non valido");
  assert.equal(state.players.length, 2, label + ": il match deve avere due giocatori");
  assert.ok(state.players.some(player => player.id === state.activePlayerId),
    label + ": giocatore attivo inesistente");

  const ids = new Set();
  for (const card of getAllCards(state)) {
    assert.ok(card.instanceId, label + ": carta senza instanceId");
    assert.ok(!ids.has(card.instanceId), label + ": carta duplicata tra le zone");
    ids.add(card.instanceId);
  }
  assert.equal(ids.size, 42, label + ": il numero totale di carte deve restare 42");

  for (const player of state.players) {
    assert.equal(player.troops.length, 3, label + ": il campo deve avere tre slot");
    assert.ok(Number.isInteger(player.shields) && player.shields >= 0 && player.shields <= 3,
      label + ": scudi fuori dai limiti");
    assert.ok(Number(player.aura) >= 0 && Number(player.auraTapped) >= 0,
      label + ": Aura negativa");
    assert.ok(Number(player.aura) + Number(player.auraTapped) <= 10,
      label + ": superato il limite di Aura");
  }
  if (state.phase === "battle_response") {
    assert.ok(state.battle, label + ": finestra di risposta senza combattimento");
    assert.ok(state.players.some(player => player.id === state.battle.priorityPlayerId),
      label + ": priorità assegnata a un giocatore inesistente");
  }
  if (state.status === "finished") {
    assert.equal(state.phase, "finished", label + ": fase finale non sincronizzata");
    assert.ok(["shields", "deck_exhaustion"].includes(state.finishReason),
      label + ": motivo di fine partita inatteso: " + state.finishReason);
  }
}

function createAiMatch(seed, catalogue, commanders) {
  const firstCommander = commanders[seed % commanders.length];
  const secondCommander = commanders[(seed + 1) % commanders.length];
  const firstDeck = buildSynergyDeck(catalogue, [firstCommander]);
  const secondDeck = buildSynergyDeck(catalogue, [secondCommander]);

  for (const deck of [firstDeck, secondDeck]) {
    assert.equal(deck.cards.length, 20, "il deck builder deve produrre 20 carte");
    assert.equal(deck.cards.filter(entry =>
      catalogue.find(card => card.id === entry.card_id)?.game_type === "troop"
    ).length, 12);
    assert.equal(deck.cards.filter(entry =>
      catalogue.find(card => card.id === entry.card_id)?.game_type === "spell"
    ).length, 5);
    assert.equal(deck.cards.filter(entry =>
      catalogue.find(card => card.id === entry.card_id)?.game_type === "event"
    ).length, 3);
    assert.equal(new Set(deck.cards.map(entry => entry.card_id)).size, 20);
  }

  const cardsById = Object.fromEntries(
    [...catalogue, ...commanders].map(card => [card.id, card])
  );
  const players = [
    { id: "cpu-a", name: "CPU A", deck: firstDeck.cards, commander: firstDeck.commander_card_id },
    { id: "cpu-b", name: "CPU B", deck: secondDeck.cards, commander: secondDeck.commander_card_id }
  ].map(player => ({
    ...player,
    deck: player.deck.map(entry => ({ ...entry })),
    ownedCards: [
      ...player.deck.map(entry => ({ card_id: entry.card_id, quantity: 1 })),
      { card_id: player.commander, quantity: 1 }
    ]
  }));

  return createGameState({
    players,
    cardsById,
    random: seededRandom(seed * 104729)
  });
}

function simulateAiMatch(seed, catalogue, commanders) {
  return withSeed(seed, () => {
    let state = createAiMatch(seed, catalogue, commanders);
    const actors = new Set();
    let actions = 0;

    while (state.status === "active" && actions < 350) {
      const pending = state.pendingRuleResolution;
      const actorId = pending?.type === "omega_tie"
        ? state.activePlayerId
        : pending?.playerId
          || (state.phase === "mulligan" ? state.mulligan?.playerId : null)
          || (state.phase === "battle_response" ? state.battle?.priorityPlayerId : null)
          || state.activePlayerId;
      const opponentId = state.players.find(player => player.id !== actorId)?.id;
      assert.ok(opponentId, "il secondo giocatore deve essere presente");

      const next = runComputerStep(state, actorId, opponentId);
      assert.ok(next, "l'IA deve poter risolvere la propria azione: "
        + JSON.stringify({
          seed, phase: state.phase, status: state.status,
          activePlayerId: state.activePlayerId,
          pendingRuleResolution: state.pendingRuleResolution,
          priorityPlayerId: state.battle?.priorityPlayerId
        }));
      assert.notEqual(next, state, "ogni azione deve produrre un nuovo stato");
      actors.add(actorId);
      state = next;
      actions += 1;

      if (actions % 5 === 0 || state.status === "finished") {
        assertMatchIntegrity(state, "seed " + seed + " azione " + actions);
      }
    }

    assert.equal(state.status, "finished",
      "la partita seed " + seed + " deve terminare entro 350 azioni");
    assert.equal(actors.size, 2, "entrambe le IA devono prendere decisioni");
    assert.ok(state.turnNumber <= 60, "la partita non deve superare 60 turni");
    assertMatchIntegrity(state, "risultato seed " + seed);

    return {
      seed,
      actions,
      turns: state.turnNumber,
      winnerId: state.winnerId,
      winnerCommander: state.players.find(player => player.id === state.winnerId)?.commander?.card?.name || null,
      isDraw: state.winnerId == null,
      finalShields: state.players.map(player => player.shields),
      commanders: state.players.map(player => player.commander?.card?.name || "Commander sconosciuto"),
      finishReason: state.finishReason,
      logEntries: state.log.length
    };
  });
}

test("40 partite complete CPU contro CPU verificano mazzi, regole, stati e condizioni di vittoria", () => {
  const { catalogue, commanders } = makeCatalogue();
  const reports = [];

  // Ten independent seeds for each of the four adjacent Commander pairings.
  const seeds = Array.from({ length: 40 }, (_, index) => 5000 + index);
  for (const seed of seeds) {
    reports.push(simulateAiMatch(seed, catalogue, commanders));
  }

  assert.equal(reports.length, 40);
  assert.equal(new Set(reports.map(report => report.seed)).size, 40);
  assert.ok(new Set(reports.map(report => report.finishReason)).size >= 1);
  assert.ok(reports.every(report =>
    report.actions > 0
      && report.turns >= 1
      && report.logEntries > 0
      && report.commanders.length === 2
      && ["shields", "deck_exhaustion"].includes(report.finishReason)
      && (report.winnerCommander || (
        report.isDraw
        && report.finishReason === "deck_exhaustion"
        && report.finalShields[0] === report.finalShields[1]
      ))
  ));
  assert.ok(reports.some(report => report.finishReason === "shields")
    || reports.some(report => report.finishReason === "deck_exhaustion"));

  const winsByCommander = Object.fromEntries(commanders.map(commander => [
    commander.name,
    reports.filter(report => report.winnerCommander === commander.name).length
  ]));
  const finishReasons = Object.fromEntries(["shields", "deck_exhaustion"].map(reason => [
    reason,
    reports.filter(report => report.finishReason === reason).length
  ]));
  const draws = reports.filter(report => report.isDraw).length;
  const wins = reports.length - draws;
  const pairings = {};
  for (const report of reports) {
    const pairing = report.commanders.join(" vs ");
    pairings[pairing] = (pairings[pairing] || 0) + 1;
  }
  const average = values => Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2));
  console.log("TOPOLONI_GOAT_CPU_SIMULATION_REPORT=" + JSON.stringify({
    matches: reports.length,
    wins,
    draws,
    winsByCommander,
    finishReasons,
    pairings,
    turns: {
      average: average(reports.map(report => report.turns)),
      minimum: Math.min(...reports.map(report => report.turns)),
      maximum: Math.max(...reports.map(report => report.turns))
    },
    actions: {
      average: average(reports.map(report => report.actions)),
      minimum: Math.min(...reports.map(report => report.actions)),
      maximum: Math.max(...reports.map(report => report.actions))
    }
  }));
});
