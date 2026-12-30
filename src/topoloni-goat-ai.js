import { predictGoatDeckWinRate, predictGoatStateValue } from "./topoloni-goat-ml.js";
import {
  activateCommanderAbility,
  activateCommanderFieldAbility,
  activateEventAbility,
  activateEventTurnEffect,
  activateTroopAbility,
  beginBattlePhase,
  canTroopAttack,
  commanderEntersField,
  declareAttack,
  endTurn,
  expireTurn,
  finishBattlePhase,
  getEffectiveOmegaValue,
  getSpellActivationTiming,
  passBattlePriority,
  performMulligan,
  resolveInitialCoinToss,
  playBattleSpell,
  playEvent,
  playSpell,
  playTroop,
  resolveBeraKumaGraveyardChoice,
  resolveFinalBattleDiscardChoice,
  resolveGiorgiaDarcoDrawChoice,
  resolveLadyFuriosaDiscardChoice,
  resolveMaiFareArrabbiareLaSposaChoice,
  resolveOmegaTie,
  resolveReStregoneDrawChoice,
  resolveReStregoneRevealChoice,
  resolveScartaLaPrigioneChoice,
  resolveVulloTrumpoChoice
} from "./topoloni-goat-engine.js";

const RARITIES = ["non-dignitosa", "dignitosa", "cmp", "profetica"];
const FAMILY_EVENT_BONUSES = {
  giavengers_own_family_plus_three_omega: ["ste", "chef", "mary"],
  goffis_dynasty_family_bonus_recycle_opponent_grave: ["furiosa", "giorgia", "ivan", "criminal"]
};

const clean = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const typeOf = card => {
  const type = clean(card?.game_type || card?.gameType || card?.topoloni_goat_type || card?.type);
  if (["troop", "truppa"].includes(type)) return "troop";
  if (type === "spell") return "spell";
  if (["event", "evento"].includes(type)) return "event";
  if (type === "commander") return "commander";
  return "";
};
const familyOf = card => clean(card?.character_family ?? card?.characterFamily);
const effectOf = card => String(card?.effect_id || card?.commander_activated_effect_id || card?.commander_field_activated_effect_id || card?.commander_enter_effect_id || card?.commander_passive_effect_id || "");
const textOf = card => clean([
  card?.name, card?.goat_effect_description, card?.description,
  card?.effect_description, card?.ability_description, card?.effect_id,
  card?.commander_activated_effect_id, card?.commander_enter_effect_id
].filter(Boolean).join(" "));
const auraOf = card => Math.max(0, Number(card?.aura_cost ?? card?.auraCost) || 0);
const omegaOf = card => Math.max(0, Number(card?.omega ?? card?.constitution) || 0);
const rarityOf = card => clean(card?.rarity_key ?? card?.rarity);
const cardKey = card => String(card?.id ?? card?.card_id ?? card?.cardId ?? "");
const instanceKey = card => String(card?.instanceId ?? "");
const unique = items => [...new Map((items || []).filter(Boolean).map(item => [instanceKey(item) || cardKey(item), item])).values()];

function effectStrength(card) {
  const text = textOf(card);
  let score = 0;
  if (/distrugg|elimin|annull|nega|rimuov|riduce.*omega/.test(text)) score += 5;
  if (/pesca|draw|recuper|cimitero|graveyard|cerca nel mazzo/.test(text)) score += 4;
  if (/omega|potenzi|bonus|aumenta|incrementa/.test(text)) score += 3;
  if (/scud|attacc|attacco aggiuntivo|aura/.test(text)) score += 2;
  if (/rivela|rimescol|fondo del mazzo/.test(text)) score += 1;
  if (/una volta per turno/.test(text)) score += 0.5;
  return score;
}

function troopStrength(card) {
  const cost = auraOf(card);
  const omega = omegaOf(card);
  const rarity = RARITIES.indexOf(rarityOf(card));
  return omega * 2.1 - cost * 1.65 + Math.max(0, rarity) * 0.25 + effectStrength(card) * 0.75;
}

function supportCardStrength(card, families, troopTags) {
  const text = textOf(card);
  const effect = effectOf(card);
  let score = effectStrength(card) * 1.25 - auraOf(card) * 0.45;
  for (const family of families) {
    if (family && (text.includes(family) || effect.includes(family))) score += 5;
  }
  for (const [effectId, preferred] of Object.entries(FAMILY_EVENT_BONUSES)) {
    if (effect === effectId) score += preferred.some(family => families.has(family)) ? 15 : -1;
  }
  const keywords = [
    ["graveyard", /cimitero|graveyard/],
    ["draw", /pesca|pescare|draw/],
    ["buff", /omega|potenzi|bonus|aumenta/],
    ["control", /distrugg|annull|nega|riduce|impedisce/],
    ["attack", /attacc|attacco/],
    ["aura", /aura/],
    ["spell", /spell/]
  ];
  for (const [tag, pattern] of keywords) {
    if (troopTags.has(tag) && pattern.test(text)) score += 1.5;
  }
  if (typeOf(card) === "event") score += 0.25;
  return score;
}

function commanderStrength(card, families, troopTags) {
  const text = textOf(card);
  const effect = effectOf(card);
  let score = effectStrength(card) + 2;
  for (const family of families) {
    if (text.includes(family) || effect.includes(family)) score += 5;
  }
  if (effect.includes("el_pharaon_team_omega")) score += 10;
  if (effect.includes("criminal_dux") && [...families].some(f => ["ferdi", "iaio", "bisio", "samu"].includes(f))) score += 4;
  if (effect.includes("lady_furiosa") && troopTags.has("control")) score += 5;
  if (effect.includes("bera_e_kuma") && troopTags.has("graveyard")) score += 4;
  return score;
}

function chooseFamilyQuartet(cards) {
  const byRarity = new Map(cards.map(card => [rarityOf(card), card]));
  if (RARITIES.every(rarity => byRarity.has(rarity))) {
    return RARITIES.map(rarity => byRarity.get(rarity));
  }
  return [...cards]
    .sort((a, b) => troopStrength(b) - troopStrength(a))
    .slice(0, 4);
}

function getFamilyQuartets(troops) {
  const grouped = new Map();
  for (const card of troops) {
    const family = familyOf(card);
    if (!family) continue;
    if (!grouped.has(family)) grouped.set(family, []);
    grouped.get(family).push(card);
  }
  return [...grouped.entries()]
    .map(([family, cards]) => ({ family, cards: chooseFamilyQuartet(cards) }))
    .filter(group => group.cards.length >= 4);
}

function troopDeckForFamilies(familyGroups) {
  const chosen = familyGroups.flatMap(group => group.cards.slice(0, 4));
  if (chosen.length >= 12) return chosen.slice(0, 12);
  return chosen;
}

function comboScore(groups, spells, events, commanders) {
  const families = new Set(groups.map(group => group.family));
  const troops = troopDeckForFamilies(groups);
  const troopTags = new Set();
  for (const card of troops) {
    const text = textOf(card);
    if (/cimitero|graveyard|recuper/.test(text)) troopTags.add("graveyard");
    if (/pesca|draw/.test(text)) troopTags.add("draw");
    if (/omega|potenzi|bonus/.test(text)) troopTags.add("buff");
    if (/distrugg|annull|nega/.test(text)) troopTags.add("control");
    if (/attacc/.test(text)) troopTags.add("attack");
    if (/aura/.test(text)) troopTags.add("aura");
    if (/spell/.test(text)) troopTags.add("spell");
  }
  const selectedSpells = [...spells]
    .sort((a, b) => supportCardStrength(b, families, troopTags) - supportCardStrength(a, families, troopTags))
    .slice(0, 5);
  const selectedEvents = [...events]
    .sort((a, b) => supportCardStrength(b, families, troopTags) - supportCardStrength(a, families, troopTags))
    .slice(0, 3);
  const selectedCommander = [...commanders]
    .sort((a, b) => commanderStrength(b, families, troopTags) - commanderStrength(a, families, troopTags))[0] || null;
  const total = troops.reduce((sum, card) => sum + troopStrength(card), 0)
    + selectedSpells.reduce((sum, card) => sum + supportCardStrength(card, families, troopTags), 0)
    + selectedEvents.reduce((sum, card) => sum + supportCardStrength(card, families, troopTags), 0)
    + (selectedCommander ? commanderStrength(selectedCommander, families, troopTags) : 0);
  return { total, families, troops, spells: selectedSpells, events: selectedEvents, commander: selectedCommander, troopTags };
}

export function buildSynergyDeck(catalog = [], commanderGallery = [], options = {}) {
  const playable = unique(catalog).filter(card => typeOf(card));
  const troops = playable.filter(card => typeOf(card) === "troop");
  const spells = playable.filter(card => typeOf(card) === "spell" && effectOf(card));
  const events = playable.filter(card => typeOf(card) === "event" && effectOf(card));
  let commanders = unique([...commanderGallery.filter(card => typeOf(card) === "commander"), ...playable.filter(card => typeOf(card) === "commander")]);
  if (options.commanderId) commanders = commanders.filter(card => cardKey(card) === String(options.commanderId));
  if (troops.length < 12 || spells.length < 5 || events.length < 3 || !commanders.length) {
    throw new Error("Il catalogo giocabile non contiene abbastanza carte per creare un mazzo CPU completo (12 Truppe, 5 Spell, 3 Eventi e 1 Commander).");
  }
  const quartets = getFamilyQuartets(troops);
  const candidates = [];
  if (quartets.length >= 3) {
    for (let a = 0; a < quartets.length - 2; a += 1) {
      for (let b = a + 1; b < quartets.length - 1; b += 1) {
        for (let c = b + 1; c < quartets.length; c += 1) candidates.push(comboScore([quartets[a], quartets[b], quartets[c]], spells, events, commanders));
      }
    }
  }
  let best = null;
  let selectedMlWinRate = null;
  if (candidates.length) {
    if (Number.isInteger(options.candidateIndex)) {
      candidates.sort((a, b) => b.total - a.total);
      const candidateIndex = ((options.candidateIndex % candidates.length) + candidates.length) % candidates.length;
      best = candidates[candidateIndex];
    } else {
      const ranked = candidates.map(candidate => {
        const deck = { cards: [...candidate.troops, ...candidate.spells, ...candidate.events].map(card => ({ card_id: cardKey(card), quantity: 1 })), commander_card_id: cardKey(candidate.commander) };
        const mlWinRate = options.disableMachineLearning
          ? null
          : options.mlModel === undefined
            ? predictGoatDeckWinRate(deck, playable)
            : predictGoatDeckWinRate(deck, playable, options.mlModel);
        return { candidate, mlWinRate, combinedScore: candidate.total + (mlWinRate == null ? 0 : (mlWinRate - 0.5) * 22) };
      }).sort((a, b) => b.combinedScore - a.combinedScore);
      best = ranked[0].candidate;
      selectedMlWinRate = ranked[0].mlWinRate;
    }
  }
  if (!best) {
    const pickedTroops = [...troops].sort((a, b) => troopStrength(b) - troopStrength(a)).slice(0, 12);
    const families = new Set(pickedTroops.map(familyOf).filter(Boolean));
    const tags = new Set();
    pickedTroops.forEach(card => {
      const text = textOf(card);
      if (/cimitero|graveyard|recuper/.test(text)) tags.add("graveyard");
      if (/pesca|draw/.test(text)) tags.add("draw");
      if (/omega|potenzi|bonus/.test(text)) tags.add("buff");
      if (/distrugg|annull|nega/.test(text)) tags.add("control");
    });
    const pickedSpells = [...spells].sort((a, b) => supportCardStrength(b, families, tags) - supportCardStrength(a, families, tags)).slice(0, 5);
    const pickedEvents = [...events].sort((a, b) => supportCardStrength(b, families, tags) - supportCardStrength(a, families, tags)).slice(0, 3);
    const commander = [...commanders].sort((a, b) => commanderStrength(b, families, tags) - commanderStrength(a, families, tags))[0];
    best = { troops: pickedTroops, spells: pickedSpells, events: pickedEvents, commander, families, total: 0 };
  }
  if (best.troops.length !== 12 || best.spells.length !== 5 || best.events.length !== 3 || !best.commander) {
    throw new Error("The deck builder did not produce a valid composition.");
  }
  const deckCards = [...best.troops, ...best.spells, ...best.events].map(card => ({ card_id: cardKey(card), quantity: 1 }));
  const familiesLabel = [...best.families].map(family => family[0]?.toUpperCase() + family.slice(1)).join(" · ");
  if (selectedMlWinRate == null && !options.disableMachineLearning) {
    selectedMlWinRate = options.mlModel === undefined
      ? predictGoatDeckWinRate({ cards: deckCards, commander_card_id: cardKey(best.commander) }, playable)
      : predictGoatDeckWinRate({ cards: deckCards, commander_card_id: cardKey(best.commander) }, playable, options.mlModel);
  }
  return {
    id: "cpu-synergy-deck",
    name: "CPU · " + (familiesLabel || "Strategia sinergica"),
    commander_card_id: cardKey(best.commander),
    cards: deckCards,
    summary: {
      families: [...best.families],
      commanderName: best.commander.name || "Commander CPU",
      synergyScore: Math.round(best.total * 10) / 10,
      machineLearning: selectedMlWinRate == null ? "heuristic" : "hybrid",
      estimatedWinRate: selectedMlWinRate == null ? null : Math.round(selectedMlWinRate * 1000) / 10
    }
  };
}
function getPlayer(state, playerId) {
  return state?.players?.find(player => player.id === playerId) || null;
}
function otherPlayerId(state, playerId) {
  return state?.players?.find(player => player.id !== playerId)?.id || null;
}
function fieldCards(player) {
  if (!player) return [];
  return unique([
    ...(player.troops || []).filter(Boolean),
    ...(player.commander?.zone === "field" ? [player.commander.card] : [])
  ]);
}
function handCardValue(card) {
  const type = typeOf(card);
  const base = type === "troop" ? troopStrength(card) : effectStrength(card) * 1.25 - auraOf(card);
  return base + (type === "troop" && rarityOf(card) === "profetica" ? 1 : 0);
}
function weakestHandCard(player) {
  return [...(player?.hand || [])].sort((a, b) => handCardValue(a) - handCardValue(b))[0] || null;
}
function bestGraveyardCard(player, predicate = () => true) {
  return [...(player?.graveyard || [])].filter(predicate)
    .sort((a, b) => handCardValue(a) - handCardValue(b))[0] || null;
}
function strongestFieldCard(player) {
  return fieldCards(player).sort((a, b) => omegaOf(b) - omegaOf(a))[0] || null;
}
function weakestFieldCard(player) {
  return fieldCards(player).sort((a, b) => omegaOf(a) - omegaOf(b))[0] || null;
}
function handIds(player, count = 2, excludedInstanceId = "") {
  return [...(player?.hand || [])]
    .filter(card => instanceKey(card) !== excludedInstanceId)
    .sort((a, b) => handCardValue(a) - handCardValue(b))
    .slice(0, count)
    .map(instanceKey);
}
function charCard(card) {
  return typeOf(card) === "troop";
}
function optionsForTroopEntry(card, state, playerId, opponentId) {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, opponentId);
  const hand = player?.hand || [];
  const grave = player?.graveyard || [];
  const ownField = fieldCards(player);
  const enemyField = fieldCards(opponent);
  const effect = effectOf(card);
  const lowHand = [...hand].filter(item => instanceKey(item) !== instanceKey(card)).sort((a, b) => handCardValue(a) - handCardValue(b))[0] || null;
  const lowChar = bestGraveyardCard(player, charCard);
  const lowSpell = bestGraveyardCard(player, item => typeOf(item) === "spell");
  const lowEvent = bestGraveyardCard(player, item => typeOf(item) === "event");
  const options = [{}];
  const add = value => { if (value && Object.keys(value).length) options.push(value); };
  if (rarityOf(card) === "profetica") {
    const family = familyOf(card);
    const recycleCandidates = unique([...hand, ...ownField, ...grave])
      .filter(item => item.instanceId !== card.instanceId && typeOf(item) === "troop" && familyOf(item) === family)
      .sort((a, b) => handCardValue(a) - handCardValue(b))
      .slice(0, 2);
    if (recycleCandidates.length === 2) add({ returnInstanceIds: recycleCandidates.map(instanceKey) });
  }

  if (effect === "lady_furiosa_shuffle_draw" && lowHand) add({ handRecycleInstanceId: instanceKey(lowHand) });
  if (effect === "future_bera_recover_spell" && lowSpell) add({ graveyardSpellInstanceId: instanceKey(lowSpell) });
  if (effect === "iaio_ai_master_replace_event" && lowEvent) add({ graveyardEventInstanceId: instanceKey(lowEvent) });
  if (effect === "ferdi_parigino_fetch_marta_opponent_topdeck" && opponent?.deck?.length) add({ opponentTopDeckInstanceId: instanceKey(opponent.deck[0]) });
  if (effect === "gabray_punk_rocker_recover_event_bottom_hand" && lowEvent && lowHand) add({ graveyardEventInstanceId: instanceKey(lowEvent), bottomHandInstanceId: instanceKey(lowHand) });
  if (effect === "lara_croft_furiosa_recover_spell_event") {
    const recoverable = bestGraveyardCard(player, item => ["spell", "event"].includes(typeOf(item)));
    if (recoverable && lowHand) add({ graveyardCardInstanceId: instanceKey(recoverable), bottomHandInstanceId: instanceKey(lowHand) });
  }
  if (effect === "vullo_myers_discard_destroy_cmp_or_lower" && lowHand && enemyField.length) {
    const eligibleTarget = (opponent?.troops || []).filter(item => item && ["cmp", "dignitosa", "non-dignitosa"].includes(rarityOf(item))).sort((a, b) => omegaOf(b) - omegaOf(a))[0];
    if (eligibleTarget) add({ discardInstanceId: instanceKey(lowHand), targetTroopInstanceId: instanceKey(eligibleTarget) });
  }
  if (effect === "mary_holmes_shuffle_hand_draw_plus_one") add({ shuffleHandInstanceIds: handIds(player, 2, instanceKey(card)) });
  if (effect === "indiana_iaio_topdeck_both_draw" && lowHand) add({ topDeckHandInstanceId: instanceKey(lowHand) });
  if (effect === "bera_alien_surgeon_recover_character_bottom_hand" && lowChar && lowHand) add({ graveyardCharacterInstanceId: instanceKey(lowChar), bottomHandInstanceId: instanceKey(lowHand) });
  if (effect === "chef_a_funghi_d4_draw_two_bottom_one" && lowHand) add({ bottomHandInstanceId: instanceKey(lowHand) });
  if (effect === "giorgia_ballerina_bottom_event_draw" && lowEvent && lowHand) add({ graveyardEventInstanceId: instanceKey(lowEvent), bottomHandInstanceId: instanceKey(lowHand) });
  if (effect === "samu_afrikaans_recover_prison_event" && lowEvent) add({ graveyardEventInstanceId: instanceKey(lowEvent) });
  if (effect === "pisellone_pit_enter_reduce_enemy_omega" && enemyField.length) add({ targetTroopInstanceId: instanceKey(strongestFieldCard(opponent)) });
  if (effect === "ivan_elder_lord_enter_reduce_enemy_omega" && enemyField.length) add({ targetTroopInstanceId: instanceKey(strongestFieldCard(opponent)) });
  if (effect === "josh_fresco_di_zona_coin_destroy_field_card" && (enemyField.length || ownField.length)) add({ targetTroopInstanceId: instanceKey(strongestFieldCard(opponent) || strongestFieldCard(player)) });
  if (effect === "bisio_gang_summon_bisiorezza_bonus" && hand.some(item => /bisiorezza/i.test(item.name || ""))) {
    const target = hand.find(item => /bisiorezza/i.test(item.name || ""));
    add({ bisiorezzaInstanceId: instanceKey(target), bisiorezzaSlotIndex: player.troops.findIndex(item => !item) });
  }
  if (effect === "mary_rabbits_before_ko_topdeck_character_draw") {
    const target = (player.deck || []).find(item => typeOf(item) === "troop");
    if (target) add({ deckCharacterInstanceId: instanceKey(target) });
  }
  if (effect === "kuma_teddy_bear_pay_aura_summon_grave" && lowChar) add({ graveyardCharacterInstanceId: instanceKey(lowChar) });
  if (effect === "marchetts_mathemathician_d4_omega_draw_four" && lowHand) add({ bottomHandInstanceId: instanceKey(lowHand) });

  return options;
}

function optionsForSpell(card, state, playerId, opponentId, battle = false) {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, opponentId);
  const grave = player?.graveyard || [];
  const characters = (player?.hand || []).filter(charCard);
  const ownTroops = fieldCards(player).filter(item => typeOf(item) === "troop");
  const enemyTroops = fieldCards(opponent).filter(item => typeOf(item) === "troop");
  const effect = effectOf(card);
  if (effect === "salva_anche_me_chef_recover_character") {
    return grave.filter(charCard).map(item => ({ graveyardInstanceId: instanceKey(item) }));
  }
  if (effect === "my_secret_part_2_recycle_cancel_attack_mill") {
    return grave.map(item => ({ graveyardInstanceId: instanceKey(item) }));
  }
  if (effect === "ti_presto_5_euro_reveal_omega_and_extra_attack" || effect === "my_secret_reveal_character_reduce_attacker_omega") {
    return characters.map(item => ({ revealCharacterInstanceId: instanceKey(item) }));
  }
  if (effect === "l_ascensione_graveyard_shuffle_combat_omega") {
    const selected = grave.slice(0, 3);
    return [{ graveyardInstanceIds: selected.map(instanceKey) }];
  }
  if (effect === "possessione_mill_reduce_enemy_omega") return [{ millCount: Math.min(3, player?.deck?.length || 0) }];
  if (effect === "becoming_holmes_search_same_character_on_troop_destroy") {
    const reveal = characters[0];
    const found = (player?.deck || []).find(item => typeOf(item) === "troop" && ["cmp", "profetica"].includes(rarityOf(item)));
    const bottom = weakestHandCard(player);
    return reveal && found && bottom ? [{
      revealCharacterInstanceId: instanceKey(reveal),
      deckCardInstanceId: instanceKey(found),
      bottomHandInstanceId: instanceKey(bottom)
    }] : [{}];
  }
  if (["furiosa_e_nei_guai_negate_attack_reduce_omega", "guardare_ma_non_toccare_reveal_negate_attack",
    "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy", "final_battle_coin_combat_buff_or_discard",
    "you_are_next_goat_roll_extra_attack", "who_is_she_shields_attack_omega",
    "i_am_the_blade_destroy_defender_draw", "mary_holmes_vs_swap_combat_omega",
    "non_si_molla_battle_revenge_coin", "giavengers_own_family_plus_three_omega"].includes(effect)) return [{}];
  if (effect === "my_secret_reveal_character_reduce_attacker_omega") return characters.map(item => ({ revealCharacterInstanceId: instanceKey(item) }));
  if (battle && enemyTroops.length && !ownTroops.length) return [{}];
  return [{}];
}

function commanderEnterOptions(state, playerId) {
  const player = getPlayer(state, playerId);
  const effect = String(player?.commander?.card?.commander_enter_effect_id || effectOf(player?.commander?.card));
  if (effect === "re_stregone_recover_event_from_graveyard") {
    const event = bestGraveyardCard(player, item => typeOf(item) === "event");
    return event ? [{ graveyardEventInstanceId: instanceKey(event) }] : [{}];
  }
  return [{}];
}

function optionsForCommander(card, state, playerId, opponentId, kind = "commander") {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, opponentId);
  const effect = String(kind === "field" ? (card?.commander_field_activated_effect_id || "") : (card?.commander_activated_effect_id || card?.effect_id || ""));
  const lowHand = weakestHandCard(player);
  const lowGrave = bestGraveyardCard(player);
  const lowSpell = bestGraveyardCard(player, item => typeOf(item) === "spell");
  const target = strongestFieldCard(opponent);
  if (effect === "el_pharaon_recycle_grave_gain_aura" && lowGrave) return [{ graveyardInstanceId: instanceKey(lowGrave) }];
  if (effect === "bera_e_kuma_bottom_up_to_two_draw_same") return [{ handInstanceIds: handIds(player, 2) }];
  if (effect === "criminal_dux_discard_team_buff" && lowHand) return [{ discardInstanceId: instanceKey(lowHand) }];
  if (effect === "stefano_montezuma_pay_aura_draw_bottom" && lowHand) return [{ bottomHandInstanceId: instanceKey(lowHand) }];
  if (effect === "lady_furiosa_commander_discard_pressure" && lowHand) return [{ discardInstanceId: instanceKey(lowHand) }];
  if (effect === "iaio_e_bisio_hand_bottom_team_omega") return [{ handInstanceIds: handIds(player, 2) }];
  if (effect === "ivan_kira_pay_two_delayed_destroy" && target) return [{ targetTroopInstanceId: instanceKey(target) }];
  if (effect === "lady_furiosa_commander_recover_spell_mill" && lowSpell) return [{ graveyardSpellInstanceId: instanceKey(lowSpell) }];
  if (effect === "giorgia_darco_destroy_event_gain_omega") return [{}];
  if (effect === "vullo_trumpo_pay_aura_mill_opponent") return [{}];
  if (effect === "bera_e_kuma_bottom_up_to_two_draw_same") return [{ handInstanceIds: [] }];
  return [{}];
}

function eventOptions(card, state, playerId, opponentId) {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, opponentId);
  const effect = effectOf(card);
  const lowHand = weakestHandCard(player);
  const lowGrave = bestGraveyardCard(player);
  const lowCharacter = bestGraveyardCard(player, charCard);
  const lowEvent = bestGraveyardCard(player, item => typeOf(item) === "event");
  const ownTroop = weakestFieldCard(player);
  const targetTroop = strongestFieldCard(opponent);
  if (effect === "my_secret_graveyard_bottom_buff_troop" && lowGrave && ownTroop) return [{ graveyardInstanceId: instanceKey(lowGrave), targetTroopInstanceId: instanceKey(ownTroop) }];
  if (effect === "furiosa_bounce_team_omega_debuff" && ownTroop) return [{ troopInstanceId: instanceKey(ownTroop) }];
  if (effect === "salva_anche_me_chef_spend_two_aura_recover_character" && lowCharacter) return [{ graveyardCharacterInstanceId: instanceKey(lowCharacter) }];
  if (effect === "becoming_holmes_reveal_search_cmp_prophetic_bottom") {
    const reveal = (player?.hand || []).find(item => typeOf(item) === "troop" && ["dignitosa", "non-dignitosa"].includes(rarityOf(item)));
    const found = (player?.deck || []).find(item => typeOf(item) === "troop" && ["cmp", "profetica"].includes(rarityOf(item)));
    if (reveal && found && lowHand) return [{ revealCharacterInstanceId: instanceKey(reveal), deckCardInstanceId: instanceKey(found), bottomHandInstanceId: instanceKey(lowHand) }];
  }
  if (effect === "mai_far_arrabbiare_la_sposa_three_activations" && lowHand && targetTroop) return [{ discardInstanceId: instanceKey(lowHand), targetTroopInstanceId: instanceKey(targetTroop) }];
  if (effect === "final_battle_search_prophetic_then_bottom") {
    const found = (player?.deck || []).find(item => rarityOf(item) === "profetica");
    if (found && lowHand) return [{ deckCardInstanceId: instanceKey(found), bottomHandInstanceId: instanceKey(lowHand) }];
  }
  if (effect === "ci_rivedremo_put_bottom_recover_character" && lowHand && lowCharacter) return [{ bottomHandInstanceId: instanceKey(lowHand), graveyardCharacterInstanceId: instanceKey(lowCharacter) }];
  if (effect === "momento_game_spend_aura_extra_attack" && ownTroop) return [{ troopInstanceId: instanceKey(ownTroop) }];
  if (effect === "goffis_dynasty_family_bonus_recycle_opponent_grave" && opponent?.graveyard?.length) return [{ opponentGraveyardInstanceId: instanceKey(opponent.graveyard[0]) }];
  if (effect === "giavengers_family_omega_graveyard_cycle" && lowGrave && lowHand) return [{ graveyardInstanceId: instanceKey(lowGrave), discardInstanceId: instanceKey(lowHand) }];
  return [{}];
}

function stateScore(state, cpuId, humanId, mlModel) {
  if (state?.status === "finished") {
    return state.winnerId === cpuId ? 100000 : state.winnerId === humanId ? -100000 : 0;
  }
  const cpu = getPlayer(state, cpuId);
  const human = getPlayer(state, humanId);
  if (!cpu || !human) return -Infinity;
  let score = (Number(cpu.shields || 0) - Number(human.shields || 0)) * 155;
  const addField = (player, sign) => {
    for (const card of fieldCards(player)) {
      let omega = omegaOf(card);
      try { omega = getEffectiveOmegaValue(state, player.id, card); } catch {}
      score += sign * (6 + omega * 1.8 + effectStrength(card) * 0.4);
    }
  };
  addField(cpu, 1);
  addField(human, -1);
  score += ((cpu.hand?.length || 0) - (human.hand?.length || 0)) * 3.1;
  score += ((cpu.deck?.length || 0) - (human.deck?.length || 0)) * 0.25;
  score += ((Number(cpu.aura) || 0) - (Number(human.aura) || 0)) * 1.25;
  score += ((Number(cpu.auraTapped) || 0) - (Number(human.auraTapped) || 0)) * 0.35;
  if (state.eventZone?.card) {
    const eventScore = 4 + effectStrength(state.eventZone.card) * 0.4;
    score += state.eventZone.controllerId === cpuId ? eventScore : -eventScore;
  }
  if (cpu.commander?.zone === "commander") score += 1;
  if (human.commander?.zone === "commander") score -= 1;
  const learnedValue = mlModel === undefined
    ? predictGoatStateValue(state, cpuId, humanId)
    : predictGoatStateValue(state, cpuId, humanId, mlModel);
  if (learnedValue != null) score += learnedValue * 60;
  return score;
}

function choosePendingResolution(state, cpuId, humanId) {
  const pending = state.pendingRuleResolution;
  if (!pending || pending.type === "omega_tie") return null;
  const player = getPlayer(state, cpuId);
  const opponent = getPlayer(state, humanId);
  const weak = weakestHandCard(player);
  const weakField = weakestFieldCard(player);
  switch (pending.type) {
    case "scarta_la_prigione_choice":
      if (weak) return resolveScartaLaPrigioneChoice(state, cpuId, { type: "discard", instanceId: instanceKey(weak) });
      if (weakField) return resolveScartaLaPrigioneChoice(state, cpuId, { type: "destroy", instanceId: instanceKey(weakField) });
      return null;
    case "final_battle_discard_choice":
      return weak ? resolveFinalBattleDiscardChoice(state, cpuId, instanceKey(weak)) : null;
    case "lady_furiosa_discard_choice":
      if ((player?.deck?.length || 0) >= 2 && (player?.hand?.length || 0) >= 2) return resolveLadyFuriosaDiscardChoice(state, cpuId, { type: "mill" });
      return weak ? resolveLadyFuriosaDiscardChoice(state, cpuId, { type: "discard", instanceId: instanceKey(weak) }) : resolveLadyFuriosaDiscardChoice(state, cpuId, { type: "mill" });
    case "bera_e_kuma_graveyard_choice": {
      const target = bestGraveyardCard(player);
      return target ? resolveBeraKumaGraveyardChoice(state, cpuId, instanceKey(target)) : null;
    }
    case "giorgia_darco_draw_choice": {
      const revealed = new Set(pending.revealedInstanceIds || []);
      const target = (player?.deck || []).filter(item => revealed.has(item.instanceId)).sort((a, b) => handCardValue(b) - handCardValue(a))[0];
      return target ? resolveGiorgiaDarcoDrawChoice(state, cpuId, instanceKey(target)) : null;
    }
    case "re_stregone_optional_reveal": {
      const drawn = (player?.hand || []).find(item => instanceKey(item) === String(pending.drawnInstanceId || ""));
      return resolveReStregoneRevealChoice(state, cpuId, Boolean(drawn && typeOf(drawn) !== "troop"));
    }
    case "re_stregone_draw_bottom_choice":
      return weak ? resolveReStregoneDrawChoice(state, cpuId, instanceKey(weak)) : null;
    case "vullo_trumpo_choice":
      if (weak && (player?.hand?.length || 0) > 1) return resolveVulloTrumpoChoice(state, cpuId, { type: "discard", instanceId: instanceKey(weak) });
      if (weakField) return resolveVulloTrumpoChoice(state, cpuId, { type: "destroy", instanceId: instanceKey(weakField) });
      return weak ? resolveVulloTrumpoChoice(state, cpuId, { type: "discard", instanceId: instanceKey(weak) }) : null;
    case "mai_fare_arrabbiare_la_sposa_destroy_choice": {
      const target = strongestFieldCard(opponent);
      return target ? resolveMaiFareArrabbiareLaSposaChoice(state, cpuId, instanceKey(target)) : null;
    }
    default:
      return null;
  }
}

function spellCandidateOptions(card, state, playerId, opponentId) {
  const options = optionsForSpell(card, state, playerId, opponentId, true);
  return options.length ? options : [{}];
}

function tryCandidates(state, cpuId, humanId, build, mlModel) {
  const before = stateScore(state, cpuId, humanId, mlModel);
  let best = null;
  let bestLegalCardPlay = null;
  const add = (label, action) => {
    try {
      const next = action();
      if (!next || next === state) return;
      const score = stateScore(next, cpuId, humanId, mlModel);
      const delta = score - before;
      const playBias = label.startsWith("Evoca ") ? 12
        : label.startsWith("Schiera Commander") ? 8
          : label.startsWith("Gioca Spell ") ? 5
            : label.startsWith("Gioca Evento ") ? 3 : 0;
      const decisionScore = delta + playBias;
      if (Number.isFinite(decisionScore) && (!best || decisionScore > best.delta)) {
        best = { label, next, delta: decisionScore };
      }

      // Never pass an entire main phase when a card can legally be played.
      // This fallback is deliberately independent of the value threshold:
      // ML/heuristic scores may undervalue a legal development move, but the
      // CPU must still establish its board and use its available resources.
      const cardPlayRank = label.startsWith("Evoca ") ? 4
        : label.startsWith("Schiera Commander") ? 3
          : label.startsWith("Gioca Spell ") ? 2
            : label.startsWith("Gioca Evento ") ? 1 : 0;
      if (cardPlayRank > 0) {
        const fallbackScore = cardPlayRank * 1000 + Math.max(-100, Math.min(100, decisionScore));
        if (!bestLegalCardPlay || fallbackScore > bestLegalCardPlay.fallbackScore) {
          bestLegalCardPlay = { label, next, delta: decisionScore, fallbackScore };
        }
      }
    } catch {
      // A rejected action is simply not a legal option in this exact board state.
    }
  };
  build(add);
  if (best && best.delta > 0.15) return best;
  return bestLegalCardPlay;
}

function bestAttack(state, cpuId, humanId, mlModel) {
  const cpu = getPlayer(state, cpuId);
  const opponent = getPlayer(state, humanId);
  if (!cpu || !opponent) return null;
  const before = stateScore(state, cpuId, humanId, mlModel);
  let best = null;
  const attackers = (cpu.troops || []).flatMap((troop, slotIndex) => troop ? [{ troop, slotIndex }] : []);
  if (cpu.commander?.zone === "field" && cpu.commander.card
    && !attackers.some(entry => instanceKey(entry.troop) === instanceKey(cpu.commander.card))) {
    attackers.push({ troop: cpu.commander.card, slotIndex: cpu.commander.slotIndex });
  }
  attackers.forEach(({ troop, slotIndex }) => {
    if (!troop || !Number.isInteger(slotIndex) || !canTroopAttack(state, cpuId, troop)) return;
    const targets = (opponent.troops || []).flatMap((card, index) => card ? [{ type: "troop", playerId: humanId, slotIndex: index }] : []);
    if (opponent.commander?.zone === "field" && opponent.commander.card) {
      targets.push({ type: "troop", playerId: humanId, slotIndex: opponent.commander.slotIndex });
    }
    const opponentHasCharacters = (opponent.troops || []).some(Boolean) || opponent.commander?.zone === "field";
    if (!opponentHasCharacters) targets.push({ type: "player", playerId: humanId });
    if (effectOf(troop) === "marchett_nazgull_direct_shields") targets.push({ type: "player", playerId: humanId });
    for (const target of targets) {
      try {
        // Declare the attack, but deliberately leave the response window open:
        // the human defender must be allowed to play a battle Spell or pass.
        const next = declareAttack(state, cpuId, slotIndex, target, {});
        let tacticalValue = 0;
        if (target.type === "player") {
          tacticalValue = Math.min(1, Number(opponent.shields) || 0) * 155;
        } else {
          const defender = (opponent.troops || [])[target.slotIndex]
            || (opponent.commander?.zone === "field" && opponent.commander.slotIndex === target.slotIndex ? opponent.commander.card : null);
          if (!defender) continue;
          let attackerOmega = omegaOf(troop);
          let defenderOmega = omegaOf(defender);
          try { attackerOmega = getEffectiveOmegaValue(state, cpuId, troop); } catch {}
          try { defenderOmega = getEffectiveOmegaValue(state, humanId, defender); } catch {}
          const attackerValue = 6 + attackerOmega * 1.8 + effectStrength(troop) * 0.4;
          const defenderValue = 6 + defenderOmega * 1.8 + effectStrength(defender) * 0.4;
          if (attackerOmega > defenderOmega) tacticalValue = defenderValue;
          else if (attackerOmega < defenderOmega) tacticalValue = -attackerValue;
          else tacticalValue = defenderValue - attackerValue;
        }
        // Account for on-attack triggers (including buffs/cancellations) in addition
        // to the expected combat result. The actual result remains engine-resolved.
        const delta = stateScore(next, cpuId, humanId, mlModel) - before + tacticalValue;
        if (Number.isFinite(delta) && (!best || delta > best.delta)) best = { next, delta };
      } catch {
        // This target is protected or the troop has a special cost the AI cannot currently pay.
      }
    }
  });
  return best && best.delta > 0.05 ? best.next : null;
}
function mulliganStep(state, cpuId) {
  const player = getPlayer(state, cpuId);
  const hand = player?.hand || [];
  const hasAffordableTroop = hand.some(card => typeOf(card) === "troop" && auraOf(card) <= 2);
  const replace = hand
    .filter(card => auraOf(card) > 2 || (typeOf(card) !== "troop" && effectStrength(card) < 2))
    .sort((a, b) => handCardValue(a) - handCardValue(b))
    .slice(0, 2);
  const selected = replace.length ? replace : !hasAffordableTroop
    ? [...hand].sort((a, b) => handCardValue(a) - handCardValue(b)).slice(0, 1)
    : [];
  return performMulligan(state, cpuId, selected.map(instanceKey));
}

export function computerMustAct(state, cpuPlayerId) {
  if (!state || state.status !== "active") return false;
  if (state.pendingRuleResolution) {
    return state.pendingRuleResolution.type === "omega_tie"
      || state.pendingRuleResolution.playerId === cpuPlayerId;
  }
  if (state.phase === "coin_toss") return state.coinToss?.chooserId === cpuPlayerId;
  if (state.phase === "mulligan") return state.mulligan?.playerId === cpuPlayerId;
  if (state.phase === "battle_response") return state.battle?.priorityPlayerId === cpuPlayerId;
  return ["main", "battle"].includes(state.phase) && state.activePlayerId === cpuPlayerId;
}

export function runComputerStep(state, cpuPlayerId, humanPlayerId, options = {}) {
  const mlModel = Object.prototype.hasOwnProperty.call(options, "mlModel") ? options.mlModel : undefined;
  if (!computerMustAct(state, cpuPlayerId)) return null;
  if (state.phase === "coin_toss") {
    return resolveInitialCoinToss(state, cpuPlayerId, Math.random() < 0.5 ? "heads" : "tails");
  }
  if (state.pendingRuleResolution?.type === "omega_tie") return resolveOmegaTie(state);
  if (state.pendingRuleResolution?.playerId === cpuPlayerId) {
    const resolution = choosePendingResolution(state, cpuPlayerId, humanPlayerId);
    if (resolution) return resolution;
    try { return expireTurn(state, cpuPlayerId); } catch { return null; }
  }
  if (state.phase === "mulligan") return mulliganStep(state, cpuPlayerId);

  if (state.phase === "battle_response") {
    const before = stateScore(state, cpuPlayerId, humanPlayerId, mlModel);
    let bestSpell = null;
    const cpu = getPlayer(state, cpuPlayerId);
    (cpu?.hand || []).filter(card => typeOf(card) === "spell" && getSpellActivationTiming(card) === "battle_response").forEach(card => {
      for (const targets of spellCandidateOptions(card, state, cpuPlayerId, humanPlayerId)) {
        try {
          const pending = playBattleSpell(state, cpuPlayerId, instanceKey(card), targets);
          let evaluation = pending;
          if (evaluation.phase === "battle_response" && evaluation.battle?.priorityPlayerId === humanPlayerId) {
            evaluation = passBattlePriority(evaluation, humanPlayerId);
          }
          if (evaluation.phase === "battle_response" && evaluation.battle?.priorityPlayerId === cpuPlayerId) {
            evaluation = passBattlePriority(evaluation, cpuPlayerId);
          }
          const delta = stateScore(evaluation, cpuPlayerId, humanPlayerId, mlModel) - before;
          if (Number.isFinite(delta) && (!bestSpell || delta > bestSpell.delta)) {
            bestSpell = { next: pending, delta };
          }
        } catch {
          // A target or spell condition is not valid in the current response window.
        }
      }
    });
    // Play a response only when its simulated resolution improves the position;
    // the returned state still leaves the human free to answer the spell chain.
    if (bestSpell && bestSpell.delta > 0.15) return bestSpell.next;
    return passBattlePriority(state, cpuPlayerId);
  }

  if (state.phase === "main") {
    const cpu = getPlayer(state, cpuPlayerId);
    const opponentId = humanPlayerId;
    const best = tryCandidates(state, cpuPlayerId, humanPlayerId, add => {
      if (cpu?.commander?.zone === "commander") {
        for (const options of commanderEnterOptions(state, cpuPlayerId)) {
          add("Schiera Commander", () => commanderEntersField(state, cpuPlayerId, options));
        }
      }

      (cpu?.hand || []).filter(card => typeOf(card) === "troop").forEach(card => {
        for (const payment of optionsForTroopEntry(card, state, cpuPlayerId, opponentId)) {
          add("Evoca " + (card.name || "Truppa"), () => playTroop(state, cpuPlayerId, instanceKey(card), null, payment));
        }
      });
      (cpu?.hand || []).filter(card => typeOf(card) === "spell" && getSpellActivationTiming(card) === "main").forEach(card => {
        for (const targets of optionsForSpell(card, state, cpuPlayerId, opponentId)) {
          add("Gioca Spell " + (card.name || ""), () => playSpell(state, cpuPlayerId, instanceKey(card), targets));
        }
      });
      (cpu?.hand || []).filter(card => typeOf(card) === "event").forEach(card => {
        add("Gioca Evento " + (card.name || ""), () => playEvent(state, cpuPlayerId, instanceKey(card)));
      });

      const event = state.eventZone?.card;
      if (event && state.eventZone?.turnPlayerId === cpuPlayerId && state.eventZone?.turnNumber === state.turnNumber) {
        for (const options of eventOptions(event, state, cpuPlayerId, humanPlayerId)) {
          add("Attiva Evento " + (event.name || ""), () => activateEventAbility(state, cpuPlayerId, options));
        }
        if (effectOf(event) === "giavengers_family_omega_graveyard_cycle") {
          const grave = bestGraveyardCard(cpu);
          const discard = weakestHandCard(cpu);
          if (grave && discard) add("Attiva Giavengers", () => activateEventTurnEffect(state, cpuPlayerId, instanceKey(grave), instanceKey(discard)));
        }
      }

      if (cpu?.commander?.card) {
        const card = cpu.commander.card;
        for (const options of optionsForCommander(card, state, cpuPlayerId, humanPlayerId, "commander")) {
          add("Abilità Commander", () => activateCommanderAbility(state, cpuPlayerId, options));
        }
        if (cpu.commander.zone === "field") {
          for (const options of optionsForCommander(card, state, cpuPlayerId, humanPlayerId, "field")) {
            add("Abilità Commander in campo", () => activateCommanderFieldAbility(state, cpuPlayerId, options));
          }
        }
      }
      fieldCards(cpu).filter(card => typeOf(card) === "troop").forEach(card => {
        const effect = effectOf(card);
        let options = [{}];
        if (effect === "enry_goat_graveyard_bottom_omega_three") {
          const grave = bestGraveyardCard(cpu);
          options = grave ? [{ graveyardInstanceId: instanceKey(grave) }] : [];
        } else if (effect === "the_iacker_opponent_top_three_once_turn") {
          const top = (getPlayer(state, humanPlayerId)?.deck || []).slice(0, 3).sort((a, b) => handCardValue(b) - handCardValue(a));
          options = top.length ? [{ orderedInstanceIds: top.map(instanceKey) }] : [];
        }
        for (const option of options) {
          add("Abilità " + (card.name || "Truppa"), () => activateTroopAbility(state, cpuPlayerId, instanceKey(card), option));
        }
      });
    }, mlModel);
    if (best) return best.next;
    return Number(state.mainPhaseNumber) === 1
      ? beginBattlePhase(state, cpuPlayerId)
      : endTurn(state, cpuPlayerId);
  }

  if (state.phase === "battle") {
    const attack = bestAttack(state, cpuPlayerId, humanPlayerId, mlModel);
    return attack || finishBattlePhase(state, cpuPlayerId);
  }
  return null;
}
