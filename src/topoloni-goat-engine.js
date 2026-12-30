/**
 * Topoloni Goat - motore di gioco (core).
 *
 * Le funzioni restituiscono un nuovo stato: non mutano lo stato ricevuto.
 * Per usare le carte occorre normalizzare i dati catalogo con:
 * { id, name, game_type: "troop" | "spell" | "event", aura_cost, omega, effect_id }.
 * Il Commander è un parametro separato ed è una Profetica Outnumbered.
 * Le abilità Spell e Commander hanno registri indipendenti.
 */

// Resource model: aura is currently available; auraTapped is spent until the owner's next turn.
// Troops start with one attack per turn; registered effects may explicitly grant additional attacks.
export const GAME_RULES = Object.freeze({
  startingHand: 4,
  mulliganAttempts: 2,
  mulliganMaxCards: 2,
  startingShields: 3,
  auraPerTurn: 2,
  secondPlayerFirstTurnAura: 3,
  maxAura: 10,
  attacksPerTroopPerTurn: 1,
  maxTroops: 3,
  requiredDeckTroops: 12,
  requiredDeckSpells: 5,
  requiredDeckEvents: 3,
  minDeckSize: 20,
  maxDeckSize: 20
});

export class GameRuleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "GameRuleError";
    this.code = code;
  }
}

const SPELL_EFFECTS = new Map();
const COMMANDER_PASSIVE_EFFECTS = new Map();
const COMMANDER_ENTER_EFFECTS = new Map();
const TROOP_SHIELD_DESTROYED_EFFECTS = new Map();
const TROOP_ENTER_EFFECTS = new Map();
const EVENT_EFFECTS = new Map();
const TROOP_ATTACK_EFFECTS = new Map();
const TROOP_DEFENSE_EFFECTS = new Map();
const TROOP_END_TURN_EFFECTS = new Map();
const COMMANDER_ACTIVATED_EFFECTS = new Map();
const COMMANDER_FIELD_ACTIVATED_EFFECTS = new Map();
const TROOP_ACTIVATED_EFFECTS = new Map();
const TROOP_DESTROYED_EFFECTS = new Map();

function fail(code, message) {
  throw new GameRuleError(code, message);
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function cardType(card) {
  const explicit = String(card?.game_type ?? card?.topoloni_goat_type ?? card?.gameType ?? card?.type ?? "").trim().toLowerCase();
  if (explicit === "troop" || explicit === "truppa") return "troop";
  if (explicit === "spell") return "spell";
  if (explicit === "event" || explicit === "evento") return "event";
  if (explicit === "commander") return "commander";
  if (explicit === "excluded") return "excluded";
  if (explicit) return "";
  const rarity = String(card?.rarity_key ?? card?.rarity ?? "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").trim().toLowerCase();
  if (rarity.includes("omega")) return "event";
  if (rarity.includes("forbidden")) return "";
  return rarity ? "troop" : "";
}

// This classification is intentionally scoped to Lesbian Love only.
// Twelve family cards (4 each from Giorgia, Mary and Furiosa) plus the two
// standalone cards Gabray Punk Rocker (#19) and Criminal Bombshell (#71).
const LESBIAN_LOVE_WOMAN_FAMILIES = new Set(["giorgia", "mary", "furiosa"]);
const LESBIAN_LOVE_WOMAN_CARD_NUMBERS = new Set([19, 71]);

export function isWomanTroop(card) {
  if (cardType(card) !== "troop") return false;
  const family = String(card?.character_family ?? card?.characterFamily ?? "").trim().toLowerCase();
  if (LESBIAN_LOVE_WOMAN_FAMILIES.has(family)) return true;
  const publicNumber = Number(card?.public_number ?? card?.publicNumber);
  return Number.isInteger(publicNumber) && LESBIAN_LOVE_WOMAN_CARD_NUMBERS.has(publicNumber);
}

function auraCost(card) {
  const value = Number(card?.aura_cost ?? card?.auraCost);
  if (!Number.isFinite(value) || value < 0) {
    fail("INVALID_AURA_COST", `Costo Aura non valido per "${card?.name || card?.id || "carta"}".`);
  }
  return value;
}

function omegaValue(card) {
  const raw = card?.omega ?? card?.constitution ?? 0;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    fail("INVALID_OMEGA", `Valore Omega/Costituzione non valido per "${card?.name || card?.id || "truppa"}".`);
  }
  return value;
}

function rollDie(sides) {
  return Math.floor(Math.random() * sides) + 1;
}

function flipCoin() {
  return Math.random() < 0.5 ? "testa" : "croce";
}

function characterCards(player) {
  return [
    ...(player.troops || []).filter(Boolean),
    ...(player.commander?.zone === "field" ? [player.commander.card] : [])
  ];
}

function characterCount(player) {
  return characterCards(player).length;
}

function drawCardsMutable(state, playerId, amount = 1, sourceCard = null, phase = "effect") {
  const player = getPlayer(state, playerId);
  const drawn = [];
  for (let index = 0; index < Math.max(0, Number(amount) || 0); index += 1) {
    if (!player.deck.length) break;
    const card = player.deck.shift();
    player.hand.push(card);
    drawn.push(card);
  }
  if (drawn.length) addLog(state, `${player.name} pesca ${drawn.length} carta/e.`, "draw", {
    phase, playerId, cards: drawn, sourceCard
  });
  return drawn;
}

function bottomDeckCard(player, instanceId) {
  const index = player.hand.findIndex(card => card.instanceId === String(instanceId));
  if (index < 0) return null;
  const [card] = player.hand.splice(index, 1);
  player.deck.push(card);
  return card;
}

function resolveAutomaticCommanderDrawMutable(state, playerId) {
  const player = getPlayer(state, playerId);
  const commander = player.commander?.zone === "commander" ? player.commander.card : null;
  const commanderEffectId = String(commander?.commander_activated_effect_id || "");

  if (commanderEffectId === "giorgia_darco_replace_draw_two") {
    const revealed = player.deck.slice(0, 2);
    if (revealed.length === 2) {
      state.pendingRuleResolution = {
        type: "giorgia_darco_draw_choice",
        playerId,
        commanderInstanceId: commander.instanceId,
        revealedInstanceIds: revealed.map(card => card.instanceId)
      };
      addLog(state, "Giorgia D'Arco rivela obbligatoriamente le prime due carte: scegli quale aggiungere alla mano; l'altra sarà messa in fondo al mazzo.", "card_revealed", {
        phase: "draw", playerId, card: commander, cards: revealed
      });
      return true;
    }
    if (revealed.length === 1) {
      const onlyCard = player.deck.shift();
      player.hand.push(onlyCard);
      addLog(state, "Giorgia D'Arco rivela l'ultima carta del mazzo e la aggiunge alla mano: non c'è una seconda carta da mettere in fondo.", "card_revealed", {
        phase: "draw", playerId, card: commander, cards: [onlyCard]
      });
      return false;
    }
    addLog(state, player.name + " salta la pescata di Giorgia D'Arco: il mazzo è vuoto.", "warning", {
      phase: "draw", playerId, card: commander
    });
    return false;
  }

  const drawn = drawCardsMutable(state, playerId, 1, null, "draw");
  if (!drawn.length) {
    addLog(state, player.name + " salta la fase di pescata: il mazzo è vuoto.", "warning", { phase: "draw", playerId });
    return false;
  }

  if (commanderEffectId === "re_stregone_optional_reveal_non_troop_draw") {
    const revealed = drawn[0];
    state.pendingRuleResolution = {
      type: "re_stregone_optional_reveal",
      playerId,
      commanderInstanceId: commander.instanceId,
      drawnInstanceId: revealed.instanceId
    };
    addLog(state, "Il Commander ti permette di rivelare facoltativamente la carta appena pescata.", "effect", {
      phase: "draw", playerId, card: commander
    });
    return true;
  }

  return false;
}

function addOmegaMutable(card, amount, duration = null) {
  const delta = Number(amount);
  if (!Number.isFinite(delta)) return;
  const current = omegaValue(card);

  if (duration === "turn" || duration === "battle") {
    // Each duration has its own bonus, but both share the same underlying
    // Omega value. This prevents a battle bonus from being captured inside a
    // turn bonus (or vice versa) when the two effects overlap.
    const existingBase = card.turnOmegaBase ?? card.battleOmegaBase;
    const base = existingBase == null ? current : (Number(existingBase) || 0);
    const baseKey = duration === "battle" ? "battleOmegaBase" : "turnOmegaBase";
    const bonusKey = duration === "battle" ? "battleOmegaBonus" : "turnOmegaBonus";
    card[baseKey] = base;
    card[bonusKey] = (Number(card[bonusKey]) || 0) + delta;
    card.omega = Math.max(0, base
      + (Number(card.turnOmegaBonus) || 0)
      + (Number(card.battleOmegaBonus) || 0));
    return;
  }

  // Permanent changes update the shared baseline while temporary bonuses are
  // active, then recalculate the visible Omega from all remaining modifiers.
  const turnActive = card.turnOmegaBase != null;
  const battleActive = card.battleOmegaBase != null;
  if (!turnActive && !battleActive) {
    card.omega = Math.max(0, current + delta);
    return;
  }

  // Keep the internal baseline negative while bonuses are active so a permanent reduction may bring visible Omega to zero.
  const baseline = Number(turnActive ? card.turnOmegaBase : card.battleOmegaBase) + delta;
  if (turnActive) card.turnOmegaBase = baseline;
  if (battleActive) card.battleOmegaBase = baseline;
  card.omega = Math.max(0, baseline
    + (Number(card.turnOmegaBonus) || 0)
    + (Number(card.battleOmegaBonus) || 0));
}

function permanentOmegaBase(card) {
  const turnBase = card.turnOmegaBase;
  const battleBase = card.battleOmegaBase;
  const temporaryBonus = (Number(card.turnOmegaBonus) || 0) + (Number(card.battleOmegaBonus) || 0);
  const storedBase = turnBase != null ? turnBase
    : battleBase != null ? battleBase
      : omegaValue(card) - temporaryBonus;
  return Math.max(0, (Number(storedBase) || 0) - (Number(card.giavengersOmegaBonus) || 0));
}

function setOmegaBaseMutable(card, value) {
  const baseValue = Number(value);
  if (!Number.isFinite(baseValue)) return;
  // Giavengers is a persistent modifier layered over the card's native base.
  // Temporary turn/battle bonuses remain independent and expire as normal.
  const baseline = Math.max(0, baseValue) + (Number(card.giavengersOmegaBonus) || 0);
  if (card.turnOmegaBase != null) card.turnOmegaBase = baseline;
  if (card.battleOmegaBase != null) card.battleOmegaBase = baseline;
  card.omega = Math.max(0, baseline
    + (Number(card.turnOmegaBonus) || 0)
    + (Number(card.battleOmegaBonus) || 0));
}

function setOmegaValueMutable(card, value) {
  const desired = Number(value);
  if (!Number.isFinite(desired)) return;
  const temporaryBonus = (Number(card.turnOmegaBonus) || 0) + (Number(card.battleOmegaBonus) || 0);
  const persistentBonus = Number(card.giavengersOmegaBonus) || 0;
  // Keep each temporary effect attached to its original card while rebasing
  // the underlying value. If the modifiers alone exceed the target, Omega
  // correctly remains clamped at zero rather than creating a negative base.
  setOmegaBaseMutable(card, Math.max(0, desired - temporaryBonus - persistentBonus));
}

function cleanupTemporaryOmega(state, duration) {
  const baseKey = duration === "battle" ? "battleOmegaBase" : "turnOmegaBase";
  const bonusKey = duration === "battle" ? "battleOmegaBonus" : "turnOmegaBonus";
  const otherBaseKey = duration === "battle" ? "turnOmegaBase" : "battleOmegaBase";
  const otherBonusKey = duration === "battle" ? "turnOmegaBonus" : "battleOmegaBonus";
  state.players.forEach(player => {
    // A card can leave the field before the temporary bonus expires.
    const cards = new Set([
      ...(player.troops || []), ...(player.hand || []), ...(player.deck || []),
      ...(player.graveyard || []), player.commander?.card
    ].filter(Boolean));
    cards.forEach(card => {
      if (card[baseKey] == null || card[bonusKey] == null) return;
      const base = Number(card[baseKey]) || 0;
      delete card[baseKey];
      delete card[bonusKey];

      if (card[otherBaseKey] != null) {
        card[otherBaseKey] = base;
        card.omega = Math.max(0, base + (Number(card[otherBonusKey]) || 0));
      } else {
        card.omega = Math.max(0, base);
      }
    });
  });
}

function effectiveOmegaValue(state, playerId, card) {
  let value = omegaValue(card);
  const owner = state.players.find(player => player.id === playerId);
  const opponent = state.players.find(player => player.id !== playerId);
  const id = effectId(card);
  if (id === "josh_osi_graveyard_omega") {
    value += state.players.reduce((sum, player) => sum + (player.graveyard || []).filter(item => isCharacterCard(item)).length, 0);
  }
  if (id === "stefano_bbq_king_graveyard_character_count") {
    value += (opponent?.graveyard || []).filter(isCharacterCard).length;
  }
  if (id === "older_bisio_family_field_grave_omega") {
    value += state.players.reduce((sum, player) =>
      sum + characterCards(player).filter(item => item !== card && String(item.character_family || "") === "Bisio").length
        + (player.graveyard || []).filter(item => String(item.character_family || "") === "Bisio").length, 0);
  }
  if (id === "ivan_giorgia_family_condition_omega") {
    const giorgiaPresent = state.players.some(player =>
      characterCards(player).some(item => String(item.character_family || "") === "Giorgia")
      || (player.graveyard || []).some(item => String(item.character_family || "") === "Giorgia"));
    if (giorgiaPresent) value += 4;
  }
  if (id === "vullo_re_dei_giochi_summon_vullo_blatta"
    && owner?.troops?.some(isVulloBlattaCard)) value += 1;
  if (id === "bisio_gang_summon_bisiorezza_bonus"
    && owner?.troops?.some(item => item && String(item.name || "").trim().toLowerCase() === "bisiorezza")) value += 1;
  if (id === "mary_rabbit_opponent_field_difference_omega" && owner && opponent) {
    value += Math.max(0, characterCount(opponent) - characterCount(owner));
  }
  if (id === "cod_stefano_event_zone_omega" && state.eventZone?.card) value += 2;
  if (state.eventZone?.card) {
    const eventId = effectId(state.eventZone.card);
    const rarity = String(card.rarity_key || "").toLowerCase();
    const family = String(card.character_family || "");
    if (eventId === "ti_presto_5_euro_draw_and_dignitosa_cmp_bonus" && ["dignitosa", "cmp"].includes(rarity)) value += 1;
    if (eventId === "goffis_dynasty_family_bonus_recycle_opponent_grave" && ["Furiosa", "Giorgia", "Ivan", "Criminal"].includes(family)) value += 1;
  }
  if (owner?.commander?.zone === "field"
    && commanderPassiveEffectId(owner.commander.card) === "stefano_montezuma_team_omega"
    && owner.commander.card.instanceId !== card.instanceId
    && (owner.troops || []).some(unit => unit?.instanceId === card.instanceId)) value += 1;
  if (card.commander_passive_effect_id === "ivan_kira_graveyard_omega"
    && owner?.commander?.zone === "field"
    && owner.commander.card?.instanceId === card.instanceId
    && opponent) {
    value += (opponent.graveyard || []).filter(isCharacterCard).length;
  }
  return Math.max(0, value);
}

export function getEffectiveOmegaValue(state, playerId, card) {
  if (!card) return 0;
  if (!state || !playerId) return omegaValue(card);
  return effectiveOmegaValue(state, playerId, card);
}

function getTroopByInstance(player, instanceId) {
  const slot = (player.troops || []).findIndex(card => card?.instanceId === String(instanceId));
  return slot < 0 ? null : { card: player.troops[slot], slotIndex: slot };
}

function destroyTroopByInstance(state, playerId, instanceId, sourceCard = null) {
  const player = getPlayer(state, playerId);
  const found = getTroopByInstance(player, instanceId);
  if (!found) return null;
  return moveTroopToGraveyard(player, found.slotIndex, state, sourceCard);
}

function isCharacterCard(card) {
  return cardType(card) === "troop" || cardType(card) === "commander";
}

function effectId(card) {
  return String(card?.effect_id ?? card?.effectId ?? card?.ability_effect_id ?? "").trim();
}

function isVulloBlattaCard(card) {
  return Boolean(card && cardType(card) === "troop" && (
    effectId(card) === "vullo_blatta_marker"
    || Number(card.public_number) === 90
    || String(card.name || "").trim().toLowerCase() === "vullo blatta"
  ));
}

const SPELL_ACTIVATION_TIMING = new Map([
  ["salva_anche_me_chef_recover_character", "main"],
  ["l_inizio_della_fine_bounce_destroy", "main"],
  ["becoming_holmes_search_same_character_on_troop_destroy", "main"],
  ["lesbian_love_destroy_enemy_troops_if_exactly_two", "main"],
  ["you_are_next_goat_roll_extra_attack", "battle_response"],
  ["furiosa_e_nei_guai_negate_attack_reduce_omega", "battle_response"],
  ["guardare_ma_non_toccare_reveal_negate_attack", "battle_response"],
  ["who_is_she_shields_attack_omega", "battle_response"],
  ["my_secret_reveal_character_reduce_attacker_omega", "battle_response"],
  ["mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy", "battle_response"],
  ["my_secret_part_2_recycle_cancel_attack_mill", "battle_response"],
  ["ti_presto_5_euro_reveal_omega_and_extra_attack", "battle_response"],
  ["giavengers_own_family_plus_three_omega", "main"],
  ["i_am_the_blade_destroy_defender_draw", "battle_response"],
  ["l_ascensione_graveyard_shuffle_combat_omega", "battle_response"],
  ["mary_holmes_vs_swap_combat_omega", "battle_response"],
  ["possessione_mill_reduce_enemy_omega", "battle_response"],
  ["non_si_molla_battle_revenge_coin", "battle_response"],
  ["final_battle_coin_combat_buff_or_discard", "battle_response"]
]);

export function getSpellActivationTiming(card) {
  return SPELL_ACTIVATION_TIMING.get(effectId(card)) || "unavailable";
}

function commanderPassiveEffectId(card) {
  return String(
    card?.commander_passive_effect_id
      ?? card?.passive_effect_id
      ?? card?.commander_abilities?.passive
      ?? ""
  ).trim();
}

function commanderEnterEffectId(card) {
  return String(
    card?.commander_enter_effect_id
      ?? card?.enter_effect_id
      ?? card?.commander_abilities?.on_enter
      ?? ""
  ).trim();
}

function getOtherPlayerId(state, playerId) {
  const other = state.players.find((player) => player.id !== playerId);
  return other?.id ?? null;
}

function getPlayer(state, playerId) {
  const player = state.players.find((item) => item.id === playerId);
  if (!player) fail("PLAYER_NOT_FOUND", "Giocatore non presente nella partita.");
  return player;
}

function firstFreeTroopSlot(player) {
  const commanderSlot = player?.commander?.zone === "field" && Number.isInteger(player.commander.slotIndex)
    ? player.commander.slotIndex
    : -1;
  return (player?.troops || []).findIndex((card, index) => !card && index !== commanderSlot);
}

function ensureActiveGame(state) {
  // Restore a Commander field position in older saved matches.
  (state.players || []).forEach(player => {
    if (player.commander?.zone === "field" && !Number.isInteger(player.commander.slotIndex)) {
      const slot = (player.troops || []).findIndex(card => !card);
      player.commander.slotIndex = slot >= 0 ? slot : null;
    }
  });
  if (state.status !== "active") fail("GAME_OVER", "La partita è già terminata.");
  if (state.pendingRuleResolution) {
    fail("RULE_PENDING", "Prima va definita o risolta la regola ancora in sospeso.");
  }
}

function ensureMainPhase(state, playerId) {
  ensureActiveGame(state);
  if (state.phase !== "main" || state.battle) {
    fail("WRONG_PHASE", "Questa azione è disponibile soltanto durante una delle due fasi principali.");
  }
  if (state.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può agire soltanto il giocatore di turno.");
  }
}

function ensureBattlePhase(state, playerId) {
  ensureActiveGame(state);
  if (state.phase !== "battle" || state.battle) {
    fail("WRONG_PHASE", "Gli attacchi sono disponibili soltanto nella fase battaglia.");
  }
  if (state.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può attaccare soltanto il giocatore di turno.");
  }
}

function findHandCard(player, instanceId) {
  const index = player.hand.findIndex((card) => card.instanceId === instanceId);
  if (index < 0) fail("CARD_NOT_IN_HAND", "La carta scelta non è nella mano del giocatore.");
  return { card: player.hand[index], index };
}

function payAura(player, card) {
  const cost = auraCost(card);
  if (player.aura < cost) {
    fail("NOT_ENOUGH_AURA", `Aura insufficiente: servono ${cost}, disponibili ${player.aura}.`);
  }
  player.aura -= cost;
  player.auraTapped = (Number(player.auraTapped) || 0) + cost;
}

const LOG_PHASE_LABELS = {
  setup: "Preparazione", turn_start: "Inizio turno", resource: "Fase Aura",
  draw: "Fase di pescata", mulligan: "Mulligan iniziale", main: "Fase principale", main_1: "Prima fase principale",
  battle_phase: "Fase battaglia", main_2: "Seconda fase principale",
  battle_response: "Risposta al combattimento", combat: "Combattimento",
  resolution: "Risoluzione", turn_end: "Fine turno",
  result: "Esito della partita", effect: "Risoluzione effetto"
};

function cardLogSnapshot(card) {
  if (!card) return null;
  const description = String(card.goat_effect_description ?? card.effect_description
    ?? card.effect_text ?? card.ability_description ?? card.rules_text
    ?? card.oracle_text ?? card.description ?? "").trim();
  return {
    id: card.cardId ?? card.id ?? null,
    instanceId: card.instanceId ?? null,
    name: card.name ?? "Carta senza nome",
    gameType: card.game_type ?? card.type ?? null,
    publicNumber: card.public_number ?? null,
    rarity_key: card.rarity_key ?? null,
    auraCost: card.aura_cost ?? card.auraCost ?? null,
    omega: card.omega ?? null,
    storagePath: card.storage_path ?? null,
    characterFamily: card.character_family ?? card.characterFamily ?? null,
    description
  };
}

function addLog(state, message, type = "info", metadata = {}) {
  const phase = metadata.phase ?? (type === "result" ? "result" : type === "combat" ? "combat" : state.phase ?? "main");
  const actor = metadata.playerId
    ? state.players?.find((player) => player.id === metadata.playerId)
    : null;
  const entry = {
    id: `${state.turnNumber}-${state.log.length + 1}`,
    turn: state.turnNumber, phase,
    phaseLabel: LOG_PHASE_LABELS[phase] ?? phase,
    type, message, at: new Date().toISOString()
  };
  if (Number.isInteger(metadata.dieRoll)) entry.dieRoll = metadata.dieRoll;
  if (Number.isInteger(metadata.dieSides)) entry.dieSides = metadata.dieSides;
  if (metadata.playerId) entry.playerId = metadata.playerId;
  if (actor?.name) entry.playerName = actor.name;
  if (metadata.card) entry.card = cardLogSnapshot(metadata.card);
  if (metadata.sourceCard) entry.sourceCard = cardLogSnapshot(metadata.sourceCard);
  if (Array.isArray(metadata.cards)) entry.cards = metadata.cards.map(cardLogSnapshot);
  if (metadata.target) entry.target = metadata.target;
  if (metadata.destroyed === true) entry.destroyed = true;
  if (Array.isArray(metadata.destroyedCards)) entry.destroyedCards = metadata.destroyedCards.map(cardLogSnapshot);
  if (metadata.omegaComparison && typeof metadata.omegaComparison === "object") {
    entry.omegaComparison = { ...metadata.omegaComparison };
  }
  state.log.push(entry);
}

export function registerEventEffect(id, handlers = {}) {
  const key = String(id || "").trim();
  if (!key || !handlers || typeof handlers !== "object") {
    fail("INVALID_EVENT_EFFECT_REGISTRATION", "Per registrare un Evento servono un ID e i relativi gestori.");
  }
  EVENT_EFFECTS.set(key, handlers);
  return () => EVENT_EFFECTS.delete(key);
}

function giAvengersEligibleTroop(card) {
  return cardType(card) === "troop"
    && ["Mary", "Chef", "Ste"].includes(String(card?.character_family ?? card?.characterFamily ?? "").trim());
}

function applyGiAvengersBonus(card) {
  if (!giAvengersEligibleTroop(card) || card.giavengersOmegaBonus) return false;
  if (card.omega == null || !Number.isFinite(Number(card.omega))) return false;
  const base = permanentOmegaBase(card);
  card.giavengersOmegaBonus = 1;
  setOmegaBaseMutable(card, base);
  return true;
}

function removeGiAvengersBonus(card) {
  const bonus = Number(card?.giavengersOmegaBonus) || 0;
  if (!bonus) return false;
  const base = permanentOmegaBase(card);
  delete card.giavengersOmegaBonus;
  setOmegaBaseMutable(card, base);
  return true;
}

registerEventEffect("giavengers_family_omega_graveyard_cycle", {
  onEnter: ({ state, eventCard }) => {
    const affected = [];
    state.players.forEach((player) => (player.troops || []).forEach((troop) => {
      if (troop && applyGiAvengersBonus(troop)) affected.push(troop);
    }));
    addLog(state, `Giavengers entra nella Zona Evento: le Truppe Mary, Chef e Ste presenti guadagnano +1 Omega.`, "effect", {
      phase: "effect", playerId: state.eventZone?.controllerId, card: eventCard, cards: affected
    });
  },
  onExit: ({ state, eventCard }) => {
    const affected = [];
    state.players.forEach((player) => {
      const cards = [
        ...(player.troops || []).filter(Boolean),
        ...(player.hand || []),
        ...(player.deck || []),
        ...(player.graveyard || [])
      ];
      if (player.commander?.card) cards.push(player.commander.card);
      cards.forEach(card => {
        if (card && removeGiAvengersBonus(card)) affected.push(card);
      });
    });
    addLog(state, `L'effetto di Giavengers termina: viene rimosso il suo bonus +1 Omega dalle Truppe interessate.`, "effect", {
      phase: "effect", card: eventCard, cards: affected
    });
  },
  onTroopEnter: ({ state, playerId, troop, eventCard }) => {
    if (!applyGiAvengersBonus(troop)) return;
    addLog(state, `${troop.name || "La Truppa"} entra in campo sotto Giavengers e guadagna +1 Omega.`, "effect", {
      phase: "effect", playerId, card: troop, sourceCard: eventCard
    });
  },
  turnAction: "graveyard_recover_then_discard"
});

function destroyEventMutable(state, { playerId = null, sourceCard = null, reason = "destroyed" } = {}) {
  const active = state.eventZone;
  if (!active?.card) return null;
  const handlers = EVENT_EFFECTS.get(effectId(active.card));
  if (handlers?.onExit) handlers.onExit({
    state, eventCard: active.card, playerId, sourceCard, reason,
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
    }
  });
  const ownerId = active.ownerId ?? active.controllerId ?? playerId ?? state.activePlayerId;
  getPlayer(state, ownerId).graveyard.push(active.card);
  state.eventZone = null;
  const reasonLabel = reason === "replaced" ? "viene sostituito" : "viene distrutto";
  addLog(state, `L'Evento ${active.card.name || "in gioco"} ${reasonLabel} e va nel cimitero del proprietario.`, "effect", {
    phase: "effect", playerId, card: active.card, sourceCard,
    destroyed: reason !== "replaced"
  });
  return active.card;
}

function putEventInPlayMutable(state, playerId, eventCard, sourceCard = null) {
  const handlers = EVENT_EFFECTS.get(effectId(eventCard));
  if (!effectId(eventCard) || !handlers) {
    fail("EVENT_EFFECT_NOT_REGISTERED", `L'effetto dell'Evento "${eventCard?.name || eventCard?.id || "senza nome"}" non è registrato. La carta non può sostituire l'Evento attivo.`);
  }
  if (state.eventZone?.card) destroyEventMutable(state, { playerId, sourceCard, reason: "replaced" });
  state.eventZone = {
    card: eventCard,
    ownerId: playerId,
    controllerId: playerId,
    turnEffectUsed: false,
    turnPlayerId: state.activePlayerId,
    turnNumber: state.turnNumber
  };
  addLog(state, `${getPlayer(state, playerId).name} gioca ${eventCard.name || "un Evento"} senza costo Aura: il suo effetto entra nella Zona Evento condivisa.`, "card_played", {
    phase: "main", playerId, card: eventCard, sourceCard
  });
  if (handlers.onEnter) handlers.onEnter({
    state, playerId, eventCard, sourceCard,
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
    }
  });
  return state.eventZone;
}

function applyActiveEventToEnteringTroop(state, playerId, troop) {
  const eventCard = state.eventZone?.card;
  if (!eventCard) return;
  const handlers = EVENT_EFFECTS.get(effectId(eventCard));
  if (handlers?.onTroopEnter) handlers.onTroopEnter({
    state, playerId, troop, eventCard,
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
    }
  });
}

export function destroyEvent(state, { playerId = null, sourceCard = null } = {}) {
  const next = cloneState(state);
  ensureActiveGame(next);
  destroyEventMutable(next, { playerId, sourceCard, reason: "destroyed" });
  return next;
}

function totalAura(player) {
  return Math.max(0, Number(player.aura) || 0) + Math.max(0, Number(player.auraTapped) || 0);
}

function gainAuraMutable(state, targetPlayerId, amount) {
  const value = Number(amount);
  if (!Number.isInteger(value) || value < 0) {
    fail("INVALID_AURA_CHANGE", "La variazione di Aura deve essere un intero non negativo.");
  }

  const player = getPlayer(state, targetPlayerId);
  const before = Math.min(GAME_RULES.maxAura, totalAura(player));
  const gained = Math.max(0, Math.min(GAME_RULES.maxAura, before + value) - before);
  player.aura = Math.max(0, Number(player.aura) || 0) + gained;
  addLog(state, `${player.name} guadagna ${gained} Aura (disponibile: ${player.aura}, tappata: ${Math.max(0, Number(player.auraTapped) || 0)}, totale: ${totalAura(player)}/${GAME_RULES.maxAura}).`, "resource", { phase: "resource", playerId: targetPlayerId });
  return gained;
}

function grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount = 1) {
  const value = Number(amount);
  if (!Number.isInteger(value) || value < 1) {
    fail("INVALID_EXTRA_ATTACK_COUNT", "Il numero di attacchi aggiuntivi deve essere un intero positivo.");
  }
  const player = getPlayer(state, targetPlayerId);
  const troop = (player.troops || []).find((card) => card?.instanceId === String(troopInstanceId))
    || (player.commander?.zone === "field" && player.commander.card?.instanceId === String(troopInstanceId) ? player.commander.card : null);
  if (!troop) fail("EXTRA_ATTACK_TROOP_NOT_FOUND", "Il personaggio scelto per ricevere un attacco aggiuntivo non è sul campo.");
  if (String(targetPlayerId) !== String(state.activePlayerId)) {
    if (!Array.isArray(state.pendingAdditionalAttackGrants)) state.pendingAdditionalAttackGrants = [];
    const pending = state.pendingAdditionalAttackGrants.find(entry =>
      String(entry.playerId) === String(targetPlayerId)
      && String(entry.troopInstanceId) === String(troop.instanceId)
    );
    if (pending) pending.amount = (Number(pending.amount) || 0) + value;
    else state.pendingAdditionalAttackGrants.push({
      playerId: targetPlayerId,
      troopInstanceId: troop.instanceId,
      amount: value
    });
    const scheduled = Number(pending?.amount) || value;
    addLog(state, `${troop.name || "Il personaggio"} ottiene ${value} attacco/i aggiuntivo/i per il suo prossimo turno.`, "effect", {
      phase: "effect", playerId: targetPlayerId, card: troop
    });
    return scheduled;
  }

  troop.additionalAttacksThisTurn = (Number(troop.additionalAttacksThisTurn) || 0) + value;
  addLog(state, `${troop.name || "Il personaggio"} ottiene ${value} attacco/i aggiuntivo/i per questo turno.`, "effect", {
    phase: "effect", playerId: targetPlayerId, card: troop
  });
  return troop.additionalAttacksThisTurn;
}

function finishWhenBothDecksEmptyMutable(state) {
  if (state.status !== "active" || state.players.some((player) => player.deck.length > 0)) return false;

  const [first, second] = state.players;
  state.status = "finished";
  state.phase = "finished";
  state.battle = null;
  state.pendingRuleResolution = null;
  state.finishReason = "deck_exhaustion";

  if (first.shields > second.shields) {
    state.winnerId = first.id;
    addLog(state, `Entrambi i mazzi sono esauriti. ${first.name} vince con ${first.shields} scudi contro ${second.shields}.`, "result");
  } else if (second.shields > first.shields) {
    state.winnerId = second.id;
    addLog(state, `Entrambi i mazzi sono esauriti. ${second.name} vince con ${second.shields} scudi contro ${first.shields}.`, "result");
  } else {
    state.winnerId = null;
    addLog(state, `Entrambi i mazzi sono esauriti e i giocatori hanno ${first.shields} scudi ciascuno: la partita finisce in pareggio.`, "result");
  }
  return true;
}

function removeFromHand(player, index) {
  return player.hand.splice(index, 1)[0];
}

function resolvePendingTroopDestroyedSpellEffects(state, owner, destroyedTroop) {
  const pending = Array.isArray(state.pendingTroopDestroyedSpellEffects)
    ? state.pendingTroopDestroyedSpellEffects
    : [];
  const matching = pending.filter(entry => String(entry.controllerId) === String(owner.id));
  if (!matching.length) {
    if (!Array.isArray(state.pendingTroopDestroyedSpellEffects)) state.pendingTroopDestroyedSpellEffects = [];
    return;
  }

  // Becoming Holmes is a one-shot delayed trigger. Consume it on the first
  // destruction of one of its controller's Truppe, then perform the search.
  state.pendingTroopDestroyedSpellEffects = pending.filter(entry => !matching.includes(entry));
  const family = String(destroyedTroop?.character_family ?? destroyedTroop?.characterFamily ?? "").trim();
  matching.forEach(trigger => {
    if (!family) {
      addLog(state, "Becoming Holmes si attiva, ma la Truppa distrutta non ha una famiglia-personaggio associata.", "warning", {
        phase: "effect", playerId: owner.id, card: destroyedTroop, sourceCard: trigger.sourceCard || null
      });
      return;
    }
    const deckIndex = owner.deck.findIndex(candidate =>
      cardType(candidate) === "troop"
      && String(candidate.character_family ?? candidate.characterFamily ?? "").trim() === family
    );
    if (deckIndex < 0) {
      addLog(state, "Becoming Holmes si attiva dopo la distruzione di " + (destroyedTroop.name || "una Truppa")
        + ", ma nel mazzo non c'è una Truppa della famiglia " + family + ".", "warning", {
        phase: "effect", playerId: owner.id, card: destroyedTroop, sourceCard: trigger.sourceCard || null
      });
      return;
    }
    const recovered = owner.deck.splice(deckIndex, 1)[0];
    owner.hand.push(recovered);
    addLog(state, "Becoming Holmes aggiunge " + (recovered.name || "una Truppa") + " della famiglia " + family
      + " alla mano dopo la distruzione di " + (destroyedTroop.name || "una Truppa") + ".", "effect", {
      phase: "effect", playerId: owner.id, card: recovered, sourceCard: trigger.sourceCard || null, cards: [recovered]
    });
  });
}

function moveTroopToGraveyard(player, slotIndex, state = null, sourceCard = null) {
  const card = player.troops[slotIndex];
  if (!card) return null;
  if (state?._spellTroopProtectionPlayerId === player.id) {
    addLog(state, "Guardare ma non toccare impedisce alla Spell avversaria di distruggere " + card.name + ".", "effect", {
      phase: "effect", playerId: player.id, card, sourceCard: state._spellTroopProtectionCard
    });
    return null;
  }
  player.troops[slotIndex] = null;
  player.graveyard.push(card);
  if (state) {
    const handler = TROOP_DESTROYED_EFFECTS.get(effectId(card));
    if (handler) handler({ state, playerId: player.id, card });
    resolvePendingTroopDestroyedSpellEffects(state, player, card);
    addLog(state, `${card.name || "Un personaggio"} viene distrutto.`, "effect", {
      phase: "effect", playerId: player.id, card, sourceCard, destroyed: true
    });
  }
  return card;
}

function moveCommanderToGraveyard(player, state = null, sourceCard = null) {
  if (!player.commander || player.commander.zone === "graveyard") return null;
  const card = player.commander.card;
  player.commander.zone = "graveyard";
  player.commander.slotIndex = null;
  player.graveyard.push(card);
  if (state) addLog(state, `${card?.name || "Il Commander"} viene distrutto: la sua abilità passiva si disattiva.`, "effect", {
    phase: "effect", playerId: player.id, card, sourceCard, destroyed: true
  });
  return card;
}

function getFieldCharacterAtSlot(player, slotIndex) {
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= GAME_RULES.maxTroops) return null;
  if (player?.commander?.zone === "field" && Number(player.commander.slotIndex) === slotIndex) return player.commander.card || null;
  return player?.troops?.[slotIndex] || null;
}

function moveFieldCharacterToGraveyard(player, slotIndex, state = null, sourceCard = null) {
  if (player?.commander?.zone === "field" && Number(player.commander.slotIndex) === slotIndex) return moveCommanderToGraveyard(player, state, sourceCard);
  return moveTroopToGraveyard(player, slotIndex, state, sourceCard);
}

function beginTurnMutable(state, playerId) {
  const player = getPlayer(state, playerId);
  addLog(state, `${player.name}: inizia il turno ${state.turnNumber}.`, "phase", { phase: "turn_start", playerId });

  const refreshedAura = Math.max(0, Number(player.auraTapped) || 0);
  player.aura = Math.min(GAME_RULES.maxAura, Math.max(0, Number(player.aura) || 0) + refreshedAura);
  player.auraTapped = 0;
  if (refreshedAura > 0) {
    addLog(state, `${player.name} stappa ${refreshedAura} Aura: ora ha ${player.aura} Aura disponibile.`, "resource", {
      phase: "resource", playerId
    });
  }

  // Il primo giocatore riceve 2 Aura al proprio primo turno.
  // Il secondo giocatore riceve 3 Aura al proprio primo turno; da quel momento
  // entrambi guadagnano sempre 2 Aura all'inizio dei turni successivi.
  const inferredLegacyTurnsStarted = playerId === state.startingPlayerId
    ? Math.floor((Number(state.turnNumber || 1) - 1) / 2)
    : Math.floor((Number(state.turnNumber || 2) - 2) / 2);
  const turnsStarted = Math.max(0, player.turnsStarted == null
    ? inferredLegacyTurnsStarted
    : Number(player.turnsStarted) || 0);
  const isSecondPlayerFirstTurn = playerId !== state.startingPlayerId && turnsStarted === 0;
  const auraGain = isSecondPlayerFirstTurn
    ? GAME_RULES.secondPlayerFirstTurnAura
    : GAME_RULES.auraPerTurn;
  gainAuraMutable(state, playerId, auraGain);
  player.turnsStarted = turnsStarted + 1;

  (player.troops || []).forEach((troop) => {
    if (!troop) return;
    troop.attacksThisTurn = 0;
    troop.additionalAttacksThisTurn = 0;
  });
  if (player.commander?.zone === "field" && player.commander.card) {
    player.commander.card.attacksThisTurn = 0;
    player.commander.card.additionalAttacksThisTurn = 0;
  }

  // Battle effects can grant an extra attack to the defending player. Carry
  // that bonus into their next turn, but only if the same character is still
  // on the field when the turn begins.
  const pendingAttackGrants = Array.isArray(state.pendingAdditionalAttackGrants)
    ? state.pendingAdditionalAttackGrants
    : [];
  const dueAttackGrants = pendingAttackGrants.filter(entry =>
    String(entry.playerId) === String(playerId)
  );
  state.pendingAdditionalAttackGrants = pendingAttackGrants.filter(entry =>
    String(entry.playerId) !== String(playerId)
  );
  dueAttackGrants.forEach(entry => {
    const troop = (player.troops || []).find(card =>
      card && String(card.instanceId) === String(entry.troopInstanceId)
    ) || (
      player.commander?.zone === "field"
      && String(player.commander.card?.instanceId) === String(entry.troopInstanceId)
        ? player.commander.card
        : null
    );
    const amount = Math.max(0, Math.floor(Number(entry.amount) || 0));
    if (!troop || !amount) return;
    troop.additionalAttacksThisTurn = (Number(troop.additionalAttacksThisTurn) || 0) + amount;
    addLog(state, (troop.name || "Il personaggio") + " riceve " + amount
      + " attacco/i aggiuntivo/i all'inizio del proprio turno.", "effect", {
        phase: "effect", playerId, card: troop
      });
  });

  const owner = getPlayer(state, playerId);
  const vulloRe = (owner.troops || []).find(unit => unit && effectId(unit) === "vullo_re_dei_giochi_summon_vullo_blatta");
  const hasVulloBlatta = (owner.troops || []).some(isVulloBlattaCard);
  if (vulloRe && !hasVulloBlatta) {
    const freeSlot = firstFreeTroopSlot(owner);
    if (freeSlot >= 0) {
      let zone = "hand";
      let index = owner.hand.findIndex(isVulloBlattaCard);
      if (index < 0) {
        zone = "graveyard";
        index = owner.graveyard.findIndex(isVulloBlattaCard);
      }
      if (index < 0) {
        zone = "deck";
        index = owner.deck.findIndex(isVulloBlattaCard);
      }
      if (index >= 0) {
        const summoned = owner[zone].splice(index, 1)[0];
        summoned.attacksThisTurn = 0;
        summoned.additionalAttacksThisTurn = 0;
        owner.troops[freeSlot] = summoned;
        addLog(state, "Vullo Re dei Giochi mette Vullo Blatta in campo dalla " + zone + " all'inizio del turno.", "effect", { phase: "effect", playerId: owner.id, card: summoned, sourceCard: vulloRe });
      }
    }
  }

  let deferTurnStartDraw = false;
  if (state.eventZone?.card) {
    state.eventZone.turnEffectUsed = false;
    state.eventZone.turnPlayerId = playerId;
    state.eventZone.turnNumber = state.turnNumber;
    const eventHandlers = EVENT_EFFECTS.get(effectId(state.eventZone.card));
    if (eventHandlers?.onTurnStart) {
      eventHandlers.onTurnStart({
        state, playerId, eventCard: state.eventZone.card,
        helpers: {
          grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
            grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
        }
      });
      // An Event's mandatory start-of-turn choice must be resolved first.
      // Defer the ordinary/Commander draw rather than overwriting that choice.
      deferTurnStartDraw = state.pendingRuleResolution?.playerId === playerId;
    }
  }
  if (deferTurnStartDraw) {
    state.pendingTurnStartDrawPlayerId = playerId;
  } else {
    state.pendingTurnStartDrawPlayerId = null;
    resolveAutomaticCommanderDrawMutable(state, playerId);
  }
  state.phase = "main";
  state.mainPhaseNumber = 1;
  state.battle = null;
  addLog(state, player.name + ": inizia la prima fase principale.", "phase", { phase: "main_1", playerId });
  if (!state.pendingRuleResolution) finishWhenBothDecksEmptyMutable(state);
}

function getOwnedCardCounts(player) {
  const collection = player.ownedCards ?? player.collection ?? player.owned_cards;
  if (!collection) {
    fail("OWNED_COLLECTION_REQUIRED", `Per ${player.name || player.id} è necessario fornire il catalogo personale delle carte possedute.`);
  }
  const counts = new Map();
  const addCount = (id, rawQuantity) => {
    const key = String(id ?? "").trim();
    const quantity = Number(rawQuantity);
    if (!key || !Number.isSafeInteger(quantity) || quantity <= 0) return;
    const total = (counts.get(key) || 0) + quantity;
    if (Number.isSafeInteger(total)) counts.set(key, total);
  };

  if (Array.isArray(collection)) {
    collection.forEach((item) => {
      const id = item.card_id ?? item.cardId ?? item.id ?? "";
      addCount(id, item.quantity ?? item.count ?? 1);
    });
  } else if (collection instanceof Map) {
    collection.forEach((quantity, id) => {
      addCount(id, typeof quantity === "object" && quantity !== null ? quantity.quantity : quantity);
    });
  } else if (typeof collection === "object") {
    Object.entries(collection).forEach(([id, quantity]) => {
      addCount(id, typeof quantity === "object" && quantity !== null ? quantity.quantity : quantity);
    });
  }
  return counts;
}

function buildDeck(player, cardsById, random) {
  const entries = Array.isArray(player.deck) ? player.deck : player.deck?.cards;
  if (!Array.isArray(entries)) fail("INVALID_DECK", `Mazzo non valido per ${player.name || player.id}.`);

  const ownedCounts = getOwnedCardCounts(player);
  const usedCounts = new Map();
  const cards = [];
  let troopCount = 0;
  let spellCount = 0;
  let eventCount = 0;

  entries.forEach((entry) => {
    const cardId = String(entry.card_id ?? entry.cardId ?? entry.id ?? "");
    const quantity = Number(entry.quantity ?? 1);
    if (!cardId || !Number.isInteger(quantity) || quantity < 1) {
      fail("INVALID_DECK_CARD", "Una voce del mazzo ha ID o quantità non validi.");
    }
    const definition = cardsById instanceof Map ? cardsById.get(cardId) : cardsById?.[cardId];
    const base = definition || entry.card || entry;
    const gameType = cardType(base);
    if (!["troop", "spell", "event"].includes(gameType)) {
      fail("CARD_NOT_ALLOWED_IN_DECK", `La carta "${base.name || cardId}" non appartiene a una categoria ammessa per Topoloni Goat.`);
    }
    const nextUsed = (usedCounts.get(cardId) || 0) + quantity;
    if ((gameType === "spell" || gameType === "event") && nextUsed > 1) {
      const typeLabel = gameType === "spell" ? "Spell" : "Evento";
      fail(
        gameType === "spell" ? "DUPLICATE_SPELL_IN_DECK" : "DUPLICATE_EVENT_IN_DECK",
        `Nel mazzo puoi inserire una sola copia di ogni ${typeLabel}: "${base.name || cardId}" è presente più volte.`
      );
    }
    if (!ownedCounts.has(cardId) || nextUsed > Number(ownedCounts.get(cardId))) {
      fail("CARD_NOT_OWNED", `La carta "${base.name || cardId}" non è posseduta in quantità sufficiente nel catalogo personale.`);
    }
    usedCounts.set(cardId, nextUsed);
    if (gameType === "troop") troopCount += quantity;
    if (gameType === "spell") spellCount += quantity;
    if (gameType === "event") eventCount += quantity;

    for (let copy = 0; copy < quantity; copy += 1) {
      cards.push({
        ...base,
        game_type: gameType,
        id: base.id ?? cardId,
        cardId,
        instanceId: `${player.id}:${cardId}:${cards.length}`
      });
    }
  });

  if (troopCount !== GAME_RULES.requiredDeckTroops) {
    fail("INVALID_TROOP_COUNT", `Il mazzo deve contenere esattamente 12 Truppe; ne hai selezionate ${troopCount}.`);
  }
  if (spellCount !== GAME_RULES.requiredDeckSpells) {
    fail("INVALID_SPELL_COUNT", `Il mazzo deve contenere esattamente 5 Spell; ne hai selezionate ${spellCount}.`);
  }
  if (eventCount !== GAME_RULES.requiredDeckEvents) {
    fail("INVALID_EVENT_COUNT", `Il mazzo deve contenere esattamente 3 carte Evento; ne hai selezionate ${eventCount}.`);
  }
  if (cards.length !== GAME_RULES.maxDeckSize) {
    fail("INVALID_DECK_SIZE", "Il mazzo deve contenere esattamente 20 carte: 12 Truppe, 5 Spell e 3 Eventi.");
  }

  for (let index = cards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [cards[index], cards[swapIndex]] = [cards[swapIndex], cards[index]];
  }
  return cards;
}

function buildCommander(player, cardsById) {
  const selection = player.commander ?? player.commander_card_id ?? player.commanderCardId;
  if (!selection) {
    fail("COMMANDER_REQUIRED", `Il mazzo di ${player.name || player.id} deve avere un Commander.`);
  }

  const cardId = typeof selection === "string"
    ? selection
    : String(selection.card_id ?? selection.cardId ?? selection.id ?? "");
  const definition = cardsById instanceof Map
    ? cardsById.get(cardId)
    : cardsById?.[cardId];
  const base = definition || (typeof selection === "object" ? selection.card || selection : null);

  if (!cardId || !base) {
    fail("COMMANDER_NOT_FOUND", "La carta Commander selezionata non è presente nel catalogo fornito al motore.");
  }
  if (cardType(base) !== "commander") {
    fail("INVALID_COMMANDER", "Può essere Commander soltanto una Profetica Outnumbered classificata come Commander.");
  }
  const ownedCounts = getOwnedCardCounts(player);
  if (!ownedCounts.has(cardId) || Number(ownedCounts.get(cardId)) < 1) {
    fail("COMMANDER_NOT_OWNED", "Il Commander deve essere presente nel catalogo personale del giocatore.");
  }

  return {
    card: {
      ...base,
      id: base.id ?? cardId,
      cardId,
      instanceId: `${player.id}:${cardId}:commander`
    },
    zone: "commander"
  };
}

export function registerSpellEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_EFFECT_REGISTRATION", "Per registrare un effetto servono un ID e una funzione.");
  }
  SPELL_EFFECTS.set(key, handler);
  return () => SPELL_EFFECTS.delete(key);
}

export function registerTroopShieldDestroyedEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_TROOP_EFFECT_REGISTRATION", "Per registrare un effetto Truppa servono un ID e una funzione.");
  }
  TROOP_SHIELD_DESTROYED_EFFECTS.set(key, handler);
  return () => TROOP_SHIELD_DESTROYED_EFFECTS.delete(key);
}

export function registerTroopDefenseEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_TROOP_DEFENSE_REGISTRATION", "Per registrare un effetto difensivo servono un ID e una funzione.");
  TROOP_DEFENSE_EFFECTS.set(key, handler);
  return () => TROOP_DEFENSE_EFFECTS.delete(key);
}

export function registerTroopEndTurnEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_TROOP_END_TURN_REGISTRATION", "Per registrare un effetto di fine turno servono un ID e una funzione.");
  TROOP_END_TURN_EFFECTS.set(key, handler);
  return () => TROOP_END_TURN_EFFECTS.delete(key);
}

export function registerTroopDestroyedEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_TROOP_DESTROYED_REGISTRATION", "Per registrare un effetto di distruzione servono un ID e una funzione.");
  TROOP_DESTROYED_EFFECTS.set(key, handler);
  return () => TROOP_DESTROYED_EFFECTS.delete(key);
}

export function registerTroopActivatedEffect(id, handler, options = {}) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_TROOP_ACTIVATED_REGISTRATION", "Per registrare un'abilità Truppa attivabile servono un ID e una funzione.");
  TROOP_ACTIVATED_EFFECTS.set(key, { handler, oncePerTurn: Boolean(options.oncePerTurn) });
  return () => TROOP_ACTIVATED_EFFECTS.delete(key);
}

export function registerCommanderActivatedEffect(id, handler, options = {}) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_COMMANDER_ACTIVATED_REGISTRATION", "Per registrare un'abilità Commander attivabile servono un ID e una funzione.");
  COMMANDER_ACTIVATED_EFFECTS.set(key, { handler, oncePerTurn: Boolean(options.oncePerTurn) });
  return () => COMMANDER_ACTIVATED_EFFECTS.delete(key);
}

export function registerCommanderFieldActivatedEffect(id, handler, options = {}) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") fail("INVALID_COMMANDER_FIELD_REGISTRATION", "Per registrare un'abilità del Commander sul campo servono un ID e una funzione.");
  COMMANDER_FIELD_ACTIVATED_EFFECTS.set(key, { handler, oncePerTurn: Boolean(options.oncePerTurn) });
  return () => COMMANDER_FIELD_ACTIVATED_EFFECTS.delete(key);
}

export function registerTroopEnterEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_TROOP_ENTER_EFFECT_REGISTRATION", "Per registrare un effetto all'ingresso di una Truppa servono un ID e una funzione.");
  }
  TROOP_ENTER_EFFECTS.set(key, handler);
  return () => TROOP_ENTER_EFFECTS.delete(key);
}

export function registerTroopAttackEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_TROOP_ATTACK_EFFECT_REGISTRATION", "Per registrare un effetto di attacco servono un ID e una funzione.");
  }
  TROOP_ATTACK_EFFECTS.set(key, handler);
  return () => TROOP_ATTACK_EFFECTS.delete(key);
}

registerTroopEnterEffect("lady_furiosa_shuffle_draw", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  if (!player.hand.length) {
    addLog(state, "Lady Furiosa entra in campo, ma non hai carte in mano da rimescolare: non puoi pescare.", "effect", {
      phase: "effect", playerId, sourceCard: card
    });
    return;
  }

  const selectedId = String(entryPayment?.handRecycleInstanceId ?? "");
  const selectedIndex = player.hand.findIndex((candidate) => candidate.instanceId === selectedId);
  if (selectedIndex < 0) {
    fail("HAND_CARD_TO_SHUFFLE_REQUIRED", "Per risolvere l'effetto di Lady Furiosa devi scegliere una carta dalla tua mano da rimescolare nel mazzo.");
  }

  const [returnedCard] = player.hand.splice(selectedIndex, 1);
  player.deck.push(returnedCard);
  shufflePlayerDeck(player);
  addLog(state, `${player.name} rimescola ${returnedCard.name || "una carta"} nel proprio mazzo grazie a Lady Furiosa.`, "effect", {
    phase: "effect", playerId, card: returnedCard, sourceCard: card
  });

  if (player.deck.length) {
    const [drawnCard] = player.deck.splice(0, 1);
    player.hand.push(drawnCard);
    addLog(state, `${player.name} pesca ${drawnCard.name || "una carta"} grazie a Lady Furiosa.`, "draw", {
      phase: "effect", playerId, card: drawnCard, sourceCard: card
    });
  }
});

registerTroopEnterEffect("future_bera_recover_spell", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const availableSpells = player.graveyard.filter((candidate) => cardType(candidate) === "spell");
  if (!availableSpells.length) {
    addLog(state, "Future Bera entra in campo, ma nel cimitero non ci sono Spell da recuperare.", "effect", {
      phase: "effect", playerId, sourceCard: card
    });
    return;
  }

  const selectedId = String(entryPayment?.graveyardSpellInstanceId ?? "");
  const selectedIndex = player.graveyard.findIndex((candidate) =>
    candidate.instanceId === selectedId && cardType(candidate) === "spell"
  );
  if (selectedIndex < 0) {
    fail("GRAVEYARD_SPELL_REQUIRED", "Per risolvere l'effetto di Future Bera devi scegliere una Spell dal tuo cimitero.");
  }

  const [recoveredSpell] = player.graveyard.splice(selectedIndex, 1);
  player.hand.push(recoveredSpell);
  addLog(state, `${player.name} aggiunge ${recoveredSpell.name || "una Spell"} dal cimitero alla mano grazie a Future Bera.`, "effect", {
    phase: "effect", playerId, card: recoveredSpell, sourceCard: card
  });
});

registerTroopEnterEffect("iaio_ai_master_replace_event", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  if (state.eventZone?.card) {
    destroyEventMutable(state, { playerId, sourceCard: card, reason: "destroyed" });
  } else {
    addLog(state, `${card.name || "Iaio AI Master"} entra in campo: non c'è alcun Evento da distruggere.`, "effect", {
      phase: "effect", playerId, sourceCard: card
    });
  }

  const availableEvents = player.graveyard.filter((candidate) => cardType(candidate) === "event");
  if (!availableEvents.length) {
    addLog(state, "Non ci sono Eventi nel tuo cimitero da mettere in gioco.", "effect", {
      phase: "effect", playerId, sourceCard: card
    });
    return;
  }

  const selectedId = String(entryPayment?.graveyardEventInstanceId ?? "");
  const selectedIndex = player.graveyard.findIndex((candidate) =>
    candidate.instanceId === selectedId && cardType(candidate) === "event"
  );
  if (selectedIndex < 0) {
    fail("GRAVEYARD_EVENT_REQUIRED", "Per risolvere l'effetto di Iaio AI Master devi scegliere un Evento dal tuo cimitero.");
  }

  const [recoveredEvent] = player.graveyard.splice(selectedIndex, 1);
  putEventInPlayMutable(state, playerId, recoveredEvent, card);
  addLog(state, `${player.name} recupera e mette in gioco ${recoveredEvent.name || "un Evento"} dal proprio cimitero grazie a Iaio AI Master.`, "effect", {
    phase: "effect", playerId, card: recoveredEvent, sourceCard: card
  });
});

registerTroopShieldDestroyedEffect("lady_furiosa_bat_down_return_from_grave_on_shield", ({ state, playerId, card }) => {
  const player = getPlayer(state, playerId);
  const index = player.graveyard.findIndex(item => item.instanceId === card.instanceId);
  if (index < 0) return;
  const recovered = player.graveyard.splice(index, 1)[0];
  player.hand.push(recovered);
  addLog(state, "Uno scudo viene distrutto: Lady Furiosa e Bat Down torna dal cimitero alla mano.", "effect", { phase: "effect", playerId, card: recovered });
});

registerTroopShieldDestroyedEffect("criminal_moriarty_shield_omega", ({ state, playerId, card, shieldsDestroyed }) => {
  // This increase is permanent and must update any active temporary baselines.
  addOmegaMutable(card, shieldsDestroyed);
  addLog(
    state,
    `${card.name || "Criminal Moriarty"} guadagna ${shieldsDestroyed} Omega per gli scudi distrutti (Omega: ${card.omega}).`,
    "effect",
    { phase: "effect", playerId, card }
  );
});

// Effetti attivi delle Truppe registrati in base all'ID del catalogo.
registerTroopEnterEffect("ferdi_one_more_minute_etb_recycle_graveyards_boost_3", ({ state, playerId, card }) => {
  state.players.forEach(player => {
    const returned = player.graveyard.splice(0, Math.min(3, player.graveyard.length));
    if (returned.length) { player.deck.push(...returned); shufflePlayerDeck(player); }
  });
  addOmegaMutable(card, 3);
  addLog(state, "Ferdi One More Minute rimescola fino a 3 carte da ogni cimitero e guadagna +3 Omega.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("ferdi_parigino_fetch_marta_opponent_topdeck", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const index = player.deck.findIndex(item => cardType(item) === "troop" && String(item.character_family || "") === "Marta");
  if (index >= 0) {
    const found = player.deck.splice(index, 1)[0];
    player.hand.push(found);
    addLog(state, "Ferdi Parigino aggiunge " + found.name + " dal mazzo alla mano.", "effect", { phase: "effect", playerId, card: found, sourceCard: card });
  }
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  const topId = String(entryPayment?.opponentTopDeckInstanceId || "");
  const topIndex = opponent.deck.findIndex(item => item.instanceId === topId);
  if (topIndex >= 0) opponent.deck.unshift(opponent.deck.splice(topIndex, 1)[0]);
});

registerTroopEnterEffect("gabray_punk_rocker_recover_event_bottom_hand", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const eventIndex = player.graveyard.findIndex(item => item.instanceId === String(entryPayment?.graveyardEventInstanceId || "") && cardType(item) === "event");
  if (eventIndex < 0) {
    addLog(state, "Gabray Punk Rocker entra in campo, ma non ci sono Eventi nel tuo cimitero da recuperare.", "effect", {
      phase: "effect", playerId, card
    });
    return;
  }
  const recovered = player.graveyard.splice(eventIndex, 1)[0];
  player.hand.push(recovered);
  const bottomId = String(entryPayment?.bottomHandInstanceId || "");
  if (!bottomDeckCard(player, bottomId)) fail("GABRAY_BOTTOM_CARD_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
  addLog(state, "Gabray Punk Rocker recupera " + recovered.name + " e mette una carta in fondo al mazzo.", "effect", { phase: "effect", playerId, card: recovered, sourceCard: card });
});

registerTroopEnterEffect("lara_croft_furiosa_recover_spell_event", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const available = player.graveyard.some(item => ["spell", "event"].includes(cardType(item)));
  if (!available) {
    addLog(state, "Lara Croft Furiosa entra in campo, ma non ci sono Spell o Eventi nel cimitero da recuperare.", "effect", { phase: "effect", playerId, sourceCard: card });
    return;
  }
  const wanted = String(entryPayment?.graveyardEventInstanceId || entryPayment?.graveyardCardInstanceId || "");
  const index = player.graveyard.findIndex(item => item.instanceId === wanted && ["spell", "event"].includes(cardType(item)));
  if (index < 0) fail("LARA_CROFT_GRAVEYARD_TARGET_REQUIRED", "Scegli una Spell o un Evento ancora presente nel tuo cimitero.");
  const bottomId = String(entryPayment?.bottomHandInstanceId || "");
  if (!player.hand.some(item => item.instanceId === bottomId)) fail("LARA_CROFT_BOTTOM_CARD_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
  const recovered = player.graveyard.splice(index, 1)[0];
  player.hand.push(recovered);
  bottomDeckCard(player, bottomId);
  addLog(state, "Lara Croft Furiosa recupera una Spell/Evento e mette una carta in fondo al mazzo.", "effect", { phase: "effect", playerId, card: recovered, sourceCard: card });
});

registerTroopEnterEffect("enry_god_mode_d6_enter_coin_attack", ({ state, playerId, card }) => {
  const roll = rollDie(6);
  setOmegaBaseMutable(card, roll);
  addLog(state, "Enry God Mode tira un d6 e ottiene " + roll + " Omega.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("enry_boy_scout_topdeck_event", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const index = player.hand.findIndex(item => item.instanceId === String(entryPayment?.eventFromHandInstanceId || "") && cardType(item) === "event");
  if (index >= 0) {
    const event = player.hand.splice(index, 1)[0];
    player.deck.unshift(event);
    addLog(state, event.name + " viene messo in cima al mazzo da Enry Boy Scout.", "effect", { phase: "effect", playerId, card: event, sourceCard: card });
  }
});

registerTroopEnterEffect("ferdi_cinema_lovers_reveal_opponent_hand", ({ state, playerId, card }) => {
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  addLog(state, opponent.name + " rivela la propria mano grazie a Ferdi Cinema Lovers.", "effect", { phase: "effect", playerId, sourceCard: card, cards: opponent.hand });
});

registerTroopEnterEffect("vullo_myers_discard_destroy_cmp_or_lower", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  const discardIndex = player.hand.findIndex(item => item.instanceId === String(entryPayment?.discardInstanceId || ""));
  const target = getTroopByInstance(opponent, entryPayment?.targetTroopInstanceId);
  if (discardIndex < 0 || !target || !["cmp", "dignitosa", "non-dignitosa"].includes(String(target.card.rarity_key || ""))) return;
  const discarded = player.hand.splice(discardIndex, 1)[0];
  player.graveyard.push(discarded);
  destroyTroopByInstance(state, opponent.id, target.card.instanceId, card);
});

registerTroopEnterEffect("mary_holmes_shuffle_hand_draw_plus_one", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const ids = new Set(Array.isArray(entryPayment?.shuffleHandInstanceIds) ? entryPayment.shuffleHandInstanceIds.map(String) : []);
  const chosen = player.hand.filter(item => ids.has(item.instanceId));
  player.hand = player.hand.filter(item => !ids.has(item.instanceId));
  player.deck.push(...chosen);
  if (chosen.length) shufflePlayerDeck(player);
  drawCardsMutable(state, playerId, chosen.length + 1, card);
});

registerTroopEnterEffect("indiana_iaio_topdeck_both_draw", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const index = player.hand.findIndex(item => item.instanceId === String(entryPayment?.topDeckHandInstanceId || ""));
  if (index >= 0) player.deck.unshift(player.hand.splice(index, 1)[0]);
  drawCardsMutable(state, playerId, 1, card);
  drawCardsMutable(state, getOtherPlayerId(state, playerId), 1, card);
});

registerTroopEnterEffect("bera_alien_surgeon_recover_character_bottom_hand", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const available = player.graveyard.some(item => isCharacterCard(item));
  if (!available) {
    addLog(state, "Bera Alien Surgeon entra in campo, ma non ci sono personaggi nel cimitero da recuperare.", "effect", { phase: "effect", playerId, sourceCard: card });
    return;
  }
  const index = player.graveyard.findIndex(item => item.instanceId === String(entryPayment?.graveyardCharacterInstanceId || "") && isCharacterCard(item));
  if (index < 0) fail("BERA_ALIEN_GRAVEYARD_TARGET_REQUIRED", "Scegli un personaggio ancora presente nel tuo cimitero.");
  const bottomId = String(entryPayment?.bottomHandInstanceId || "");
  if (!player.hand.some(item => item.instanceId === bottomId)) fail("BERA_ALIEN_BOTTOM_CARD_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
  const recovered = player.graveyard.splice(index, 1)[0];
  player.hand.push(recovered);
  bottomDeckCard(player, bottomId);
  addLog(state, "Bera Alien Surgeon recupera un personaggio e mette una carta in fondo al mazzo.", "effect", { phase: "effect", playerId, card: recovered, sourceCard: card });
});

registerTroopEnterEffect("kuma_dungeon_master_d6_enter_omega", ({ state, playerId, card }) => {
  const roll = rollDie(6);
  setOmegaBaseMutable(card, roll);
  addLog(state, "Kuma Dungeon Master tira un d6 e ottiene " + roll + " Omega.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("marchetts_mathemathician_d4_omega_draw_four", ({ state, playerId, card }) => {
  const roll = rollDie(4);
  setOmegaBaseMutable(card, roll);
  addLog(state, "Marchetts Mathemathician tira un d4 e ottiene " + roll + " Omega.", "effect", { phase: "effect", playerId, card });
  if (roll === 4) drawCardsMutable(state, playerId, 1, card);
});

registerTroopEnterEffect("samu_omega_reveal_top_penalty", ({ state, playerId, card }) => {
  const player = getPlayer(state, playerId);
  const top = player.deck[0];
  if (!top) return;
  addLog(state, "Samu Omega rivela " + top.name + ".", "card_revealed", { phase: "effect", playerId, card: top, sourceCard: card });
  if (!["spell", "event"].includes(cardType(top))) addOmegaMutable(card, -2);
});

registerTroopEnterEffect("chef_a_funghi_d4_draw_two_bottom_one", ({ state, playerId, card, entryPayment }) => {
  const roll = rollDie(4);
  addLog(state, "Chef a Funghi tira un d4: " + roll + ".", "effect", {
    phase: "effect", playerId, card, dieRoll: roll, dieSides: 4
  });
  if (![1, 4].includes(roll)) return;
  drawCardsMutable(state, playerId, 2, card);
  const player = getPlayer(state, playerId);
  const id = String(entryPayment?.bottomHandInstanceId || "");
  if (!bottomDeckCard(player, id) && player.hand.length) player.deck.push(player.hand.shift());
});

registerTroopEnterEffect("giorgia_ballerina_bottom_event_draw", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const available = player.graveyard.some(item => cardType(item) === "event");
  if (available) {
    const index = player.graveyard.findIndex(item => item.instanceId === String(entryPayment?.graveyardEventInstanceId || "") && cardType(item) === "event");
    if (index < 0) fail("GIORGIA_BALLERINA_EVENT_REQUIRED", "Scegli un Evento ancora presente nel tuo cimitero da rimettere in fondo al mazzo.");
    const returned = player.graveyard.splice(index, 1)[0];
    player.deck.push(returned);
    addLog(state, "Giorgia Ballerina rimette " + returned.name + " in fondo al mazzo dal cimitero.", "effect", { phase: "effect", playerId, card: returned, sourceCard: card });
  }
  drawCardsMutable(state, playerId, 1, card);
});

registerTroopEnterEffect("samu_afrikaans_recover_prison_event", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const prisonIndex = player.graveyard.findIndex(item => item.name === "Scarta la prigione, altrimenti...");
  const deckIndex = prisonIndex < 0 ? player.deck.findIndex(item => item.name === "Scarta la prigione, altrimenti...") : -1;
  let recovered = prisonIndex >= 0 ? player.graveyard.splice(prisonIndex, 1)[0] : deckIndex >= 0 ? player.deck.splice(deckIndex, 1)[0] : null;
  if (recovered) player.hand.push(recovered);
  const bottomId = String(entryPayment?.bottomHandInstanceId || "");
  if (!bottomDeckCard(player, bottomId) && player.hand.length) player.deck.push(player.hand.shift());
  addLog(state, recovered ? "Samu Afrikaans recupera Scarta la prigione, altrimenti... e mette una carta in fondo al mazzo." : "Samu Afrikaans non trova Scarta la prigione, altrimenti... nel mazzo o nel cimitero.", "effect", { phase: "effect", playerId, card, sourceCard: card });
});

registerTroopEnterEffect("vullo_re_dei_giochi_summon_vullo_blatta", ({ state, playerId, card }) => {
  addLog(state, "Vullo Re Dei Giochi attiva il richiamo di Vullo Blatta a inizio turno.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("pisellone_pit_enter_reduce_enemy_omega", ({ state, playerId, card }) => {
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  characterCards(opponent).forEach(item => addOmegaMutable(item, -1));
  addLog(state, "Pisellone Pit riduce di 1 l'Omega di tutti i personaggi avversari.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("ivan_elder_lord_enter_reduce_enemy_omega", ({ state, playerId, card, entryPayment }) => {
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  const target = getTroopByInstance(opponent, entryPayment?.targetTroopInstanceId);
  if (!target) return;
  addOmegaMutable(target.card, -1);
  addLog(state, target.card.name + " perde 1 Omega per Ivan Elder Lord.", "effect", { phase: "effect", playerId, card: target.card, sourceCard: card });
});

registerTroopEnterEffect("josh_fresco_di_zona_coin_destroy_field_card", ({ state, playerId, card, entryPayment }) => {
  const result = flipCoin();
  addLog(state, "Josh fresco di zona lancia una moneta: " + result + ".", "effect", { phase: "effect", playerId, card });
  if (result !== "testa") return;
  const targetId = String(entryPayment?.targetTroopInstanceId || "");
  const targetOwner = state.players.find(owner => (owner.troops || []).some(unit => unit?.instanceId === targetId));
  const target = targetOwner ? getTroopByInstance(targetOwner, targetId) : null;
  if (target && targetOwner) destroyTroopByInstance(state, targetOwner.id, target.card.instanceId, card);
  else if (state.eventZone?.card?.instanceId === targetId) destroyEventMutable(state, { playerId, sourceCard: card, reason: "destroyed" });
});

registerTroopEnterEffect("bisio_gang_summon_bisiorezza_bonus", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const freeSlotIndexes = player.troops
    .map((unit, index) => unit || (player.commander?.zone === "field" && player.commander.slotIndex === index) ? -1 : index)
    .filter(index => index >= 0);
  if (!freeSlotIndexes.length) {
    addLog(state, "Bisio Gang entra in campo, ma non resta uno slot libero per evocare BisiOrezza.", "effect", { phase: "effect", playerId, card });
    return;
  }

  const isBisiorezza = item => cardType(item) === "troop" && String(item?.name || "").trim().toLowerCase() === "bisiorezza";
  const wanted = String(entryPayment?.bisiorezzaInstanceId || "");
  let zone = "hand";
  let index = player.hand.findIndex(item => item.instanceId === wanted && isBisiorezza(item));
  if (index < 0) { zone = "graveyard"; index = player.graveyard.findIndex(item => item.instanceId === wanted && isBisiorezza(item)); }
  if (index < 0) { zone = "hand"; index = player.hand.findIndex(isBisiorezza); }
  if (index < 0) { zone = "graveyard"; index = player.graveyard.findIndex(isBisiorezza); }
  if (index < 0) {
    addLog(state, "Bisio Gang entra in campo, ma non trova BisiOrezza in mano o nel cimitero.", "effect", { phase: "effect", playerId, card });
    return;
  }

  const requestedSlotIndex = Number(entryPayment?.bisiorezzaSlotIndex);
  const slotIndex = freeSlotIndexes.includes(requestedSlotIndex)
    ? requestedSlotIndex
    : freeSlotIndexes[0];
  const summoned = zone === "hand" ? player.hand.splice(index, 1)[0] : player.graveyard.splice(index, 1)[0];
  summoned.attacksThisTurn = 0;
  summoned.additionalAttacksThisTurn = 0;
  player.troops[slotIndex] = summoned;
  addLog(state, "Bisio Gang evoca BisiOrezza da " + zone + " nello slot " + (slotIndex + 1) + ".", "effect", { phase: "effect", playerId, card: summoned, sourceCard: card });
});

registerTroopEnterEffect("mary_rabbits_before_ko_topdeck_character_draw", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  let index = player.deck.findIndex(item => item.instanceId === String(entryPayment?.deckCharacterInstanceId || "") && isCharacterCard(item));
  if (index < 0) index = player.deck.findIndex(isCharacterCard);
  if (index >= 0) player.deck.unshift(player.deck.splice(index, 1)[0]);
  drawCardsMutable(state, playerId, 1, card);
  drawCardsMutable(state, getOtherPlayerId(state, playerId), 1, card);
});

registerTroopEnterEffect("kuma_teddy_bear_pay_aura_summon_grave", ({ state, playerId, card, entryPayment }) => {
  const player = getPlayer(state, playerId);
  const wanted = String(entryPayment?.graveyardCharacterInstanceId || "");
  if (!wanted) return; // The graveyard summon is optional.
  const index = player.graveyard.findIndex(item => item.instanceId === wanted && isCharacterCard(item));
  if (index < 0) fail("KUMA_GRAVEYARD_CHARACTER_REQUIRED", "Scegli un personaggio ancora presente nel tuo cimitero.");
  const slotIndex = firstFreeTroopSlot(player);
  if (slotIndex < 0) fail("KUMA_NO_FREE_TROOP_SLOT", "Campo pieno: non ci sono slot per evocare dal cimitero.");
  if (player.aura < 1) fail("KUMA_AURA_REQUIRED", "Serve 1 Aura aggiuntiva per evocare un personaggio dal cimitero.");
  player.aura -= 1;
  player.auraTapped = (Number(player.auraTapped) || 0) + 1;
  const summoned = player.graveyard.splice(index, 1)[0];
  summoned.attacksThisTurn = 0;
  summoned.additionalAttacksThisTurn = 0;
  player.troops[slotIndex] = summoned;

  // A troop revived by Kuma Teddy Bear has entered the field just like a
  // normally played troop: active Event and entry effects must both apply.
  applyActiveEventToEnteringTroop(state, playerId, summoned);
  const summonedEnterEffect = TROOP_ENTER_EFFECTS.get(effectId(summoned));
  if (summonedEnterEffect) {
    summonedEnterEffect({
      state,
      playerId,
      card: summoned,
      entryPayment: entryPayment?.revivedTroopEntryPayment || {},
      helpers: {
        grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
          grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
      }
    });
  }
  addOmegaMutable(card, 1, "turn");
});

registerTroopAttackEffect("kuma_prince_charming_recover_spell_attack", ({ state, playerId, card, attackPayment }) => {
  const player = getPlayer(state, playerId);
  const wanted = String(attackPayment?.graveyardSpellInstanceId || "");
  let index = player.graveyard.findIndex(item => item.instanceId === wanted && cardType(item) === "spell");
  if (index < 0) index = player.graveyard.findIndex(item => cardType(item) === "spell");
  if (index >= 0) {
    const spell = player.graveyard.splice(index, 1)[0];
    player.hand.push(spell);
    addLog(state, "Kuma Prince Charming recupera " + spell.name + " dal cimitero durante l'attacco.", "effect", { phase: "effect", playerId, card: spell, sourceCard: card });
  }
});

registerTroopAttackEffect("enry_god_mode_d6_enter_coin_attack", ({ state, playerId, card }) => {
  if (flipCoin() === "testa") {
    addOmegaMutable(card, 3);
    addLog(state, "Enry God Mode lancia una moneta: testa. Guadagna +3 Omega.", "effect", { phase: "effect", playerId, card });
  } else addLog(state, "Enry God Mode lancia una moneta: croce.", "effect", { phase: "effect", playerId, card });
});

registerTroopEnterEffect("stefano_k_d6_enter_destroy_shield_six", ({ state, playerId, card }) => {
  const roll = rollDie(6);
  setOmegaBaseMutable(card, roll);
  addLog(state, "Stefano K tira un d6 e ottiene " + roll + " Omega.", "effect", { phase: "effect", playerId, card });
  if (roll === 6) applyDirectDamageMutable(state, getOtherPlayerId(state, playerId), 1, playerId);
});

registerTroopAttackEffect("marchett_tekken_king_d4_attack_omega", ({ state, playerId, card }) => {
  const roll = rollDie(4);
  addOmegaMutable(card, roll, "turn");
  addLog(state, "Marchett Tekken King tira un d4 e guadagna +" + roll + " Omega fino a fine turno.", "effect", { phase: "effect", playerId, card });
});

registerTroopAttackEffect("criminal_bombshell_coin_destroy_attack_extra", ({ state, playerId, card, target, attackContext, helpers }) => {
  if (target.type !== "troop") return;
  const result = flipCoin();
  addLog(state, "Criminal Bombshell lancia una moneta: " + result + ".", "effect", { phase: "effect", playerId, card });
  if (result !== "testa") return;
  const opponent = getPlayer(state, target.playerId);
  const destroyed = moveTroopToGraveyard(opponent, target.slotIndex, state, card);
  if (destroyed) {
    attackContext.targetDestroyedByAbility = {
      sourceCard: card,
      destroyedCard: destroyed,
      abilityId: "criminal_bombshell_coin_destroy_attack_extra"
    };
    addLog(state,
      "Criminal Bombshell: testa. " + (destroyed.name || "Il personaggio bersaglio")
        + " viene distrutto direttamente dall'abilità, senza confronto Omega; Criminal Bombshell ottiene un attacco aggiuntivo.",
      "effect",
      { phase: "effect", playerId, card: destroyed, sourceCard: card, target }
    );
    helpers.grantAdditionalAttack(playerId, card.instanceId, 1);
  }
});

registerTroopAttackEffect("pitsuka_d4_attack_gain_aura", ({ state, playerId, card }) => {
  const roll = rollDie(4);
  if (roll === 4) gainAuraMutable(state, playerId, 1);
  addLog(state, "PitSuka tira un d4: " + roll + ".", "effect", { phase: "effect", playerId, card });
});

registerTroopAttackEffect("bisio_bankai_spells_graveyards_attack_omega", ({ state, playerId, card }) => {
  const count = state.players.reduce((sum, player) => sum + player.graveyard.filter(item => cardType(item) === "spell").length, 0);
  addOmegaMutable(card, count, "turn");
  addLog(state, "Bisio Bankai guadagna +" + count + " Omega fino a fine turno per le Spell nei cimiteri.", "effect", { phase: "effect", playerId, card });
});

registerTroopAttackEffect("josh_capoeira_d6_combat_omega", ({ state, playerId, card }) => {
  const roll = rollDie(6);
  addOmegaMutable(card, roll, "battle");
  addLog(state, "Josh Capoeira tira un d6 e guadagna +" + roll + " Omega fino alla fine della battaglia.", "effect", { phase: "effect", playerId, card });
});

registerTroopAttackEffect("samu_giovediddi_coin_cancel_attack", ({ state, playerId, card, attackContext }) => {
  const result = flipCoin();
  addLog(state, "Samu Giovediddi lancia una moneta: " + result + ".", "effect", { phase: "effect", playerId, card });
  if (result === "croce") attackContext.cancelled = true;
});

registerTroopDefenseEffect("giorgia_queen_attacked_shield_omega", ({ state, playerId, card }) => {
  addOmegaMutable(card, getPlayer(state, playerId).shields);
});

registerTroopDefenseEffect("criminal_pumped_coin_defender_reduce_attacker", ({ state, playerId, card, attackerCard }) => {
  if (flipCoin() === "testa") addOmegaMutable(attackerCard, -1);
});

registerTroopDefenseEffect("giorgia_gothic_doll_discard_negate_attack", ({ state, playerId, card, attackContext }) => {
  const player = getPlayer(state, playerId);
  const index = player.hand.findIndex(item => item.instanceId === String(attackContext?.defensePayment?.discardInstanceId || ""));
  if (index < 0) return;
  const discarded = player.hand.splice(index, 1)[0];
  player.graveyard.push(discarded);
  addOmegaMutable(attackContext.attackerCard, -1);
  attackContext.cancelled = true;
  addLog(state, "Giorgia Ghotic Girl scarta una carta, nega l'attacco e riduce di 1 l'Omega dell'attaccante.", "effect", { phase: "effect", playerId, card, sourceCard: discarded });
});

registerTroopDestroyedEffect("ivan_nosferatu_draw_on_destroy", ({ state, playerId, card }) => {
  drawCardsMutable(state, playerId, 1, card);
  addLog(state, "Ivan il Noaferatu viene distrutto e il suo controllore pesca una carta.", "effect", { phase: "effect", playerId, card });
});

registerTroopActivatedEffect("enry_goat_graveyard_bottom_omega_three", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const index = player.graveyard.findIndex(item => item.instanceId === String(options?.graveyardInstanceId || ""));
  if (index < 0) fail("ENRY_GOAT_GRAVEYARD_CARD_REQUIRED", "Scegli una carta dal tuo cimitero da mettere in fondo al mazzo.");
  const returned = player.graveyard.splice(index, 1)[0];
  player.deck.push(returned);
  addOmegaMutable(card, 3, "turn");
  addLog(state, "Enry Goat mette " + returned.name + " in fondo al mazzo e guadagna +3 Omega fino a fine turno.", "effect", { phase: "effect", playerId, card: returned, sourceCard: card });
});

registerTroopActivatedEffect("the_iacker_opponent_top_three_once_turn", ({ state, playerId, card, options }) => {
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  const top = opponent.deck.slice(0, 3);
  if (!top.length) {
    fail("IACKER_OPPONENT_DECK_EMPTY", "Il mazzo avversario è vuoto: The Iacker non può riordinare carte.");
  }
  const rawIds = Array.isArray(options?.orderedInstanceIds) ? options.orderedInstanceIds : [];
  // Array.from fills sparse slots too, preventing holes from being mistaken for a valid choice.
  const ids = Array.from(rawIds, value => String(value ?? "").trim());
  const validIds = new Set(top.map(item => item.instanceId));
  if (ids.length !== top.length
    || ids.some(id => !id)
    || new Set(ids).size !== top.length
    || ids.some(id => !validIds.has(id))) {
    fail("IACKER_ORDER_INVALID", "Devi scegliere una sola volta ciascuna delle " + top.length + " carte attualmente in cima al mazzo avversario.");
  }
  const reordered = ids.map(id => top.find(item => item.instanceId === id));
  opponent.deck.splice(0, top.length, ...reordered);
  addLog(state, "The Iacker guarda e riordina le prime " + top.length + " carte del mazzo avversario.", "effect", { phase: "effect", playerId, card, cards: reordered });
}, { oncePerTurn: true });

registerTroopAttackEffect("bera_demon_slayer_attack_fetch_spell_bottom_hand", ({ state, playerId, card, attackPayment }) => {
  const player = getPlayer(state, playerId);
  const spellIndex = player.deck.findIndex(item => item.instanceId === String(attackPayment?.deckSpellInstanceId || "") && cardType(item) === "spell");
  const fallbackIndex = spellIndex < 0 ? player.deck.findIndex(item => cardType(item) === "spell") : spellIndex;
  if (fallbackIndex < 0) {
    addLog(state, "Bera Demon Slayer non trova Spell nel mazzo.", "effect", { phase: "effect", playerId, card });
    return;
  }
  const spell = player.deck.splice(fallbackIndex, 1)[0];
  player.hand.push(spell);
  const bottomId = String(attackPayment?.bottomHandInstanceId || "");
  if (!bottomDeckCard(player, bottomId) && player.hand.length) player.deck.push(player.hand.shift());
  addLog(state, "Bera Demon Slayer aggiunge " + spell.name + " alla mano e mette una carta in fondo al mazzo.", "effect", { phase: "effect", playerId, card: spell, sourceCard: card });
});

registerTroopEndTurnEffect("chef_watson_end_turn_recover_spell_omega", ({ state, playerId, card }) => {
  const player = getPlayer(state, playerId);
  const index = player.graveyard.findIndex(item => cardType(item) === "spell");
  if (index >= 0) {
    const spell = player.graveyard.splice(index, 1)[0];
    player.hand.push(spell);
    addOmegaMutable(card, 1);
    addLog(state, "Chef Watson recupera " + spell.name + " e guadagna +1 Omega.", "effect", { phase: "effect", playerId, card: spell, sourceCard: card });
  }
});

// Spell: effetti immediati e di risposta.
registerSpellEffect("salva_anche_me_chef_recover_character", ({ state, controllerId, card, targets }) => {
  const player = getPlayer(state, controllerId);
  const index = player.graveyard.findIndex(item => item.instanceId === String(targets?.graveyardInstanceId || "") && isCharacterCard(item));
  if (index < 0) fail("SALVA_CHEF_TARGET_REQUIRED", "Scegli un personaggio dal tuo cimitero.");
  const recovered = player.graveyard.splice(index, 1)[0];
  player.hand.push(recovered);
  return { destination: "deck_bottom", recovered };
});


registerSpellEffect("final_battle_coin_combat_buff_or_discard", ({ state, controllerId, card, battle, helpers }) => {
  if (!battle || battle.target?.type !== "troop") {
    fail("FINAL_BATTLE_REQUIRES_CHARACTER_COMBAT", "Final Battle si gioca durante un combattimento tra due Truppe.");
  }
  if (battle.attackerId !== controllerId) {
    fail("FINAL_BATTLE_ATTACKER_REQUIRED", "Final Battle può essere attivata dal giocatore che sta attaccando con la propria Truppa.");
  }
  const player = getPlayer(state, controllerId);
  const opponent = getPlayer(state, battle.target.playerId);
  const attacker = getFieldCharacterAtSlot(player, battle.attackerSlot);
  const defender = getFieldCharacterAtSlot(opponent, battle.target.slotIndex);
  if (!attacker || cardType(attacker) !== "troop" || !defender || cardType(defender) !== "troop") {
    fail("FINAL_BATTLE_COMBATANTS_MISSING", "Final Battle richiede due Truppe ancora presenti sul terreno.");
  }
  const result = flipCoin();
  addLog(state, "Final Battle lancia una moneta: " + result + ".", "effect", {
    phase: "effect", playerId: controllerId, card, cards: [attacker, defender]
  });
  if (result === "testa") {
    const currentOmega = effectiveOmegaValue(state, controllerId, attacker);
    addOmegaMutable(attacker, currentOmega, "turn");
    const currentAttackAllowance = getTroopAttackAllowance(state, controllerId, attacker);
    const extraAttacks = Math.max(0, 3 - currentAttackAllowance);
    if (extraAttacks > 0) helpers.grantAdditionalAttack(controllerId, attacker.instanceId, extraAttacks);
    state.delayedDestruction = state.delayedDestruction || [];
    state.delayedDestruction.push({
      instanceId: attacker.instanceId,
      ownerId: controllerId,
      activatorId: controllerId,
      dueTurnNumber: state.turnNumber,
      sourceCard: card
    });
    addLog(state, "Final Battle fa raddoppiare l'Omega di " + attacker.name + " e gli assegna attacchi aggiuntivi fino a 3 totali. La Truppa sarà distrutta alla fine del turno.", "effect", {
      phase: "effect", playerId: controllerId, card: attacker, sourceCard: card
    });
  } else {
    addOmegaMutable(defender, -3);
    if (opponent.hand.length) {
      state.pendingRuleResolution = {
        type: "final_battle_discard_choice",
        playerId: opponent.id,
        sourceCardInstanceId: card.instanceId
      };
      addLog(state, "Final Battle: " + defender.name + " perde 3 Omega. " + opponent.name + " deve scegliere una carta dalla propria mano da scartare.", "effect", {
        phase: "effect", playerId: opponent.id, card: defender, sourceCard: card
      });
    } else {
      addLog(state, "Final Battle: " + defender.name + " perde 3 Omega; " + opponent.name + " non ha carte in mano da scartare.", "effect", {
        phase: "effect", playerId: controllerId, card: defender, sourceCard: card
      });
    }
  }
});

registerSpellEffect("you_are_next_goat_roll_extra_attack", ({ state, controllerId, card, battle, helpers }) => {
  const attack = battle || state.battle?.attack;
  if (!attack) fail("YOU_ARE_NEXT_REQUIRES_ATTACK", "You are next, GOAT si attiva durante un attacco.");
  const player = getPlayer(state, attack.attackerId);
  const attacker = getFieldCharacterAtSlot(player, attack.attackerSlot);
  if (!attacker) return;
  const roll = rollDie(6);
  addLog(state, "You are next, GOAT tira un d6: " + roll + ".", "effect", { phase: "effect", playerId: controllerId, card });
  if (roll >= 3) helpers.grantAdditionalAttack(attack.attackerId, attacker.instanceId, 1);
});

registerSpellEffect("furiosa_e_nei_guai_negate_attack_reduce_omega", ({ state, controllerId, card, battle }) => {
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "Furiosa è nei guai! si gioca quando l'avversario dichiara un attacco.");
  battle.cancelled = true;
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  if (attacker) addOmegaMutable(attacker, -1);
  addLog(state, "Furiosa è nei guai! nega l'attacco e riduce di 1 Omega l'attaccante.", "effect", { phase: "effect", playerId: controllerId, card, sourceCard: attacker });
});

registerSpellEffect("guardare_ma_non_toccare_reveal_negate_attack", ({ state, controllerId, card, battle }) => {
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "Guardare ma non toccare si gioca quando l'avversario dichiara un attacco.");
  const player = getPlayer(state, controllerId);
  battle.cancelled = true;
  addLog(state, player.name + " rivela la propria mano e nega l'attacco con Guardare ma non toccare.", "effect", { phase: "effect", playerId: controllerId, card, cards: player.hand });
});

registerSpellEffect("who_is_she_shields_attack_omega", ({ state, controllerId, card, battle }) => {
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "Who is she? si attiva dopo la dichiarazione di un attacco.");
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  if (attacker) addOmegaMutable(attacker, getPlayer(state, controllerId).shields, "turn");
});

registerSpellEffect("mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy", ({ state, controllerId, card, battle }) => {
  if (!battle || battle.attackerId === controllerId || battle.target?.type !== "troop" || battle.target.playerId !== controllerId) {
    fail("MAI_FARE_ARRABBIARE_REQUIRES_DEFENSE", "Attiva Mai fare arrabbiare la sposa quando una Truppa avversaria attacca una tua Truppa.");
  }
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  const defender = getFieldCharacterAtSlot(getPlayer(state, controllerId), battle.target.slotIndex);
  if (!attacker || cardType(attacker) !== "troop" || !defender || cardType(defender) !== "troop") {
    fail("MAI_FARE_ARRABBIARE_REQUIRES_TROOP_COMBAT", "L'effetto richiede un combattimento tra due Truppe.");
  }
  if (!Array.isArray(battle.maiFareArrabbiareLaSposaReactions)) battle.maiFareArrabbiareLaSposaReactions = [];
  battle.maiFareArrabbiareLaSposaReactions.push({
    controllerId,
    opponentId: battle.attackerId,
    defenderInstanceId: defender.instanceId,
    sourceCard: { ...card }
  });
  addLog(state, "Mai fare arrabbiare la sposa prepara la sua reazione: se la Truppa avversaria distrugge la tua, pescherai e rivelerai una carta.", "effect", {
    phase: "effect", playerId: controllerId, card
  });
});

registerSpellEffect("my_secret_part_2_recycle_cancel_attack_mill", ({ state, controllerId, card, battle, targets }) => {
  const attacker = battle ? getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot) : null;
  if (!battle || battle.attackerId === controllerId || !attacker || cardType(attacker) !== "troop") {
    fail("MY_SECRET_PART_2_REQUIRES_OPPONENT_ATTACK", "My Secret pt. 2 si attiva quando una Truppa avversaria dichiara un attacco.");
  }
  const player = getPlayer(state, controllerId);
  const graveIndex = player.graveyard.findIndex(item => item.instanceId === String(targets?.graveyardInstanceId || ""));
  if (graveIndex < 0) fail("MY_SECRET_PART_2_GRAVEYARD_CARD_REQUIRED", "Scegli una carta dal tuo cimitero da rimescolare in fondo al mazzo.");
  const [recycled] = player.graveyard.splice(graveIndex, 1);
  player.deck.push(recycled);
  battle.cancelled = true;
  const opponent = getPlayer(state, battle.attackerId);
  const milled = opponent.deck.length ? opponent.deck.shift() : null;
  if (milled) opponent.graveyard.push(milled);
  addLog(state, "My Secret pt. 2 rimescola " + recycled.name + " in fondo al tuo mazzo, annulla l'attacco e manda " + (milled?.name || "nessuna carta: il mazzo avversario è vuoto") + " al cimitero avversario.", "effect", {
    phase: "effect", playerId: controllerId, card, cards: [recycled, ...(milled ? [milled] : [])]
  });
});

registerSpellEffect("ti_presto_5_euro_reveal_omega_and_extra_attack", ({ state, controllerId, card, battle, targets }) => {
  if (!battle || battle.target?.type !== "troop") {
    fail("TI_PRESTO_5_EURO_REQUIRES_TROOP_COMBAT", "Ti presto 5 euro si attiva quando una tua Truppa combatte una Truppa avversaria.");
  }
  const player = getPlayer(state, controllerId);
  const ownIsAttacker = battle.attackerId === controllerId;
  const ownIsDefender = battle.target?.playerId === controllerId;
  if (!ownIsAttacker && !ownIsDefender) {
    fail("SPELL_WRONG_CONTROLLER", "Ti presto 5 euro può essere attivata soltanto quando una tua Truppa è coinvolta nel combattimento.");
  }
  const revealed = player.hand.find(item => item.instanceId === String(targets?.revealCharacterInstanceId || "") && isCharacterCard(item));
  if (!revealed) fail("TI_PRESTO_5_EURO_REVEAL_REQUIRED", "Rivela una carta Personaggio dalla tua mano.");
  const ownTroop = ownIsAttacker
    ? getFieldCharacterAtSlot(player, battle.attackerSlot)
    : getFieldCharacterAtSlot(player, battle.target.slotIndex);
  const opponentTroop = ownIsAttacker
    ? getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex)
    : getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  if (!ownTroop || cardType(ownTroop) !== "troop" || !opponentTroop || cardType(opponentTroop) !== "troop") {
    fail("TI_PRESTO_5_EURO_REQUIRES_TROOP_COMBAT", "L'effetto richiede un combattimento tra due Truppe.");
  }
  const bonus = omegaValue(revealed);
  addOmegaMutable(ownTroop, bonus);
  battle.tiPresto5EuroExtraAttack = {
    playerId: controllerId,
    troopInstanceId: ownTroop.instanceId,
    opposingTroopInstanceId: opponentTroop.instanceId,
    sourceCard: { ...card }
  };
  addLog(state, "Ti presto 5 euro rivela " + revealed.name + ": " + ownTroop.name + " guadagna +" + bonus + " Omega.", "card_revealed", {
    phase: "effect", playerId: controllerId, card: revealed, sourceCard: card, cards: [revealed]
  });
});

registerSpellEffect("giavengers_own_family_plus_three_omega", ({ state, controllerId, card }) => {
  const player = getPlayer(state, controllerId);
  const eligibleFamilies = new Set(["ste", "chef", "mary"]);
  const affected = (player.troops || []).filter(troop =>
    troop && eligibleFamilies.has(String(troop.character_family ?? troop.characterFamily ?? "").trim().toLowerCase())
  );
  affected.forEach(troop => addOmegaMutable(troop, 3, "turn"));
  addLog(state, "GiAvengers assegna +3 Omega fino alla fine del turno alle tue Truppe delle famiglie Ste, Chef e Mary.", "effect", {
    phase: "effect", playerId: controllerId, card, cards: affected
  });
});

registerSpellEffect("my_secret_reveal_character_reduce_attacker_omega", ({ state, controllerId, card, battle, targets }) => {
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "My Secret si gioca quando l'avversario dichiara un attacco.");
  const player = getPlayer(state, controllerId);
  const revealed = player.hand.find(item => item.instanceId === String(targets?.revealCharacterInstanceId || "") && isCharacterCard(item));
  if (!revealed) fail("MY_SECRET_REVEAL_REQUIRED", "Rivela una carta personaggio dalla tua mano.");
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  if (attacker) addOmegaMutable(attacker, -3);
  const remainingOmega = attacker ? omegaValue(attacker) : 0;
  addLog(state, "My Secret rivela " + revealed.name + " e riduce di 3 Omega il personaggio attaccante: restano " + remainingOmega + " Omega.", "effect", {
    phase: "effect", playerId: controllerId, card: revealed, sourceCard: card
  });
});

registerSpellEffect("i_am_the_blade_destroy_defender_draw", ({ state, controllerId, card, battle }) => {
  if (!battle || battle.target?.type !== "troop") fail("SPELL_REQUIRES_CHARACTER_COMBAT", "I Am The Blade si gioca durante un combattimento tra personaggi.");
  const defender = getPlayer(state, battle.target.playerId);
  const destroyed = moveFieldCharacterToGraveyard(defender, battle.target.slotIndex, state);
  if (destroyed) addLog(state, destroyed.name + " viene distrutto da I Am The Blade.", "effect", { phase: "effect", playerId: controllerId, card: destroyed, sourceCard: card });
  drawCardsMutable(state, getOtherPlayerId(state, controllerId), 1, card);
});

registerSpellEffect("l_ascensione_graveyard_shuffle_combat_omega", ({ state, controllerId, card, battle, targets }) => {
  if (!battle || battle.target?.type !== "troop") fail("SPELL_REQUIRES_CHARACTER_COMBAT", "L'ascensione si gioca durante un combattimento tra personaggi.");
  const player = getPlayer(state, controllerId);
  const ids = new Set(Array.isArray(targets?.graveyardInstanceIds) ? targets.graveyardInstanceIds.map(String) : []);
  const chosen = player.graveyard.filter(item => ids.has(item.instanceId));
  const chosenIds = new Set(chosen.map(item => item.instanceId));
  player.graveyard = player.graveyard.filter(item => !chosenIds.has(item.instanceId));
  player.deck.push(...chosen);
  shufflePlayerDeck(player);
  const troop = battle.attackerId === controllerId
    ? getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot)
    : battle.target.type === "troop" ? getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex) : null;
  if (troop) addOmegaMutable(troop, chosen.length, "turn");
  addLog(state, "L'ascensione rimescola " + chosen.length + " carte e assegna altrettanti punti Omega.", "effect", { phase: "effect", playerId: controllerId, card, cards: chosen });
});

registerSpellEffect("mary_holmes_vs_swap_combat_omega", ({ state, controllerId, card, battle }) => {
  if (!battle || battle.target?.type !== "troop") fail("SPELL_REQUIRES_CHARACTER_COMBAT", "Mary Holmes vs ??? si gioca durante un combattimento tra personaggi.");
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  const defender = getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex);
  if (!attacker || !defender) return;
  const attackerOmega = omegaValue(attacker);
  const defenderOmega = omegaValue(defender);
  setOmegaValueMutable(attacker, defenderOmega);
  setOmegaValueMutable(defender, attackerOmega);
  addLog(state, "Mary Holmes vs ??? scambia i valori Omega dei due personaggi.", "effect", { phase: "effect", playerId: controllerId, card, cards: [attacker, defender] });
});

registerSpellEffect("possessione_mill_reduce_enemy_omega", ({ state, controllerId, card, battle, targets }) => {
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "Possessione si gioca durante un combattimento.");
  const player = getPlayer(state, controllerId);
  const amount = Math.max(0, Math.min(3, Number(targets?.millCount ?? 3), player.deck.length));
  const milled = player.deck.splice(0, amount);
  player.graveyard.push(...milled);
  const victim = battle.attackerId !== controllerId
    ? getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot)
    : battle.target?.type === "troop" ? getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex) : null;
  if (victim) addOmegaMutable(victim, -milled.length);
  addLog(state, "Possessione manda " + milled.length + " carte al cimitero e riduce di altrettanti Omega il personaggio avversario.", "effect", { phase: "effect", playerId: controllerId, card, cards: milled, sourceCard: victim });
});

registerSpellEffect("non_si_molla_battle_revenge_coin", ({ state, controllerId, card, battle }) => {
  if (!battle || battle.target?.type !== "troop") {
    fail("NON_SI_MOLLA_REQUIRES_CHARACTER_COMBAT", "Non si molla si attiva soltanto durante un combattimento tra due Truppe.");
  }

  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot);
  const defender = getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex);
  if (!attacker || cardType(attacker) !== "troop" || !defender || cardType(defender) !== "troop") {
    fail("NON_SI_MOLLA_COMBATANTS_MISSING", "Non si molla richiede due Truppe ancora presenti sul campo quando l'effetto si risolve.");
  }

  const controllerIsAttacker = battle.attackerId === controllerId;
  const controllerIsDefender = battle.target.playerId === controllerId;
  if (!controllerIsAttacker && !controllerIsDefender) {
    fail("SPELL_WRONG_CONTROLLER", "Non si molla può essere giocata soltanto da uno dei due giocatori coinvolti nel combattimento.");
  }

  const ownTroop = controllerIsAttacker ? attacker : defender;
  const opposingTroop = controllerIsAttacker ? defender : attacker;
  const opposingPlayerId = controllerIsAttacker ? battle.target.playerId : battle.attackerId;

  if (!Array.isArray(battle.nonSiMollaReactions)) battle.nonSiMollaReactions = [];
  battle.nonSiMollaReactions.push({
    controllerId,
    ownTroopInstanceId: ownTroop.instanceId,
    opposingTroopInstanceId: opposingTroop.instanceId,
    opposingPlayerId,
    sourceCard: card
  });
  addLog(state, "Non si molla prepara la propria reazione: se la Truppa avversaria distrugge la tua, verrà lanciata una moneta.", "effect", {
    phase: "effect", playerId: controllerId, card
  });
});

registerSpellEffect("becoming_holmes_search_same_character_on_troop_destroy", ({ state, controllerId, card }) => {
  if (!Array.isArray(state.pendingTroopDestroyedSpellEffects)) state.pendingTroopDestroyedSpellEffects = [];
  const triggerId = String(controllerId) + ":" + String(card.instanceId || card.id || "becoming-holmes")
    + ":" + String(state.turnNumber || 0) + ":" + String(state.log.length);
  state.pendingTroopDestroyedSpellEffects.push({
    id: triggerId,
    controllerId,
    sourceCard: { ...card }
  });
  addLog(state, "Becoming Holmes prepara un effetto: alla prossima distruzione di una tua Truppa, aggiungerà alla mano una Truppa della stessa famiglia dal mazzo.", "effect", {
    phase: "effect", playerId: controllerId, card
  });
});

registerSpellEffect("lesbian_love_destroy_enemy_troops_if_exactly_two", ({ state, controllerId, card }) => {
  const player = getPlayer(state, controllerId);
  const controlledWomen = (player.troops || []).filter(isWomanTroop);
  if (controlledWomen.length !== 2) {
    fail(
      "LESBIAN_LOVE_REQUIRES_EXACTLY_TWO_WOMEN",
      "Lesbian Love si può risolvere soltanto se controlli esattamente 2 Truppe donna."
    );
  }

  const opponent = getPlayer(state, getOtherPlayerId(state, controllerId));
  const targetInstanceIds = (opponent.troops || []).filter(Boolean).map(troop => troop.instanceId);
  const destroyed = targetInstanceIds
    .map(instanceId => destroyTroopByInstance(state, opponent.id, instanceId, card))
    .filter(Boolean);
  addLog(state, "Lesbian Love distrugge tutte le " + destroyed.length + " Truppe controllate dall'avversario.", "effect", {
    phase: "effect", playerId: controllerId, card, cards: destroyed
  });
});

registerSpellEffect("l_inizio_della_fine_bounce_destroy", ({ state, controllerId, card, targets }) => {
  const player = getPlayer(state, controllerId);
  const opponent = getPlayer(state, getOtherPlayerId(state, controllerId));
  const own = getTroopByInstance(player, targets?.ownTroopInstanceId);
  const enemy = getTroopByInstance(opponent, targets?.enemyTroopInstanceId);
  if (!own || !enemy) fail("INIZIO_FINE_TARGETS_REQUIRED", "Scegli una tua Truppa e una Truppa avversaria.");
  const bounced = player.troops[own.slotIndex];
  player.troops[own.slotIndex] = null;
  player.hand.push(bounced);
  destroyTroopByInstance(state, opponent.id, enemy.card.instanceId, card);
  addLog(state, "L'inizio della fine riporta " + bounced.name + " in mano e distrugge " + enemy.card.name + ".", "effect", { phase: "effect", playerId: controllerId, card, cards: [bounced, enemy.card] });
});


registerEventEffect("my_secret_graveyard_bottom_buff_troop", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "My Secret è attivo: durante il proprio turno puoi mettere una carta dal cimitero in fondo al mazzo per dare +2 Omega a una tua Truppa fino alla fine del turno.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    const graveyardIndex = player.graveyard.findIndex(item => item.instanceId === String(options?.graveyardInstanceId || ""));
    if (graveyardIndex < 0) fail("MY_SECRET_GRAVEYARD_CARD_REQUIRED", "Scegli una carta presente nel tuo cimitero.");
    const target = getTroopByInstance(player, options?.targetTroopInstanceId);
    if (!target) fail("MY_SECRET_TROOP_REQUIRED", "Scegli una tua Truppa sul terreno.");
    const [returned] = player.graveyard.splice(graveyardIndex, 1);
    player.deck.push(returned);
    addOmegaMutable(target.card, 2, "turn");
    addLog(state, "My Secret rimette " + returned.name + " in fondo al mazzo e assegna +2 Omega a " + target.card.name + " fino alla fine del turno.", "effect", {
      phase: "effect", playerId, card: target.card, sourceCard: eventCard, cards: [returned]
    });
  }
});

registerEventEffect("furiosa_bounce_team_omega_debuff", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "Furiosa è nei guai! è attivo: durante il proprio turno puoi riportare una tua Truppa in mano per ridurre di 2 Omega tutte le Truppe avversarie fino alla fine del turno.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    const target = getTroopByInstance(player, options?.troopInstanceId);
    if (!target) fail("FURIOSA_BOUNCE_TROOP_REQUIRED", "Scegli una tua Truppa sul terreno da riportare in mano.");
    const [bounced] = player.troops.splice(target.slotIndex, 1, null);
    player.hand.push(bounced);
    const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
    const affected = (opponent.troops || []).filter(Boolean);
    affected.forEach(troop => addOmegaMutable(troop, -2, "turn"));
    addLog(state, "Furiosa è nei guai! riporta " + bounced.name + " in mano: tutte le Truppe avversarie perdono 2 Omega fino alla fine del turno.", "effect", {
      phase: "effect", playerId, card: bounced, sourceCard: eventCard, cards: affected
    });
  }
});

registerEventEffect("you_are_next_goat_kill_coin_extra_attack", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "You are next, goat. è attivo: quando una tua Truppa distrugge una Truppa avversaria in combattimento, lancia una moneta; testa assegna un attacco aggiuntivo.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  onCombatVictory: ({ state, eventCard, attack, attackingTroop, helpers }) => {
    // The benefit belongs to the active player on this turn, not necessarily
    // to the player who originally placed the shared Event in the zone.
    const activePlayerId = state.activePlayerId;
    if (attack?.attackerId !== activePlayerId || !attackingTroop) return;
    const result = flipCoin();
    addLog(state, "You are next, goat. lancia una moneta: " + result + ".", "effect", {
      phase: "effect", playerId: activePlayerId, card: eventCard, sourceCard: attackingTroop
    });
    if (result === "testa") helpers.grantAdditionalAttack(activePlayerId, attackingTroop.instanceId, 1);
  }
});

registerEventEffect("who_is_she_draw_dignitosa_mill", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "Who is she? è attivo: durante il proprio turno puoi pescare una carta; se è una Truppa Dignitosa o CMP, l'avversario manda la prima carta del proprio mazzo al cimitero.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  activateTurn: ({ state, playerId, eventCard }) => {
    const player = getPlayer(state, playerId);
    const drawn = drawCardsMutable(state, playerId, 1, eventCard);
    const card = drawn[0];
    if (!card || cardType(card) !== "troop" || !["dignitosa", "cmp"].includes(String(card.rarity_key || "").toLowerCase())) {
      addLog(state, card
        ? "Who is she? rivela " + card.name + ": non è una Truppa Dignitosa o CMP, quindi non manda carte avversarie al cimitero."
        : "Who is she? non può pescare: il tuo mazzo è vuoto.",
        "effect", { phase: "effect", playerId, card: card || eventCard, sourceCard: eventCard });
      return;
    }
    const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
    const milled = opponent.deck.length ? opponent.deck.splice(0, 1) : [];
    opponent.graveyard.push(...milled);
    addLog(state, milled.length
      ? "Who is she? rivela " + card.name + " e manda " + milled[0].name + " dalla cima del mazzo avversario al cimitero."
      : "Who is she? rivela " + card.name + ", ma il mazzo avversario è vuoto.",
      "effect", { phase: "effect", playerId, card, sourceCard: eventCard, cards: milled });
  }
});

registerEventEffect("guardare_ma_non_toccare_reveal_hand_spell_protection", {
  onEnter: ({ state, playerId, eventCard }) => {
    const player = getPlayer(state, playerId);
    addLog(state, player.name + " rivela la propria mano grazie a Guardare ma non toccare. Le sue Truppe sono protette dagli effetti delle Spell avversarie finché l'Evento resta in gioco.", "effect", {
      phase: "effect", playerId, card: eventCard, cards: player.hand
    });
  }
});

registerEventEffect("salva_anche_me_chef_spend_two_aura_recover_character", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "Salva anche me, Chef! è attivo: durante il proprio turno puoi tappare 2 Aura per recuperare un personaggio dal cimitero.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    if (Number(player.aura) < 2) fail("SALVA_CHEF_AURA_REQUIRED", "Servono 2 Aura disponibili per attivare Salva anche me, Chef!.");
    const index = player.graveyard.findIndex(item =>
      item.instanceId === String(options?.graveyardCharacterInstanceId || "") && isCharacterCard(item)
    );
    if (index < 0) fail("SALVA_CHEF_CHARACTER_REQUIRED", "Scegli un personaggio presente nel tuo cimitero.");
    player.aura -= 2;
    player.auraTapped = (Number(player.auraTapped) || 0) + 2;
    const [recovered] = player.graveyard.splice(index, 1);
    player.hand.push(recovered);
    addLog(state, player.name + " tappa 2 Aura e recupera " + recovered.name + " dal cimitero grazie a Salva anche me, Chef!.", "effect", {
      phase: "effect", playerId, card: recovered, sourceCard: eventCard
    });
  }
});

registerEventEffect("becoming_holmes_reveal_search_cmp_prophetic_bottom", {
  onEnter: ({ state, playerId, eventCard }) => addLog(state,
    "Becoming Holmes è attivo: durante il proprio turno puoi rivelare una carta personaggio Dignitosa o Non Dignitosa dalla mano per cercare una Truppa CMP o Profetica; poi metti una carta dalla mano in fondo al mazzo.",
    "effect", { phase: "effect", playerId, card: eventCard }),
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    const revealedIndex = player.hand.findIndex(item =>
      item.instanceId === String(options?.revealCharacterInstanceId || "")
      && cardType(item) === "troop"
      && ["dignitosa", "non-dignitosa"].includes(String(item.rarity_key || "").toLowerCase())
    );
    if (revealedIndex < 0) fail("BECOMING_HOLMES_REVEAL_REQUIRED", "Rivela una Truppa Dignitosa o Non Dignitosa dalla tua mano.");
    const deckIndex = player.deck.findIndex(item =>
      item.instanceId === String(options?.deckCardInstanceId || "")
      && cardType(item) === "troop"
      && ["cmp", "profetica"].includes(String(item.rarity_key || "").toLowerCase())
    );
    if (deckIndex < 0) fail("BECOMING_HOLMES_SEARCH_REQUIRED", "Scegli una Truppa CMP o Profetica dal tuo mazzo.");
    const revealed = player.hand[revealedIndex];
    const found = player.deck.splice(deckIndex, 1)[0];
    player.hand.push(found);
    addLog(state, player.name + " rivela " + revealed.name + " e aggiunge " + found.name + " dal mazzo alla mano grazie a Becoming Holmes.", "card_revealed", {
      phase: "effect", playerId, card: revealed, sourceCard: eventCard, cards: [revealed, found]
    });
    const bottomIndex = player.hand.findIndex(item => item.instanceId === String(options?.bottomHandInstanceId || ""));
    if (bottomIndex < 0) fail("BECOMING_HOLMES_BOTTOM_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
    const [bottom] = player.hand.splice(bottomIndex, 1);
    player.deck.push(bottom);
    addLog(state, "Becoming Holmes mette " + bottom.name + " in fondo al mazzo.", "effect", {
      phase: "effect", playerId, card: bottom, sourceCard: eventCard
    });
  }
});

// Eventi: attivazioni di turno, durata e trigger sulle dichiarazioni di attacco.
registerEventEffect("ti_presto_5_euro_draw_and_dignitosa_cmp_bonus", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Ti presto 5 euro è attivo: le Truppe Dignitose e CMP guadagnano subito +1 Omega. Il giocatore attivo pescherà una carta all'inizio di ogni turno.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  onTurnStart: ({ state, playerId, eventCard }) => {
    drawCardsMutable(state, playerId, 1, eventCard);
    addLog(state, "Ti presto 5 euro: il giocatore attivo pesca una carta aggiuntiva; le Truppe Dignitose e CMP hanno +1 Omega.", "effect", { phase: "effect", playerId, card: eventCard });
  }
});

registerEventEffect("mai_far_arrabbiare_la_sposa_three_activations", {
  onEnter: ({ state, playerId, eventCard }) => {
    state.eventZone.activationCount = 0;
    addLog(state, "Mai far arrabbiare la sposa è attivo: il giocatore attivo può usare il potere fino a 3 volte mentre l'Evento resta in gioco.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const event = state.eventZone;
    const player = getPlayer(state, playerId);
    if ((Number(event.activationCount) || 0) >= 3) fail("EVENT_ACTIVATIONS_EXHAUSTED", "L'Evento è già stato attivato tre volte.");
    const discardIndex = player.hand.findIndex(item => item.instanceId === String(options?.discardInstanceId || ""));
    const target = state.players.flatMap(owner => (owner.troops || []).map((item, slot) => item ? ({ owner, item, slot }) : null).filter(Boolean))
      .find(entry => entry.item.instanceId === String(options?.targetTroopInstanceId || ""));
    if (discardIndex < 0 || !target) fail("EVENT_ACTIVATION_TARGETS_REQUIRED", "Scarta una carta e scegli un personaggio in gioco.");
    const discarded = player.hand.splice(discardIndex, 1)[0];
    player.graveyard.push(discarded);
    addOmegaMutable(target.item, 3);
    event.activationCount = (Number(event.activationCount) || 0) + 1;
    addLog(state, target.item.name + " guadagna +3 Omega. Attivazioni: " + event.activationCount + "/3.", "effect", { phase: "effect", playerId, card: target.item, sourceCard: eventCard });
    if (event.activationCount >= 3) destroyEventMutable(state, { playerId, sourceCard: eventCard, reason: "destroyed" });
  }
});

registerEventEffect("final_battle_search_prophetic_then_bottom", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Final Battle è attivo: il giocatore attivo può recuperare una Profetica dal mazzo e poi mettere una carta in fondo.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    const index = player.deck.findIndex(item => item.instanceId === String(options?.deckCardInstanceId || "") && String(item.rarity_key || "") === "profetica");
    if (index < 0) fail("FINAL_BATTLE_PROPHECY_REQUIRED", "Scegli una carta Profetica dal tuo mazzo.");
    const found = player.deck.splice(index, 1)[0];
    player.hand.push(found);
    if (!bottomDeckCard(player, options?.bottomHandInstanceId)) fail("FINAL_BATTLE_BOTTOM_CARD_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
    addLog(state, "Final Battle recupera " + found.name + " e mette una carta in fondo al mazzo.", "effect", { phase: "effect", playerId, card: found, sourceCard: eventCard });
  }
});

registerEventEffect("scarta_la_prigione_discard_or_destroy", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Scarta la prigione, altrimenti… è attivo: all'inizio di ogni turno il giocatore deve scartare una carta oppure distruggere un proprio personaggio.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  onTurnStart: ({ state, playerId, eventCard }) => {
    state.pendingRuleResolution = {
      type: "scarta_la_prigione_choice",
      playerId,
      eventInstanceId: eventCard.instanceId,
      message: "Scarta una carta dalla mano oppure scegli un personaggio che controlli da distruggere."
    };
    addLog(state, "Scarta la prigione, altrimenti... richiede una scelta: scartare una carta oppure distruggere un personaggio controllato.", "effect", { phase: "effect", playerId, card: eventCard });
  }
});

registerEventEffect("ci_rivedremo_put_bottom_recover_character", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Ci rivedremo, lo prometto è attivo: durante il proprio turno puoi recuperare un personaggio dal cimitero mettendo una carta dalla mano in fondo al mazzo.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const player = getPlayer(state, playerId);
    if (!bottomDeckCard(player, options?.bottomHandInstanceId)) fail("CI_RIVEDREMO_BOTTOM_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
    const index = player.graveyard.findIndex(item => item.instanceId === String(options?.graveyardCharacterInstanceId || "") && isCharacterCard(item));
    if (index < 0) fail("CI_RIVEDREMO_CHARACTER_REQUIRED", "Scegli un personaggio dal cimitero.");
    const recovered = player.graveyard.splice(index, 1)[0];
    player.hand.push(recovered);
    addLog(state, "Ci rivedremo, lo prometto recupera " + recovered.name + " dal cimitero.", "effect", { phase: "effect", playerId, card: recovered, sourceCard: eventCard });
  }
});

registerEventEffect("momento_game_spend_aura_extra_attack", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Momento Game è attivo: durante il proprio turno il giocatore attivo può spendere 1 Aura per ottenere un attacco aggiuntivo.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  activateTurn: ({ state, playerId, eventCard, options, helpers }) => {
    const player = getPlayer(state, playerId);
    const selected = getTroopByInstance(player, options?.troopInstanceId);
    if (!selected) fail("MOMENTO_GAME_TROOP_REQUIRED", "Scegli una tua Truppa sul terreno.");
    if (player.aura < 1) fail("MOMENTO_GAME_AURA_REQUIRED", "Serve 1 Aura disponibile.");
    player.aura -= 1;
    player.auraTapped = (Number(player.auraTapped) || 0) + 1;
    helpers.grantAdditionalAttack(playerId, selected.card.instanceId, 1);
    addLog(state, "Momento Game assegna un attacco addizionale a " + selected.card.name + ".", "effect", { phase: "effect", playerId, card: selected.card, sourceCard: eventCard });
  }
});

registerEventEffect("pit_niente_criminal_cup_no_shield_attacks", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Pit Niente Criminal Cup è attivo: nessun giocatore può attaccare gli scudi finché questo Evento resta nella Zona Evento.", "effect", { phase: "effect", playerId, card: eventCard });
  }
});

registerEventEffect("goffis_dynasty_family_bonus_recycle_opponent_grave", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "Goffis' Dynasty è attivo: le famiglie Furiosa, Giorgia, Ivan e Criminal guadagnano +1 Omega; puoi inoltre rimescolare una carta dal cimitero avversario.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  activateTurn: ({ state, playerId, eventCard, options }) => {
    const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
    const index = opponent.graveyard.findIndex(item => item.instanceId === String(options?.opponentGraveyardInstanceId || ""));
    if (index < 0) fail("GOFFIS_DYNASTY_TARGET_REQUIRED", "Scegli una carta dal cimitero avversario.");
    const chosen = opponent.graveyard.splice(index, 1)[0];
    opponent.deck.push(chosen);
    shufflePlayerDeck(opponent);
    addLog(state, chosen.name + " viene rimescolata nel mazzo avversario grazie a Goffi's Dynasty.", "effect", { phase: "effect", playerId, card: chosen, sourceCard: eventCard });
  }
});

registerEventEffect("my_secret_part_2_reveal_negate_attack", {
  onEnter: ({ state, playerId, eventCard }) => {
    addLog(state, "My Secret Parte 2 è attivo: quando l'avversario dichiara un attacco, la mano viene rivelata e l'attacco viene annullato.", "effect", { phase: "effect", playerId, card: eventCard });
  },
  onAttackDeclared: ({ state, playerId, eventCard, attackContext }) => {
    if (attackContext.attackerId === playerId) return;
    const owner = getPlayer(state, playerId);
    attackContext.cancelled = true;
    addLog(state, owner.name + " rivela la mano e nega l'attacco con My Secret Parte 2.", "effect", { phase: "effect", playerId, card: eventCard, cards: owner.hand });
  }
});

// Abilità dei Commander attivabili dalla zona Commander.
registerCommanderActivatedEffect("el_pharaon_recycle_grave_gain_aura", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const index = player.graveyard.findIndex(item => item.instanceId === String(options?.graveyardInstanceId || ""));
  if (index < 0) fail("COMMANDER_GRAVE_CARD_REQUIRED", "Scegli una carta dal tuo cimitero.");
  const returned = player.graveyard.splice(index, 1)[0];
  player.deck.push(returned);
  gainAuraMutable(state, playerId, 1);
  addLog(state, player.name + " recupera 1 Aura grazie a El Pharaon Ramon.", "effect", { phase: "effect", playerId, card: returned, sourceCard: card });
}, { oncePerTurn: true });

registerCommanderActivatedEffect("bera_e_kuma_bottom_up_to_two_draw_same", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const ids = new Set(Array.isArray(options?.handInstanceIds) ? options.handInstanceIds.map(String).slice(0, 2) : []);
  const chosen = player.hand.filter(item => ids.has(item.instanceId));
  player.hand = player.hand.filter(item => !ids.has(item.instanceId));
  player.deck.push(...chosen);
  drawCardsMutable(state, playerId, chosen.length, card);
});

registerCommanderActivatedEffect("criminal_dux_discard_team_buff", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const index = player.hand.findIndex(item => item.instanceId === String(options?.discardInstanceId || ""));
  if (index < 0) fail("COMMANDER_DISCARD_REQUIRED", "Scegli una carta dalla mano da scartare.");
  player.graveyard.push(player.hand.splice(index, 1)[0]);
  const affected = characterCards(player).filter(item => ["dignitosa", "non-dignitosa"].includes(String(item.rarity_key || "")));
  affected.forEach(item => addOmegaMutable(item, 1, "turn"));
  addLog(state, "Criminal Dux assegna +1 Omega ai personaggi Dignitosi e Non Dignitosi.", "effect", { phase: "effect", playerId, card, cards: affected });
});

registerCommanderActivatedEffect("stefano_montezuma_pay_aura_draw_bottom", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  if (player.aura < 1) fail("COMMANDER_AURA_REQUIRED", "Serve 1 Aura disponibile.");
  player.aura -= 1;
  player.auraTapped = (Number(player.auraTapped) || 0) + 1;
  drawCardsMutable(state, playerId, 1, card);
  if (!bottomDeckCard(player, options?.bottomHandInstanceId)) fail("COMMANDER_BOTTOM_CARD_REQUIRED", "Scegli una carta dalla mano da mettere in fondo al mazzo.");
});

registerCommanderActivatedEffect("vullo_trumpo_pay_aura_mill_opponent", ({ state, playerId, card }) => {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  if (player.aura < 1) fail("COMMANDER_AURA_REQUIRED", "Serve 1 Aura disponibile.");
  player.aura -= 1;
  player.auraTapped = (Number(player.auraTapped) || 0) + 1;
  if (opponent.deck.length) opponent.graveyard.push(opponent.deck.shift());
  addLog(state, "Vullo Trumpo manda la prima carta del mazzo avversario al cimitero.", "effect", { phase: "effect", playerId, card });
});

registerCommanderActivatedEffect("lady_furiosa_commander_discard_pressure", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const opponent = getPlayer(state, getOtherPlayerId(state, playerId));
  const index = player.hand.findIndex(item => item.instanceId === String(options?.discardInstanceId || ""));
  if (index < 0) fail("COMMANDER_DISCARD_REQUIRED", "Scegli una carta dalla tua mano da scartare.");

  const discarded = player.hand.splice(index, 1)[0];
  player.graveyard.push(discarded);
  addLog(state, player.name + " scarta " + discarded.name + " per l'abilità di Lady Furiosa.", "effect", {
    phase: "effect", playerId, card: discarded, sourceCard: card
  });

  if (opponent.hand.length > 0) {
    state.pendingRuleResolution = {
      type: "lady_furiosa_discard_choice",
      playerId: opponent.id,
      commanderPlayerId: playerId,
      commanderInstanceId: card.instanceId
    };
    addLog(state, opponent.name + " deve scegliere se scartare una carta dalla propria mano oppure mandare le prime due carte del mazzo al cimitero grazie a Lady Furiosa.", "effect", {
      phase: "effect", playerId: opponent.id, card
    });
    return;
  }

  const milled = opponent.deck.splice(0, 2);
  opponent.graveyard.push(...milled);
  addLog(state, opponent.name + (milled.length
    ? " non ha carte in mano e manda " + milled.length + " carte dalla cima del mazzo al cimitero per Lady Furiosa."
    : " non ha carte in mano né nel mazzo da scartare per Lady Furiosa."), "effect", {
    phase: "effect", playerId: opponent.id, card, cards: milled
  });
});

registerCommanderActivatedEffect("iaio_e_bisio_hand_bottom_team_omega", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const ids = new Set(Array.isArray(options?.handInstanceIds) ? options.handInstanceIds.map(String).slice(0, 2) : []);
  const chosen = player.hand.filter(item => ids.has(item.instanceId));
  player.hand = player.hand.filter(item => !ids.has(item.instanceId));
  player.deck.push(...chosen);
  const affected = characterCards(player);
  affected.forEach(item => addOmegaMutable(item, chosen.length));
  addLog(state, "Iaio e Bisio assegna +" + chosen.length + " Omega a tutti i tuoi personaggi.", "effect", { phase: "effect", playerId, card, cards: affected });
});

registerCommanderActivatedEffect("ivan_kira_pay_two_delayed_destroy", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  if (player.aura < 2) fail("COMMANDER_AURA_REQUIRED", "Servono 2 Aura disponibili.");
  const targetId = String(options?.targetTroopInstanceId || "");
  const targetEntry = state.players.flatMap(owner => (owner.troops || []).filter(Boolean).map(item => ({ owner, item }))).find(entry => entry.item.instanceId === targetId);
  if (!targetEntry) fail("COMMANDER_TARGET_REQUIRED", "Scegli un personaggio sul terreno.");
  player.aura -= 2;
  player.auraTapped = (Number(player.auraTapped) || 0) + 2;
  state.delayedDestruction = state.delayedDestruction || [];
  state.delayedDestruction.push({ instanceId: targetId, ownerId: targetEntry.owner.id, activatorId: playerId, dueTurnNumber: state.turnNumber + 2, sourceCard: card });
  addLog(state, targetEntry.item.name + " sarà distrutto alla fine del prossimo turno.", "effect", { phase: "effect", playerId, card: targetEntry.item, sourceCard: card });
}, { oncePerTurn: true });

registerCommanderFieldActivatedEffect("giorgia_darco_destroy_event_gain_omega", ({ state, playerId, card }) => {
  if (!state.eventZone?.card) fail("GIOGIA_DARCO_EVENT_REQUIRED", "Non c'è una carta Evento sul terreno da distruggere.");
  destroyEventMutable(state, { playerId, sourceCard: card, reason: "destroyed" });
  addOmegaMutable(card, 1);
  addLog(state, "Giorgia D'Arco distrugge l'Evento in gioco e guadagna +1 Omega.", "effect", { phase: "effect", playerId, card });
}, { oncePerTurn: true });

registerCommanderEnterEffect("el_pharaon_team_omega_on_enter", ({ state, controllerId, card }) => {
  const player = getPlayer(state, controllerId);
  const affected = characterCards(player).filter(item => item.instanceId !== card.instanceId);
  affected.forEach(item => addOmegaMutable(item, 1));
  addLog(state, "El Pharaon Ramon assegna +1 Omega ai tuoi altri personaggi.", "effect", { phase: "effect", playerId: controllerId, card, cards: affected });
});

registerCommanderEnterEffect("bera_e_kuma_each_player_bottom_grave", ({ state, controllerId, card, options }) => {
  const owner = getPlayer(state, controllerId);
  if (owner.graveyard.length) {
    const ownId = String(options?.graveyardInstanceId || "");
    const ownIndex = owner.graveyard.findIndex(item => item.instanceId === ownId);
    if (ownIndex < 0) fail("BERA_KUMA_OWN_GRAVEYARD_CHOICE_REQUIRED", "Scegli una carta dal tuo cimitero da mettere in fondo al mazzo.");
    const ownCard = owner.graveyard.splice(ownIndex, 1)[0];
    owner.deck.push(ownCard);
    addLog(state, owner.name + " rimette " + ownCard.name + " in fondo al mazzo grazie a Bera e Kuma.", "effect", { phase: "effect", playerId: controllerId, card: ownCard, sourceCard: card });
  }
  const opponent = getPlayer(state, getOtherPlayerId(state, controllerId));
  if (opponent.graveyard.length) {
    state.pendingRuleResolution = {
      type: "bera_e_kuma_graveyard_choice",
      playerId: opponent.id,
      commanderPlayerId: controllerId,
      commanderInstanceId: card.instanceId
    };
    addLog(state, opponent.name + " deve scegliere una carta dal proprio cimitero per Bera e Kuma.", "effect", { phase: "effect", playerId: opponent.id, card });
  } else {
    addLog(state, "Bera e Kuma: l'avversario non ha carte nel cimitero da rimettere nel mazzo.", "effect", { phase: "effect", playerId: controllerId, card });
  }
});

registerCommanderEnterEffect("vullo_trumpo_coin_discard_or_destroy", ({ state, controllerId, card }) => {
  const opponent = getPlayer(state, getOtherPlayerId(state, controllerId));
  const result = flipCoin();
  addLog(state, "Vullo Trumpo lancia una moneta: " + result + ".", "effect", { phase: "effect", playerId: controllerId, card });
  if (result !== "testa") return;
  if (!opponent.hand.length && !(opponent.troops || []).some(Boolean)) return;
  state.pendingRuleResolution = {
    type: "vullo_trumpo_choice",
    playerId: opponent.id,
    commanderPlayerId: controllerId,
    commanderInstanceId: card.instanceId
  };
  addLog(state, opponent.name + " deve scegliere come risolvere l'effetto di Vullo Trumpo.", "effect", { phase: "effect", playerId: opponent.id, card });
});

registerCommanderFieldActivatedEffect("lady_furiosa_commander_recover_spell_mill", ({ state, playerId, card, options }) => {
  const player = getPlayer(state, playerId);
  const index = player.graveyard.findIndex(item => item.instanceId === String(options?.graveyardSpellInstanceId || "") && cardType(item) === "spell");
  if (index < 0) fail("LADY_FURIOSA_SPELL_REQUIRED", "Scegli una Spell dal tuo cimitero.");
  const spell = player.graveyard.splice(index, 1)[0];
  player.hand.push(spell);
  if (player.deck.length) player.graveyard.push(player.deck.shift());
  addLog(state, "Lady Furiosa recupera una Spell e manda la prima carta del mazzo al cimitero.", "effect", { phase: "effect", playerId, card: spell, sourceCard: card });
}, { oncePerTurn: true });

registerCommanderEnterEffect("re_stregone_recover_event_from_graveyard", ({ state, controllerId, card, options }) => {
  const player = getPlayer(state, controllerId);
  const wantedInstanceId = String(options?.graveyardEventInstanceId || "");
  if (!wantedInstanceId) return;
  const index = player.graveyard.findIndex(item =>
    item.instanceId === wantedInstanceId && cardType(item) === "event"
  );
  if (index < 0) fail("RE_STREGONE_EVENT_REQUIRED", "Scegli una carta Evento ancora presente nel tuo cimitero.");
  const recovered = player.graveyard.splice(index, 1)[0];
  player.hand.push(recovered);
  addLog(state, "Re Stregone recupera " + (recovered.name || "un Evento") + " dal cimitero alla mano.", "effect", {
    phase: "effect", playerId: controllerId, card: recovered, sourceCard: card
  });
});

export function registerCommanderPassiveEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_COMMANDER_PASSIVE_REGISTRATION", "Per registrare l'abilità passiva servono un ID e una funzione.");
  }
  COMMANDER_PASSIVE_EFFECTS.set(key, handler);
  return () => COMMANDER_PASSIVE_EFFECTS.delete(key);
}

export function registerCommanderEnterEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_COMMANDER_ENTER_REGISTRATION", "Per registrare l'abilità all'ingresso servono un ID e una funzione.");
  }
  COMMANDER_ENTER_EFFECTS.set(key, handler);
  return () => COMMANDER_ENTER_EFFECTS.delete(key);
}

/**
 * Le abilità passive restano attive finché il Commander non è nel cimitero.
 * Ogni handler restituisce modificatori di regola, che il livello partita
 * potrà applicare al contesto dell'azione in corso.
 */
function markEffectUsed(card, effectKey, turnNumber) {
  card.effectUseByTurn = card.effectUseByTurn || {};
  if (card.effectUseByTurn[effectKey] === turnNumber) return false;
  card.effectUseByTurn[effectKey] = turnNumber;
  return true;
}

export function activateCommanderAbility(state, playerId, options = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  const commander = player.commander;
  if (!commander || commander.zone !== "commander") fail("COMMANDER_NOT_IN_COMMAND_ZONE", "Questa abilità è disponibile soltanto quando il Commander è fuori dal campo.");
  const key = String(commander.card.commander_activated_effect_id || "");
  if (["giorgia_darco_replace_draw_two", "re_stregone_reveal_event_extra_draw", "re_stregone_optional_reveal_non_troop_draw"].includes(key)) {
    fail("COMMANDER_ABILITY_AUTOMATIC", "L'effetto di questo Commander si attiva automaticamente durante la fase di pesca e non può essere attivato manualmente.");
  }
  const registered = COMMANDER_ACTIVATED_EFFECTS.get(key);
  if (!key || !registered) fail("COMMANDER_ABILITY_NOT_REGISTERED", "L'abilità fuori dal campo di questo Commander non è disponibile nel motore.");
  if (registered.oncePerTurn && !markEffectUsed(commander.card, key, next.turnNumber)) fail("COMMANDER_ABILITY_ALREADY_USED", "Hai già utilizzato questa abilità Commander in questo turno.");
  registered.handler({ state: next, playerId, card: commander.card, options: options || {} });
  addLog(next, player.name + " attiva l'abilità fuori dal campo di " + commander.card.name + ".", "effect", { phase: "effect", playerId, card: commander.card });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function activateCommanderFieldAbility(state, playerId, options = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  const commander = player.commander;
  if (!commander || commander.zone !== "field") fail("COMMANDER_NOT_ON_FIELD", "Il Commander deve essere sul campo per usare questa abilità.");
  const key = String(commander.card.commander_field_activated_effect_id || "");
  const registered = COMMANDER_FIELD_ACTIVATED_EFFECTS.get(key);
  if (!key || !registered) fail("COMMANDER_FIELD_ABILITY_NOT_REGISTERED", "Questo Commander non ha un'abilità attivabile registrata sul campo.");
  if (registered.oncePerTurn && !markEffectUsed(commander.card, key, next.turnNumber)) fail("COMMANDER_FIELD_ABILITY_ALREADY_USED", "Hai già usato questa abilità in questo turno.");
  registered.handler({ state: next, playerId, card: commander.card, options: options || {} });
  addLog(next, player.name + " attiva l'abilità sul campo di " + commander.card.name + ".", "effect", { phase: "effect", playerId, card: commander.card });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function resolveTroopDefenseAbility(state, defenderId, troopInstanceId, options = {}) {
  const next = cloneState(state);
  ensureActiveGame(next);
  const battle = next.battle;
  if (next.phase !== "battle_response" || !battle) fail("NO_BATTLE_WINDOW", "Non è aperta una finestra di combattimento.");
  if (battle.priorityPlayerId !== defenderId || battle.attack?.target?.type !== "troop" || battle.attack.target.playerId !== defenderId) {
    fail("NO_DEFENSE_PRIORITY", "Non hai la priorità per rispondere a questo attacco.");
  }
  if ((battle.stack || []).length > 0) {
    fail("DEFENSE_ABILITY_CHAIN_OPEN", "Completa prima la catena di Spell: Giorgia Gothic Doll può annullare l'attacco soltanto quando la catena è vuota.");
  }
  const defender = getPlayer(next, defenderId);
  const troop = getTroopByInstance(defender, troopInstanceId);
  if (!troop || effectId(troop.card) !== "giorgia_gothic_doll_discard_negate_attack") {
    fail("DEFENSE_ABILITY_NOT_AVAILABLE", "Questa abilità difensiva non è disponibile per il personaggio bersagliato.");
  }
  if (battle.attack.target.slotIndex !== troop.slotIndex) {
    fail("DEFENSE_TARGET_MISMATCH", "Può usare l'abilità difensiva soltanto la Giorgia Gothic Doll bersagliata dall'attacco.");
  }
  const discardIndex = defender.hand.findIndex(item => item.instanceId === String(options?.discardInstanceId || ""));
  if (discardIndex < 0) fail("DEFENSE_DISCARD_REQUIRED", "Scegli una carta dalla tua mano da scartare per annullare l'attacco.");
  const discarded = defender.hand.splice(discardIndex, 1)[0];
  defender.graveyard.push(discarded);
  const attacker = getFieldCharacterAtSlot(getPlayer(next, battle.attack.attackerId), battle.attack.attackerSlot);
  if (attacker) addOmegaMutable(attacker, -1);
  addLog(next, "Giorgia Gothic Doll scarta una carta, nega l'attacco e riduce di 1 l'Omega dell'attaccante.", "effect", { phase: "effect", playerId: defenderId, card: troop.card, sourceCard: discarded });
  cleanupTemporaryOmega(next, "battle");
  next.battle = null;
  next.phase = "battle";
  return next;
}

export function activateTroopAbility(state, playerId, troopInstanceId, options = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  const selected = getTroopByInstance(player, troopInstanceId);
  if (!selected) fail("TROOP_ABILITY_CARD_NOT_FOUND", "Scegli una tua Truppa presente sul campo.");
  const key = effectId(selected.card);
  const registered = TROOP_ACTIVATED_EFFECTS.get(key);
  if (!registered) fail("TROOP_ABILITY_NOT_REGISTERED", "Questa Truppa non ha un'abilità manuale registrata.");
  if (registered.oncePerTurn && !markEffectUsed(selected.card, key, next.turnNumber)) fail("TROOP_ABILITY_ALREADY_USED", "Hai già usato questa abilità in questo turno.");
  registered.handler({ state: next, playerId, card: selected.card, options: options || {} });
  addLog(next, player.name + " attiva l'abilità di " + selected.card.name + ".", "effect", { phase: "effect", playerId, card: selected.card });
  return next;
}

export function evaluateCommanderPassives(state, context = {}) {
  return state.players.flatMap((player) => {
    const commander = player.commander;
    if (!commander || commander.zone === "graveyard") return [];

    const id = commanderPassiveEffectId(commander.card);
    if (!id) return [];

    const handler = COMMANDER_PASSIVE_EFFECTS.get(id);
    return [{
      playerId: player.id,
      card: commander.card,
      effectId: id,
      registered: Boolean(handler),
      modifiers: handler
        ? handler({ state, playerId: player.id, commander: commander.card, context })
        : null
    }];
  });
}

function executeCommanderEnterEffect(state, playerId, options = {}) {
  const player = getPlayer(state, playerId);
  const commander = player.commander;
  const id = commanderEnterEffectId(commander?.card);
  if (!id) return;

  const handler = COMMANDER_ENTER_EFFECTS.get(id);
  if (!handler) {
    fail("COMMANDER_ENTER_EFFECT_NOT_REGISTERED", `L'abilità all'ingresso del Commander "${commander.card.name || commander.card.id}" non è ancora implementata.`);
  }

  handler({
    state,
    card: commander.card,
    controllerId: playerId,
    options: options || {},
    helpers: {
      dealDirectDamage: (targetPlayerId, amount = 1) =>
        applyDirectDamageMutable(state, targetPlayerId, amount, playerId),
      gainAura: (targetPlayerId, amount = 1) => {
        gainAuraMutable(state, targetPlayerId, amount);
      },
      drawCards: (targetPlayerId, amount = 1) => {
        const value = Number(amount);
        if (!Number.isInteger(value) || value < 0) fail("INVALID_DRAW_COUNT", "Il numero di carte da pescare deve essere un intero non negativo.");
        const target = getPlayer(state, targetPlayerId);
        for (let index = 0; index < value; index += 1) {
          if (!target.deck.length) {
            addLog(state, `${target.name} non può pescare: il mazzo è vuoto.`, "warning");
            break;
          }
          const drawn = target.deck.shift();
          target.hand.push(drawn);
          addLog(state, `${target.name} pesca una carta per abilità Commander.`, "draw", { phase: "effect", playerId: targetPlayerId, card: drawn, cards: [drawn], sourceCard: commander.card });
        }
      },
      destroyTroop: (targetPlayerId, slotIndex) => {
        if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= GAME_RULES.maxTroops) {
          fail("INVALID_TROOP_SLOT", "Lo slot Truppa indicato dall'abilità Commander non è valido.");
        }
        moveTroopToGraveyard(getPlayer(state, targetPlayerId), slotIndex, state, commander.card);
      },
      destroyCommander: (targetPlayerId) => {
        const target = getPlayer(state, targetPlayerId);
        const destroyed = moveCommanderToGraveyard(target, state, commander.card);
        if (destroyed) addLog(state, `Il Commander di ${target.name} viene distrutto: la sua abilità passiva si disattiva.`, "combat", { phase: "effect", playerId: target.id, card: destroyed, sourceCard: commander.card });
      },
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
    }
  });
  finishWhenBothDecksEmptyMutable(state);
}

function validateBattleSpellActivation(state, playerId, card, targets = {}) {
  const battle = state.battle?.attack;
  if (!battle) fail("SPELL_REQUIRES_ATTACK", "Non c'è un attacco da cui rispondere.");
  const player = getPlayer(state, playerId);
  const attacker = getFieldCharacterAtSlot(getPlayer(state, battle.attackerId), battle.attackerSlot) || null;
  const defender = battle.target?.type === "troop"
    ? getFieldCharacterAtSlot(getPlayer(state, battle.target.playerId), battle.target.slotIndex) || null
    : null;
  const id = effectId(card);

  switch (id) {
    case "you_are_next_goat_roll_extra_attack":
    case "who_is_she_shields_attack_omega":
      if (battle.attackerId !== playerId) fail("SPELL_WRONG_CONTROLLER", "Questa Spell è attivabile soltanto durante un attacco dichiarato da un tuo personaggio.");
      if (!attacker) fail("SPELL_ATTACKER_MISSING", "Il personaggio attaccante non è più sul campo: la Spell non può essere attivata.");
      break;
    case "furiosa_e_nei_guai_negate_attack_reduce_omega":
    case "guardare_ma_non_toccare_reveal_negate_attack":
      if (battle.attackerId === playerId) fail("SPELL_WRONG_CONTROLLER", "Questa Spell si attiva quando è l'avversario a dichiarare l'attacco.");
      if (!attacker) fail("SPELL_ATTACKER_MISSING", "Il personaggio attaccante non è più sul campo: la Spell non può essere attivata.");
      break;
    case "my_secret_reveal_character_reduce_attacker_omega": {
      if (battle.attackerId === playerId) fail("SPELL_WRONG_CONTROLLER", "My Secret si attiva soltanto quando è l'avversario a dichiarare l'attacco.");
      if (!attacker) fail("SPELL_ATTACKER_MISSING", "Il personaggio attaccante non è più sul campo.");
      const revealed = player.hand.find(item => item.instanceId === String(targets?.revealCharacterInstanceId || "") && isCharacterCard(item));
      if (!revealed) fail("MY_SECRET_REVEAL_REQUIRED", "Scegli una carta personaggio dalla tua mano da rivelare.");
      break;
    }
    case "mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy":
      if (battle.attackerId === playerId || battle.target?.type !== "troop" || battle.target.playerId !== playerId
        || !attacker || cardType(attacker) !== "troop" || !defender || cardType(defender) !== "troop") {
        fail("MAI_FARE_ARRABBIARE_REQUIRES_TROOP_DEFENSE", "Questa Spell richiede che una Truppa avversaria attacchi una tua Truppa.");
      }
      break;
    case "my_secret_part_2_recycle_cancel_attack_mill":
      if (battle.attackerId === playerId) fail("SPELL_WRONG_CONTROLLER", "My Secret pt. 2 si attiva soltanto contro un attacco avversario.");
      if (!attacker || cardType(attacker) !== "troop") fail("MY_SECRET_PART_2_REQUIRES_OPPONENT_TROOP", "My Secret pt. 2 si attiva soltanto quando una Truppa avversaria dichiara un attacco.");
      if (!player.graveyard.some(item => item.instanceId === String(targets?.graveyardInstanceId || ""))) {
        fail("MY_SECRET_PART_2_GRAVEYARD_CARD_REQUIRED", "Scegli una carta dal tuo cimitero da rimescolare in fondo al mazzo.");
      }
      break;
    case "ti_presto_5_euro_reveal_omega_and_extra_attack": {
      const ownIsAttacker = battle.attackerId === playerId && Boolean(attacker);
      const ownIsDefender = battle.target?.playerId === playerId && Boolean(defender);
      if (battle.target?.type !== "troop" || (!ownIsAttacker && !ownIsDefender)
        || cardType(ownIsAttacker ? attacker : defender) !== "troop"
        || cardType(ownIsAttacker ? defender : attacker) !== "troop") {
        fail("TI_PRESTO_5_EURO_REQUIRES_TROOP_COMBAT", "Questa Spell richiede che una tua Truppa combatta una Truppa avversaria.");
      }
      const revealed = player.hand.find(item => item.instanceId === String(targets?.revealCharacterInstanceId || "") && isCharacterCard(item));
      if (!revealed) fail("TI_PRESTO_5_EURO_REVEAL_REQUIRED", "Scegli una carta Personaggio dalla tua mano da rivelare.");
      break;
    }
    case "final_battle_coin_combat_buff_or_discard":
      if (battle.attackerId !== playerId || !attacker || cardType(attacker) !== "troop"
        || !defender || cardType(defender) !== "troop") {
        fail("FINAL_BATTLE_REQUIRES_CHARACTER_COMBAT", "Final Battle è attivabile soltanto quando una tua Truppa combatte una Truppa avversaria.");
      }
      break;
    case "i_am_the_blade_destroy_defender_draw":
      if (battle.attackerId !== playerId) fail("SPELL_WRONG_CONTROLLER", "I Am The Blade si attiva dal lato del giocatore che sta attaccando.");
      if (!defender) fail("SPELL_REQUIRES_CHARACTER_COMBAT", "I Am The Blade è attivabile soltanto contro una Truppa durante un combattimento.");
      break;
    case "l_ascensione_graveyard_shuffle_combat_omega": {
      const ownTroopIsInCombat = battle.attackerId === playerId || (battle.target?.playerId === playerId && Boolean(defender));
      if (!attacker || !defender || !ownTroopIsInCombat) fail("SPELL_REQUIRES_CHARACTER_COMBAT", "L'Ascensione è attivabile quando una tua Truppa combatte un'altra Truppa.");
      const ids = Array.isArray(targets?.graveyardInstanceIds) ? targets.graveyardInstanceIds.map(String) : [];
      if (new Set(ids).size !== ids.length || ids.some(id => !player.graveyard.some(item => item.instanceId === id))) {
        fail("ASCENSIONE_GRAVEYARD_TARGET_INVALID", "Una o più carte selezionate non sono più nel tuo cimitero.");
      }
      break;
    }
    case "mary_holmes_vs_swap_combat_omega":
      if (!attacker || !defender) fail("SPELL_REQUIRES_CHARACTER_COMBAT", "Mary Holmes vs ??? è attivabile soltanto durante un combattimento tra Truppe.");
      break;
    case "possessione_mill_reduce_enemy_omega": {
      if (!attacker) fail("SPELL_ATTACKER_MISSING", "Il personaggio attaccante non è più sul campo.");
      const hasEnemyCharacter = battle.attackerId !== playerId || Boolean(defender);
      if (!hasEnemyCharacter) fail("POSSESSIONE_NO_ENEMY_CHARACTER", "Possessione richiede un personaggio avversario coinvolto nel combattimento.");
      const millCount = Number(targets?.millCount ?? 3);
      if (!Number.isInteger(millCount) || millCount < 0 || millCount > 3) {
        fail("POSSESSIONE_MILL_COUNT_INVALID", "Puoi mandare al cimitero da 0 a 3 carte.");
      }
      break;
    }
    case "non_si_molla_battle_revenge_coin": {
      if (!attacker || cardType(attacker) !== "troop" || !defender || cardType(defender) !== "troop") {
        fail("NON_SI_MOLLA_REQUIRES_CHARACTER_COMBAT", "Non si molla si attiva soltanto durante un combattimento tra due Truppe.");
      }
      const controllerInCombat = battle.attackerId === playerId || battle.target?.playerId === playerId;
      if (!controllerInCombat) fail("SPELL_WRONG_CONTROLLER", "Non si molla può essere giocata soltanto da uno dei due giocatori coinvolti nel combattimento.");
      break;
    }
    default:
      fail("SPELL_WINDOW_NOT_REGISTERED", "Questa Spell non ha una finestra di attivazione valida per il combattimento.");
  }
}


/**
 * Restituisce true soltanto se il giocatore ha almeno una Spell realmente
 * attivabile nella finestra di risposta corrente. La verifica usa lo stesso
 * validatore del comando di gioco e quindi include contesto, costo Aura,
 * effetto implementato e bersagli obbligatori.
 */
export function hasPlayableBattleSpell(state, playerId) {
  if (!state || state.status !== "active" || state.phase !== "battle_response"
    || !state.battle || state.pendingRuleResolution
    || state.battle.priorityPlayerId !== playerId) return false;

  const player = state.players?.find(item => item.id === playerId);
  if (!player) return false;

  return (player.hand || []).some(card => {
    if (cardType(card) !== "spell" || getSpellActivationTiming(card) !== "battle_response") return false;
    const key = effectId(card);
    if (!key || !SPELL_EFFECTS.has(key) || !Number.isFinite(Number(card.aura_cost ?? card.auraCost))) return false;
    const cost = Number(card.aura_cost ?? card.auraCost);
    if (cost < 0 || cost > Number(player.aura || 0)) return false;

    // Some legal battle Spells require the player to choose a card from hand
    // or graveyard. Auto-pass must test whether a valid choice exists, not
    // demand that the player has already selected it in the UI.
    const targets = {};
    if (key === "my_secret_reveal_character_reduce_attacker_omega"
      || key === "ti_presto_5_euro_reveal_omega_and_extra_attack") {
      const revealCandidate = (player.hand || []).find(item => isCharacterCard(item));
      if (!revealCandidate) return false;
      targets.revealCharacterInstanceId = revealCandidate.instanceId;
    } else if (key === "my_secret_part_2_recycle_cancel_attack_mill") {
      const recycleCandidate = (player.graveyard || [])[0];
      if (!recycleCandidate) return false;
      targets.graveyardInstanceId = recycleCandidate.instanceId;
    }

    try {
      validateBattleSpellActivation(state, playerId, card, targets);
      return true;
    } catch {
      return false;
    }
  });
}

function executeSpellEffect(state, card, controllerId, targets, battle) {
  const key = effectId(card);
  const handler = key ? SPELL_EFFECTS.get(key) : null;
  if (!handler) {
    fail("SPELL_EFFECT_NOT_REGISTERED", `L'effetto della Spell "${card.name || card.id}" non è ancora implementato.`);
  }

  const revealEvent = state.eventZone?.card;
  const protectedPlayerId = revealEvent?.effect_id === "guardare_ma_non_toccare_reveal_hand_spell_protection"
    && String(state.eventZone.controllerId) !== String(controllerId)
    ? state.eventZone.controllerId
    : null;
  const protectedPlayer = protectedPlayerId ? getPlayer(state, protectedPlayerId) : null;
  const protectedTroops = protectedPlayer
    ? (protectedPlayer.troops || []).map(troop => troop ? JSON.parse(JSON.stringify(troop)) : null)
    : null;
  if (protectedPlayer) {
    state._spellTroopProtectionPlayerId = protectedPlayerId;
    state._spellTroopProtectionCard = card;
  }

  let result;
  try {
    result = handler({
      state,
      card,
      controllerId,
      targets: targets || {},
      battle: battle || null,
      helpers: {
        dealDirectDamage: (targetPlayerId, amount = 1) =>
          applyDirectDamageMutable(state, targetPlayerId, amount, controllerId),
        gainAura: (targetPlayerId, amount = 1) => {
          gainAuraMutable(state, targetPlayerId, amount);
        },
        drawCards: (targetPlayerId, amount = 1) => {
          const value = Number(amount);
          if (!Number.isInteger(value) || value < 0) fail("INVALID_DRAW_COUNT", "Il numero di carte da pescare deve essere un intero non negativo.");
          const target = getPlayer(state, targetPlayerId);
          for (let index = 0; index < value; index += 1) {
            if (!target.deck.length) {
              addLog(state, `${target.name} non può pescare: il mazzo è vuoto.`, "warning");
              break;
            }
            const drawn = target.deck.shift();
            target.hand.push(drawn);
            addLog(state, `${target.name} pesca una carta per effetto Spell.`, "draw", { phase: "effect", playerId: targetPlayerId, card: drawn, cards: [drawn], sourceCard: card });
          }
        },
        destroyTroop: (targetPlayerId, slotIndex) => {
          if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= GAME_RULES.maxTroops) {
            fail("INVALID_TROOP_SLOT", "Lo slot Truppa indicato dall'effetto non è valido.");
          }
          moveTroopToGraveyard(getPlayer(state, targetPlayerId), slotIndex, state, card);
        },
        grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
          grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
      }
    });
  } finally {
    if (protectedPlayer && protectedTroops) {
      delete state._spellTroopProtectionPlayerId;
      delete state._spellTroopProtectionCard;
      const current = getPlayer(state, protectedPlayerId);
      const protectedIds = new Set(protectedTroops.filter(Boolean).map(troop => troop.instanceId));
      const changed = protectedTroops.some((troop, index) =>
        troop && JSON.stringify(current.troops?.[index] || null) !== JSON.stringify(troop)
      );
      if (changed) {
        current.hand = current.hand.filter(item => !protectedIds.has(item.instanceId));
        current.deck = current.deck.filter(item => !protectedIds.has(item.instanceId));
        current.graveyard = current.graveyard.filter(item => !protectedIds.has(item.instanceId));
        current.troops = protectedTroops;
        addLog(state, "Guardare ma non toccare protegge le Truppe di " + current.name + ": gli effetti della Spell avversaria non modificano il loro stato.", "effect", {
          phase: "effect", playerId: protectedPlayerId, card: revealEvent, sourceCard: card, cards: protectedTroops.filter(Boolean)
        });
      }
    } else {
      delete state._spellTroopProtectionPlayerId;
      delete state._spellTroopProtectionCard;
    }
  }
  // The caller must move the resolved Spell to its final zone before checking
  // deck exhaustion: some effects return the Spell itself to the bottom deck.
  return result;
}
export function getTroopAttackAllowance(state, playerId, troop) {
  if (!troop) return 0;
  const temporaryBonus = Math.max(0, Number(troop.additionalAttacksThisTurn) || 0);
  const passiveBonus = evaluateCommanderPassives(state, {
    action: "troop_attack_limit", playerId, troop
  })
    .filter((entry) => entry.playerId === playerId)
    .reduce((total, entry) => {
      const bonus = Number(entry.modifiers?.additionalAttacksPerTurn) || 0;
      return total + Math.max(0, Math.floor(bonus));
    }, 0);
  const cardBase = effectId(troop) === "gli_intelligenti_three_attacks" ? 3 : GAME_RULES.attacksPerTroopPerTurn;
  return cardBase + temporaryBonus + passiveBonus;
}

export function canTroopAttack(state, playerId, troop) {
  if (!troop || Number(state?.turnNumber) === 1) return false;
  return (Number(troop.attacksThisTurn) || 0) < getTroopAttackAllowance(state, playerId, troop);
}

export function resolveInitialCoinToss(state, playerId, choice) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "coin_toss" || !next.coinToss) {
    fail("COIN_TOSS_NOT_AVAILABLE", "Il lancio della moneta iniziale è già stato risolto.");
  }
  if (String(next.coinToss.chooserId) !== String(playerId)) {
    fail("NOT_COIN_TOSS_CHOOSER", "In questo momento può scegliere testa o croce soltanto il giocatore indicato.");
  }
  const normalizedChoice = String(choice || "").trim().toLowerCase();
  if (!["heads", "tails", "testa", "croce"].includes(normalizedChoice)) {
    fail("INVALID_COIN_TOSS_CHOICE", "Scegli testa oppure croce.");
  }
  const chosenSide = normalizedChoice === "heads" || normalizedChoice === "testa" ? "heads" : "tails";
  const result = next.coinToss.result;
  const chooser = getPlayer(next, playerId);
  const opponentId = getOtherPlayerId(next, playerId);
  const firstPlayerId = chosenSide === result ? playerId : opponentId;
  const secondPlayerId = getOtherPlayerId(next, firstPlayerId);
  next.startingPlayerId = firstPlayerId;
  next.activePlayerId = firstPlayerId;
  next.phase = "mulligan";
  next.mulligan = {
    playerOrder: [firstPlayerId, secondPlayerId],
    playerIndex: 0,
    playerId: firstPlayerId,
    attempt: 1
  };
  next.coinToss = {
    ...next.coinToss,
    choice: chosenSide,
    resolved: true,
    winnerId: firstPlayerId
  };
  const resultLabel = result === "heads" ? "testa" : "croce";
  const choiceLabel = chosenSide === "heads" ? "testa" : "croce";
  addLog(next, chooser.name + " sceglie " + choiceLabel + ". La moneta mostra " + resultLabel
    + ": inizia " + getPlayer(next, firstPlayerId).name + ".", "phase", {
      phase: "coin_toss", playerId, coinChoice: chosenSide, coinResult: result, firstPlayerId
    });
  addLog(next, "Mulligan 1/2 · può sostituire al massimo 2 carte.", "phase", {
    phase: "mulligan", playerId: firstPlayerId
  });
  return next;
}

export function performMulligan(state, playerId, selectedInstanceIds = []) {
  const next = cloneState(state);
  ensureActiveGame(next);
  const mulligan = next.mulligan;
  if (next.phase !== "mulligan" || !mulligan) {
    fail("MULLIGAN_NOT_AVAILABLE", "La fase di Mulligan iniziale è già terminata.");
  }
  if (mulligan.playerId !== playerId) {
    fail("NOT_MULLIGAN_PLAYER", "In questo momento può scegliere il Mulligan soltanto il giocatore indicato.");
  }
  if (!Array.isArray(selectedInstanceIds)) {
    fail("INVALID_MULLIGAN_SELECTION", "La selezione del Mulligan non è valida.");
  }

  const player = getPlayer(next, playerId);
  const ids = selectedInstanceIds.map(String);
  if (new Set(ids).size !== ids.length) {
    fail("DUPLICATE_MULLIGAN_SELECTION", "La stessa carta non può essere selezionata più volte.");
  }
  const maxCards = Math.min(GAME_RULES.mulliganMaxCards, player.hand.length);
  if (ids.length > maxCards) {
    fail("MULLIGAN_LIMIT_EXCEEDED", `Puoi sostituire al massimo ${GAME_RULES.mulliganMaxCards} carte per ciascun Mulligan.`);
  }

  const selected = ids.map(id => player.hand.find(card => card.instanceId === id));
  if (selected.some(card => !card)) {
    fail("MULLIGAN_CARD_NOT_IN_HAND", "Una delle carte selezionate non è più nella tua mano.");
  }

  const selectedIds = new Set(ids);
  player.hand = player.hand.filter(card => !selectedIds.has(card.instanceId));
  player.deck.push(...selected);
  if (selected.length) {
    shufflePlayerDeck(player);
    drawCardsMutable(next, playerId, selected.length, null, "mulligan");
  }
  addLog(next,
    selected.length
      ? player.name + " completa il Mulligan " + mulligan.attempt + ": sostituisce " + selected.length + " carta/e."
      : Number(mulligan.attempt) < GAME_RULES.mulliganAttempts
        ? player.name + " rinuncia al Mulligan: salta i tentativi rimanenti."
        : player.name + " rinuncia al secondo Mulligan.",
    "mulligan",
    { phase: "mulligan", playerId, cards: selected }
  );

  const order = Array.isArray(mulligan.playerOrder) ? mulligan.playerOrder : next.players.map(item => item.id);
  // Offer the second attempt only when the player actually used the first
  // Mulligan to replace at least one card. Keeping the hand ends their Mulligans.
  if (Number(mulligan.attempt) < GAME_RULES.mulliganAttempts && selected.length > 0) {
    next.mulligan = { ...mulligan, attempt: Number(mulligan.attempt) + 1 };
  } else if (Number(mulligan.playerIndex) < order.length - 1) {
    const nextIndex = Number(mulligan.playerIndex) + 1;
    next.mulligan = {
      ...mulligan,
      playerIndex: nextIndex,
      playerId: order[nextIndex],
      attempt: 1
    };
    addLog(next, "Ora tocca a " + getPlayer(next, order[nextIndex]).name + " effettuare i propri Mulligan iniziali.", "phase", {
      phase: "mulligan", playerId: order[nextIndex]
    });
  } else {
    next.mulligan = null;
    addLog(next, "I Mulligan iniziali sono terminati: comincia la fase di pescata del primo giocatore.", "phase", {
      phase: "turn_start", playerId: next.startingPlayerId
    });
    beginTurnMutable(next, next.startingPlayerId);
  }
  return next;
}

export function createGameState({
  players,
  cardsById = {},
  random = Math.random,
  deferCoinToss = false,
  coinChooserId = null
}) {
  if (!Array.isArray(players) || players.length !== 2) {
    fail("TWO_PLAYERS_REQUIRED", "Topoloni Goat si gioca in due: servono esattamente due giocatori.");
  }
  const normalizedPlayerIds = players.map(player => String(player?.id ?? "").trim());
  if (normalizedPlayerIds.some(id => !id)) {
    fail("PLAYER_ID_REQUIRED", "Ogni giocatore deve avere un ID.");
  }
  if (new Set(normalizedPlayerIds).size !== normalizedPlayerIds.length) {
    fail("DUPLICATE_PLAYER_ID", "I due giocatori devono avere ID distinti.");
  }

  const prepared = players.map((player) => {
    if (!player?.id) fail("PLAYER_ID_REQUIRED", "Ogni giocatore deve avere un ID.");
    const deck = buildDeck(player, cardsById, random);
    const commander = buildCommander(player, cardsById);
    const ownedCounts = getOwnedCardCounts(player);
    const commanderCopiesInDeck = deck.filter((card) => card.cardId === commander.card.cardId).length;
    if (commanderCopiesInDeck + 1 > Number(ownedCounts.get(commander.card.cardId) || 0)) {
      fail("COMMANDER_COPY_NOT_AVAILABLE", "Una copia deve restare disponibile per il Commander: non puoi usare nel mazzo tutte le copie che possiedi.");
    }
    return {
      id: player.id,
      name: player.name || String(player.id),
      deck,
      hand: [],
      graveyard: [],
      troops: Array(GAME_RULES.maxTroops).fill(null),
      commander,
      shields: GAME_RULES.startingShields,
      aura: 0,
      auraTapped: 0,
      turnsStarted: 0
    };
  });

  const coinResult = random() < 0.5 ? "heads" : "tails";
  const coinTossWinner = coinResult === "heads" ? prepared[0] : prepared[1];
  const coinChooser = prepared.find(player => player.id === String(coinChooserId || prepared[0].id)) || prepared[0];
  const otherPlayer = prepared.find(player => player.id !== coinTossWinner.id);
  const state = {
    status: "active",
    phase: deferCoinToss ? "coin_toss" : "mulligan",
    mainPhaseNumber: 1,
    turnNumber: 1,
    activePlayerId: deferCoinToss ? coinChooser.id : coinTossWinner.id,
    startingPlayerId: deferCoinToss ? null : coinTossWinner.id,
    coinToss: deferCoinToss ? {
      chooserId: coinChooser.id,
      result: coinResult,
      choice: null,
      resolved: false,
      winnerId: null
    } : {
      chooserId: null,
      result: coinResult,
      choice: null,
      resolved: true,
      winnerId: coinTossWinner.id
    },
    mulligan: deferCoinToss ? null : {
      playerOrder: [coinTossWinner.id, otherPlayer.id],
      playerIndex: 0,
      playerId: coinTossWinner.id,
      attempt: 1
    },
    pendingTurnStartDrawPlayerId: null,
    players: prepared,
    eventZone: null,
    battle: null,
    pendingRuleResolution: null,
    pendingTroopDestroyedSpellEffects: [],
    pendingAdditionalAttackGrants: [],
    winnerId: null,
    finishReason: null,
    log: []
  };

  prepared.forEach((player) => {
    for (let index = 0; index < GAME_RULES.startingHand; index += 1) {
      player.hand.push(player.deck.shift());
    }
    addLog(state, `${player.name} inizia con 4 carte e 3 scudi.`, "phase", { phase: "setup", playerId: player.id });
  });

  if (deferCoinToss) {
    addLog(state, coinChooser.name + " deve scegliere testa o croce prima del lancio della moneta.", "phase", {
      phase: "coin_toss", playerId: coinChooser.id
    });
  } else {
    addLog(state, `Lancio della moneta: inizia ${coinTossWinner.name}. Entrambi i giocatori possono effettuare due Mulligan prima della prima pescata.`, "phase", { phase: "setup", playerId: coinTossWinner.id });
    addLog(state, "Mulligan 1/2 · può sostituire al massimo 2 carte.", "phase", {
      phase: "mulligan", playerId: coinTossWinner.id
    });
  }
  return state;
}

/**
 * Porta il Commander dalla sua zona dedicata al campo.
 * La regola di costo/tempo di schieramento non è ancora stata definita:
 * questa funzione rappresenta il passaggio di zona e attiva l'effetto ETB.
 */
export function commanderEntersField(state, playerId, options = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  if (!player.commander || player.commander.zone !== "commander") {
    fail("COMMANDER_NOT_IN_COMMAND_ZONE", "Il Commander non è disponibile nella sua zona dedicata.");
  }

  const slotIndex = firstFreeTroopSlot(player);
  if (slotIndex < 0) fail("NO_FREE_COMMANDER_SLOT", "Campo pieno: serve uno slot Truppa libero per schierare il Commander.");

  payAura(player, player.commander.card);
  player.commander.zone = "field";
  player.commander.slotIndex = slotIndex;
  player.commander.card.attacksThisTurn = 0;
  player.commander.card.additionalAttacksThisTurn = 0;
  addLog(next, player.name + " schiera " + (player.commander.card.name || "il Commander") + " nello slot " + (slotIndex + 1) + ".", "card_played", {
    phase: "main", playerId, card: player.commander.card
  });
  executeCommanderEnterEffect(next, playerId, options);
  return next;
}

/** Distrugge il Commander e disattiva la sua abilità passiva. */
export function destroyCommander(state, playerId) {
  const next = cloneState(state);
  ensureActiveGame(next);
  const player = getPlayer(next, playerId);
  const destroyed = moveCommanderToGraveyard(player, next);
  if (!destroyed) fail("COMMANDER_ALREADY_IN_GRAVEYARD", "Il Commander è già nel cimitero.");
  return next;
}

function troopEntryRule(card) {
  const rarity = String(card?.rarity_key ?? "").trim().toLowerCase();
  const family = String(card?.character_family ?? card?.characterFamily ?? "").trim();
  if (rarity === "dignitosa") return { mode: "reveal", family, allowedRarities: null, requiredCount: 1 };
  if (rarity === "cmp") return { mode: "reveal", family, allowedRarities: ["dignitosa", "non-dignitosa"], requiredCount: 1 };
  if (rarity === "profetica") return { mode: "recycle", family, allowedRarities: null, requiredCount: 2 };
  return null;
}

function characterZoneCards(player, excludingInstanceId) {
  const cards = [];
  (player.hand || []).forEach((card) => cards.push({ card, zone: "hand" }));
  (player.troops || []).forEach((card, slotIndex) => {
    if (card) cards.push({ card, zone: "field", slotIndex });
  });
  (player.graveyard || []).forEach((card) => cards.push({ card, zone: "graveyard" }));
  return cards.filter(({ card }) =>
    card.instanceId !== excludingInstanceId
    && cardType(card) === "troop"
    && String(card.character_family ?? card.characterFamily ?? "").trim() !== ""
  );
}

function removeCharacterCardFromZones(player, instanceId) {
  let index = player.hand.findIndex((card) => card.instanceId === instanceId);
  if (index >= 0) return player.hand.splice(index, 1)[0];

  index = player.troops.findIndex((card) => card?.instanceId === instanceId);
  if (index >= 0) {
    const [card] = player.troops.splice(index, 1, null);
    return card;
  }

  index = player.graveyard.findIndex((card) => card.instanceId === instanceId);
  if (index >= 0) return player.graveyard.splice(index, 1)[0];
  return null;
}

function shufflePlayerDeck(player) {
  for (let index = player.deck.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [player.deck[index], player.deck[swapIndex]] = [player.deck[swapIndex], player.deck[index]];
  }
}

export function playTroop(state, playerId, instanceId, slotIndex = null, entryPayment = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);

  const player = getPlayer(next, playerId);
  const { card } = findHandCard(player, instanceId);
  if (cardType(card) !== "troop") fail("CARD_IS_NOT_TROOP", "Questa carta non è classificata come Truppa.");

  const rule = troopEntryRule(card);
  let revealedCard = null;
  let cardsToRecycle = [];

  if (rule) {
    if (!rule.family) {
      fail("CHARACTER_FAMILY_MISSING", `La carta "${card.name || card.id}" non ha una famiglia-personaggio associata.`);
    }

    const eligible = characterZoneCards(player, card.instanceId).filter(({ card: candidate }) => {
      const family = String(candidate.character_family ?? candidate.characterFamily ?? "").trim();
      if (family !== rule.family) return false;
      if (rule.allowedRarities && !rule.allowedRarities.includes(String(candidate.rarity_key ?? "").trim().toLowerCase())) return false;
      return true;
    });

    if (rule.mode === "reveal") {
      // Dignitose e CMP rivelano automaticamente una carta valida.
      // L'ordine delle zone è mano, terreno, cimitero; la carta resta dov'è.
      const selected = eligible[0];
      if (!selected) {
        const requirementName = String(card.rarity_key).toLowerCase() === "cmp"
          ? "una versione Dignitosa o Non Dignitosa"
          : "un'altra versione";
        fail("CHARACTER_REVEAL_REQUIRED", `Per evocare ${card.name} serve ${requirementName} della famiglia ${rule.family} dalla mano, dal terreno o dal cimitero.`);
      }
      revealedCard = selected.card;
    } else if (rule.mode === "recycle") {
      const ids = Array.isArray(entryPayment?.returnInstanceIds) ? entryPayment.returnInstanceIds.map(String) : [];
      if (ids.length !== 2 || new Set(ids).size !== 2) {
        fail("CHARACTER_RECYCLE_REQUIRED", `Per evocare ${card.name} devi scegliere due carte della famiglia ${rule.family} da rimescolare nel mazzo.`);
      }
      cardsToRecycle = ids.map((id) => eligible.find(({ card: candidate }) => candidate.instanceId === id)?.card);
      if (cardsToRecycle.some((candidate) => !candidate)) {
        fail("CHARACTER_RECYCLE_INVALID", `Le due carte da rimescolare devono appartenere alla famiglia ${rule.family} e trovarsi nella tua mano, sul terreno o nel cimitero.`);
      }
    }
  }

  omegaValue(card);
  payAura(player, card);

  if (revealedCard) {
    addLog(next, `${player.name} rivela ${revealedCard.name} della famiglia ${rule.family} per evocare ${card.name}.`, "card_revealed", {
      phase: "main", playerId, card: revealedCard, sourceCard: card
    });
  }

  if (cardsToRecycle.length) {
    const returned = cardsToRecycle.map((candidate) => removeCharacterCardFromZones(player, candidate.instanceId));
    if (returned.some((candidate) => !candidate)) {
      fail("CHARACTER_RECYCLE_INVALID", "Una delle carte selezionate non si trova più nella zona indicata.");
    }
    player.deck.push(...returned);
    shufflePlayerDeck(player);
    addLog(next, `${player.name} rimescola nel proprio mazzo due carte della famiglia ${rule.family} per evocare ${card.name}.`, "effect", {
      phase: "main", playerId, sourceCard: card
    });
  }

  const destinationSlot = Number.isInteger(slotIndex) ? slotIndex : firstFreeTroopSlot(player);
  if (!Number.isInteger(destinationSlot) || destinationSlot < 0 || destinationSlot >= GAME_RULES.maxTroops) {
    fail("INVALID_TROOP_SLOT", "Non c'è uno slot Truppa libero: una carta deve liberare uno slot per poter evocare.");
  }
  if (player.commander?.zone === "field" && player.commander.slotIndex === destinationSlot) fail("COMMANDER_SLOT_OCCUPIED", "Questo slot è occupato dal Commander.");
  if (player.troops[destinationSlot]) fail("TROOP_SLOT_OCCUPIED", "Questo slot truppa è già occupato.");

  const { card: playedCard, index } = findHandCard(player, instanceId);
  const fieldTroop = removeFromHand(player, index);
  fieldTroop.attacksThisTurn = 0;
  fieldTroop.additionalAttacksThisTurn = 0;
  player.troops[destinationSlot] = fieldTroop;
  addLog(next, `${player.name} evoca ${playedCard.name || "una Truppa"} nello slot ${destinationSlot + 1}.`, "card_played", {
    phase: "main", playerId, card: playedCard
  });
  applyActiveEventToEnteringTroop(next, playerId, playedCard);
  const enterEffectKey = effectId(playedCard);
  const enterEffect = enterEffectKey ? TROOP_ENTER_EFFECTS.get(enterEffectKey) : null;
  if (enterEffect) enterEffect({
    state: next, playerId, card: playedCard, entryPayment,
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(next, targetPlayerId, troopInstanceId, amount)
    }
  });
  else if (enterEffectKey && ["future_bera_recover_spell", "iaio_ai_master_replace_event", "lady_furiosa_shuffle_draw"].includes(enterEffectKey)) {
    fail("TROOP_ENTER_EFFECT_NOT_REGISTERED", `L'effetto all'ingresso della Truppa "${playedCard.name || playedCard.id}" non è implementato.`);
  }
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function playSpell(state, playerId, instanceId, targets = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  const { card, index } = findHandCard(player, instanceId);
  if (cardType(card) !== "spell") fail("CARD_IS_NOT_SPELL", "Questa carta non è classificata come Spell.");
  const key = effectId(card);
  if (!key || !SPELL_EFFECTS.has(key)) {
    fail("SPELL_EFFECT_NOT_REGISTERED", `L'effetto della Spell "${card.name || card.id}" non è ancora implementato.`);
  }
  if (getSpellActivationTiming(card) !== "main") {
    fail("SPELL_WRONG_WINDOW", "Questa Spell può essere attivata soltanto durante una finestra di risposta al combattimento.");
  }

  payAura(player, card);
  removeFromHand(player, index);
  addLog(next, `${player.name} gioca la Spell ${card.name || card.id}.`, "card_played", { phase: "main", playerId, card });
  const resolution = executeSpellEffect(next, card, playerId, targets, null);
  if (resolution?.destination === "deck_bottom") getPlayer(next, playerId).deck.push(card);
  else getPlayer(next, playerId).graveyard.push(card);
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function playEvent(state, playerId, instanceId) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const player = getPlayer(next, playerId);
  const { card, index } = findHandCard(player, instanceId);
  if (cardType(card) !== "event") fail("CARD_IS_NOT_EVENT", "Questa carta non è classificata come Evento.");
  const playedEvent = removeFromHand(player, index);
  putEventInPlayMutable(next, playerId, playedEvent);
  return next;
}

export function activateEventAbility(state, playerId, options = {}) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const event = next.eventZone;
  if (!event?.card) fail("NO_ACTIVE_EVENT", "Non c'è un Evento attivo nella Zona Evento.");
  const handlers = EVENT_EFFECTS.get(effectId(event.card));
  if (!handlers?.activateTurn) fail("EVENT_HAS_NO_TURN_ACTION", "L'Evento attivo non prevede un'azione manuale durante il turno.");
  if (event.turnPlayerId !== playerId || event.turnNumber !== next.turnNumber) fail("EVENT_TURN_ACTION_NOT_AVAILABLE", "L'azione dell'Evento è disponibile soltanto al giocatore attivo.");
  if (handlers.oncePerTurn && event.turnEffectUsed) fail("EVENT_TURN_ACTION_ALREADY_USED", "Hai già utilizzato l'effetto di questo Evento nel turno.");
  handlers.activateTurn({
    state: next, playerId, eventCard: event.card, options: options || {},
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(next, targetPlayerId, troopInstanceId, amount)
    }
  });
  event.turnEffectUsed = true;
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function activateEventTurnEffect(state, playerId, graveyardInstanceId, discardInstanceId) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  const event = next.eventZone;
  if (!event?.card || effectId(event.card) !== "giavengers_family_omega_graveyard_cycle") {
    fail("EVENT_HAS_NO_TURN_ACTION", "L'Evento attivo non prevede questa azione.");
  }
  if (event.turnPlayerId !== playerId || event.turnNumber !== next.turnNumber || event.turnEffectUsed) {
    fail("EVENT_TURN_ACTION_NOT_AVAILABLE", "L'azione di Giavengers non è disponibile in questo turno.");
  }
  const player = getPlayer(next, playerId);
  const recoveredIndex = player.graveyard.findIndex(item => item.instanceId === String(graveyardInstanceId));
  if (recoveredIndex < 0) fail("EVENT_RECOVERY_CARD_INVALID", "Scegli una carta presente nel tuo cimitero.");
  const recovered = player.graveyard.splice(recoveredIndex, 1)[0];
  player.hand.push(recovered);
  const discardIndex = player.hand.findIndex(item => item.instanceId === String(discardInstanceId));
  if (discardIndex < 0) fail("EVENT_DISCARD_CARD_INVALID", "Scegli una carta dalla tua mano da scartare.");
  const discarded = player.hand.splice(discardIndex, 1)[0];
  player.graveyard.push(discarded);
  event.turnEffectUsed = true;
  addLog(next, player.name + " recupera " + recovered.name + " e scarta " + discarded.name + " grazie a Giavengers.", "effect", { phase: "effect", playerId, card: recovered, sourceCard: event.card });
  return next;
}

export function resolveScartaLaPrigioneChoice(state, playerId, choice = {}) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "scarta_la_prigione_choice" || pending.playerId !== playerId) {
    fail("NO_SCARTA_PRIGIONE_CHOICE", "Non c'è una scelta di Scarta la prigione da risolvere per questo giocatore.");
  }
  const player = getPlayer(next, playerId);
  if (choice.type === "discard") {
    const index = player.hand.findIndex(item => item.instanceId === String(choice.instanceId || ""));
    if (index < 0) fail("SCARTA_PRIGIONE_DISCARD_REQUIRED", "Scegli una carta dalla mano da scartare.");
    const discarded = player.hand.splice(index, 1)[0];
    player.graveyard.push(discarded);
    addLog(next, player.name + " scarta " + discarded.name + " per Scarta la prigione, altrimenti...", "effect", { phase: "effect", playerId, card: discarded });
  } else if (choice.type === "destroy") {
    const target = getTroopByInstance(player, choice.instanceId);
    if (!target) fail("SCARTA_PRIGIONE_DESTROY_REQUIRED", "Scegli un personaggio che controlli da distruggere.");
    destroyTroopByInstance(next, playerId, target.card.instanceId, null);
  } else {
    fail("SCARTA_PRIGIONE_CHOICE_REQUIRED", "Scegli se scartare una carta o distruggere un personaggio.");
  }
  next.pendingRuleResolution = null;
  if (String(next.pendingTurnStartDrawPlayerId || "") === String(playerId)) {
    next.pendingTurnStartDrawPlayerId = null;
    resolveAutomaticCommanderDrawMutable(next, playerId);
  }
  finishWhenBothDecksEmptyMutable(next);
  return next;
}


export function resolveGiorgiaDarcoDrawChoice(state, playerId, handInstanceId) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "giorgia_darco_draw_choice" || pending.playerId !== playerId) {
    fail("NO_GIORGIA_DARCO_DRAW_CHOICE", "Non c'è una scelta di pescata di Giorgia D'Arco aperta per questo giocatore.");
  }
  const player = getPlayer(next, playerId);
  const revealedIds = Array.isArray(pending.revealedInstanceIds) ? pending.revealedInstanceIds.map(String) : [];
  const top = player.deck.slice(0, 2);
  if (revealedIds.length !== 2 || top.length !== 2
    || top.some((card, index) => card.instanceId !== revealedIds[index])) {
    fail("GIOGIA_DARCO_REVEAL_CHANGED", "Le due carte rivelate da Giorgia D'Arco non sono più in cima al mazzo.");
  }
  const chosenId = String(handInstanceId || "");
  if (!revealedIds.includes(chosenId)) {
    fail("GIOGIA_DARCO_DRAW_CHOICE_REQUIRED", "Scegli una delle due carte rivelate da aggiungere alla mano.");
  }
  const [first, second] = player.deck.splice(0, 2);
  const chosen = first.instanceId === chosenId ? first : second;
  const bottom = first.instanceId === chosenId ? second : first;
  player.hand.push(chosen);
  player.deck.push(bottom);
  next.pendingRuleResolution = null;
  addLog(next, player.name + " aggiunge " + chosen.name + " alla mano e mette " + bottom.name + " in fondo al mazzo grazie a Giorgia D'Arco.", "effect", {
    phase: "draw", playerId, card: chosen, sourceCard: player.commander?.card, cards: [first, second]
  });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function resolveReStregoneDrawChoice(state, playerId, handInstanceId) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "re_stregone_draw_bottom_choice" || pending.playerId !== playerId) {
    fail("NO_RE_STREGONE_DRAW_CHOICE", "Non c'è una scelta di Re Stregone Sburrazio aperta per questo giocatore.");
  }
  const player = getPlayer(next, playerId);
  const returned = bottomDeckCard(player, handInstanceId);
  if (!returned) fail("RE_STREGONE_BOTTOM_CARD_REQUIRED", "Scegli una carta ancora presente nella tua mano da mettere in fondo al mazzo.");
  next.pendingRuleResolution = null;
  addLog(next, player.name + " mette " + returned.name + " in fondo al mazzo per completare l'effetto obbligatorio di Re Stregone Sburrazio.", "effect", {
    phase: "draw", playerId, card: returned, sourceCard: player.commander?.card
  });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function resolveReStregoneRevealChoice(state, playerId, reveal) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "re_stregone_optional_reveal" || pending.playerId !== playerId) {
    fail("NO_RE_STREGONE_REVEAL_CHOICE", "Non c'è una scelta di rivelazione di Re Stregone aperta per questo giocatore.");
  }
  const player = getPlayer(next, playerId);
  const revealed = player.hand.find(item => item.instanceId === String(pending.drawnInstanceId || ""));
  if (!revealed) fail("RE_STREGONE_REVEAL_CARD_MISSING", "La carta pescata non è più presente nella tua mano.");
  const commander = player.commander?.card;
  next.pendingRuleResolution = null;

  if (reveal === true) {
    addLog(next, player.name + " rivela " + (revealed.name || "la carta pescata") + " grazie a Re Stregone.", "card_revealed", {
      phase: "draw", playerId, card: revealed, sourceCard: commander
    });
    if (cardType(revealed) !== "troop") {
      const extraDrawn = drawCardsMutable(next, playerId, 1, commander, "draw");
      addLog(next, "La carta rivelata non è una Truppa: Re Stregone fa pescare 1 carta aggiuntiva.", "effect", {
        phase: "draw", playerId, card: revealed, sourceCard: commander, cards: extraDrawn
      });
    } else {
      addLog(next, "La carta rivelata è una Truppa: non viene pescata una carta aggiuntiva.", "effect", {
        phase: "draw", playerId, card: revealed, sourceCard: commander
      });
    }
  } else {
    addLog(next, player.name + " sceglie di non rivelare la carta pescata grazie a Re Stregone.", "effect", {
      phase: "draw", playerId, sourceCard: commander
    });
  }

  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function resolveBeraKumaGraveyardChoice(state, playerId, instanceId) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "bera_e_kuma_graveyard_choice" || pending.playerId !== playerId) fail("NO_BERA_KUMA_GRAVEYARD_CHOICE", "Non c'è una scelta di Bera e Kuma aperta per questo giocatore.");
  const player = getPlayer(next, playerId);
  const index = player.graveyard.findIndex(item => item.instanceId === String(instanceId || ""));
  if (index < 0) fail("BERA_KUMA_GRAVEYARD_CARD_REQUIRED", "Scegli una carta ancora presente nel tuo cimitero.");
  const returned = player.graveyard.splice(index, 1)[0];
  player.deck.push(returned);
  next.pendingRuleResolution = null;
  addLog(next, player.name + " rimette " + returned.name + " in fondo al mazzo grazie a Bera e Kuma.", "effect", { phase: "effect", playerId, card: returned });
  return next;
}

export function resolveMaiFareArrabbiareLaSposaChoice(state, playerId, troopInstanceId) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "mai_fare_arrabbiare_la_sposa_destroy_choice" || pending.playerId !== playerId) {
    fail("NO_MAI_FARE_ARRABBIARE_CHOICE", "Non c'è una scelta di Mai fare arrabbiare la sposa aperta per questo giocatore.");
  }
  const opponent = getPlayer(next, pending.opponentId);
  const target = getTroopByInstance(opponent, troopInstanceId);
  if (!target) fail("MAI_FARE_ARRABBIARE_TARGET_REQUIRED", "Scegli una Truppa avversaria ancora sul campo.");
  next.pendingRuleResolution = null;
  if (next.phase === "battle_response" && !next.battle) next.phase = "battle";
  destroyTroopByInstance(next, opponent.id, target.card.instanceId, pending.sourceCard || null);
  addLog(next, "Mai fare arrabbiare la sposa distrugge " + target.card.name + " sul terreno avversario.", "effect", {
    phase: "effect", playerId, card: target.card, sourceCard: pending.sourceCard || null, destroyed: true
  });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function resolveVulloTrumpoChoice(state, playerId, choice = {}) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "vullo_trumpo_choice" || pending.playerId !== playerId) fail("NO_VULLO_TRUMPO_CHOICE", "Non c'è una scelta di Vullo Trumpo aperta per questo giocatore.");
  const player = getPlayer(next, playerId);
  if (choice.type === "discard") {
    const index = player.hand.findIndex(item => item.instanceId === String(choice.instanceId || ""));
    if (index < 0) fail("VULLO_TRUMPO_DISCARD_REQUIRED", "Scegli una carta ancora presente nella tua mano.");
    const discarded = player.hand.splice(index, 1)[0];
    player.graveyard.push(discarded);
    addLog(next, player.name + " scarta " + discarded.name + " per Vullo Trumpo.", "effect", { phase: "effect", playerId, card: discarded });
  } else if (choice.type === "destroy") {
    const target = getTroopByInstance(player, choice.instanceId);
    if (target) {
      destroyTroopByInstance(next, playerId, target.card.instanceId, null);
    } else if (player.commander?.zone === "field"
      && player.commander.card?.instanceId === String(choice.instanceId || "")) {
      moveCommanderToGraveyard(player, next, null);
    } else {
      fail("VULLO_TRUMPO_DESTROY_REQUIRED", "Scegli un tuo personaggio ancora sul campo.");
    }
  } else fail("VULLO_TRUMPO_CHOICE_REQUIRED", "Scegli se scartare una carta o distruggere un tuo personaggio.");
  next.pendingRuleResolution = null;
  finishWhenBothDecksEmptyMutable(next);
  return next;
}


export function resolveLadyFuriosaDiscardChoice(state, playerId, choice = {}) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (next.status !== "active"
    || !pending
    || pending.type !== "lady_furiosa_discard_choice"
    || pending.playerId !== playerId) {
    fail("NO_LADY_FURIOSA_CHOICE", "Non c'è una scelta di Lady Furiosa aperta per questo giocatore.");
  }

  const player = getPlayer(next, playerId);
  const commanderOwner = next.players.find(item => item.id === pending.commanderPlayerId);
  const sourceCard = commanderOwner?.commander?.card?.instanceId === pending.commanderInstanceId
    ? commanderOwner.commander.card
    : null;

  if (choice.type === "discard") {
    const index = player.hand.findIndex(item => item.instanceId === String(choice.instanceId || ""));
    if (index < 0) fail("LADY_FURIOSA_DISCARD_REQUIRED", "Scegli una carta ancora presente nella tua mano.");
    const discarded = player.hand.splice(index, 1)[0];
    player.graveyard.push(discarded);
    addLog(next, player.name + " sceglie di scartare " + discarded.name + " per Lady Furiosa.", "effect", {
      phase: "effect", playerId, card: discarded, sourceCard
    });
  } else if (choice.type === "mill") {
    if (!player.deck.length) fail("LADY_FURIOSA_MILL_REQUIRED", "Il tuo mazzo è vuoto: scegli una carta dalla mano da scartare.");
    const milled = player.deck.splice(0, 2);
    player.graveyard.push(...milled);
    addLog(next, player.name + " manda " + milled.length + " carte dalla cima del proprio mazzo al cimitero per Lady Furiosa.", "effect", {
      phase: "effect", playerId, cards: milled, sourceCard
    });
  } else {
    fail("LADY_FURIOSA_CHOICE_REQUIRED", "Scegli se scartare una carta dalla mano oppure le prime due carte del mazzo.");
  }

  next.pendingRuleResolution = null;
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function declareAttack(state, attackerId, troopSlotIndex, target, attackPayment = {}) {
  const next = cloneState(state);
  ensureBattlePhase(next, attackerId);
  if (Number(next.turnNumber) === 1) {
    fail("FIRST_TURN_ATTACK_LOCKED", "Non è possibile dichiarare attacchi durante il primo turno della partita.");
  }
  if (!Number.isInteger(troopSlotIndex) || troopSlotIndex < 0 || troopSlotIndex >= GAME_RULES.maxTroops) {
    fail("INVALID_ATTACKER_SLOT", "Lo slot dell'attaccante non è valido.");
  }
  const attacker = getPlayer(next, attackerId);
  const attackingCard = getFieldCharacterAtSlot(attacker, troopSlotIndex);
  if (!attackingCard) fail("EMPTY_ATTACKER_SLOT", "Non c'è un personaggio da cui dichiarare l'attacco.");

  const attacksAlreadyMade = Number(attackingCard.attacksThisTurn) || 0;
  const attackAllowance = getTroopAttackAllowance(next, attackerId, attackingCard);
  if (attacksAlreadyMade >= attackAllowance) {
    fail("TROOP_ATTACK_ALREADY_USED", (attackingCard.name || "Questa Truppa") + " ha già effettuato tutti gli attacchi disponibili in questo turno.");
  }

  const defenderId = getOtherPlayerId(next, attackerId);
  if (!target || !["player", "troop"].includes(target.type) || target.playerId !== defenderId) {
    fail("INVALID_ATTACK_TARGET", "Il bersaglio deve appartenere al giocatore avversario.");
  }
  if (target.type === "troop" && (!Number.isInteger(target.slotIndex) || target.slotIndex < 0 || target.slotIndex >= GAME_RULES.maxTroops)) {
    fail("INVALID_DEFENDER_SLOT", "Lo slot della Truppa difensiva non è valido.");
  }
  const defender = getPlayer(next, defenderId);
  if (target.type === "troop" && !getFieldCharacterAtSlot(defender, target.slotIndex)) {
    fail("EMPTY_DEFENDER_SLOT", "Non puoi attaccare uno slot che non contiene una Truppa avversaria.");
  }
  const canBypassTroopShield = effectId(attackingCard) === "marchett_nazgull_direct_shields";
  if (target.type === "player") {
    const activeEventId = effectId(next.eventZone?.card);
    if (activeEventId === "pit_niente_criminal_cup_no_shield_attacks") {
      fail("SHIELD_ATTACKS_LOCKED", "L'Evento in gioco impedisce di attaccare gli scudi.");
    }
    if (characterCount(defender) > 0 && !canBypassTroopShield) {
      fail("SHIELDS_PROTECTED_BY_TROOPS", "Non puoi attaccare gli scudi finché il difensore ha almeno una Truppa sul campo, salvo abilità che consentono l'attacco diretto.");
    }
  }

  attackingCard.attacksThisTurn = attacksAlreadyMade + 1;
  const attackContext = {
    attackerId,
    defenderId,
    attackerSlot: troopSlotIndex,
    target: { ...target },
    attackPayment: attackPayment || {},
    defensePayment: { discardInstanceId: attackPayment?.defenseDiscardInstanceId || "" },
    attackerCard: attackingCard,
    cancelled: false
  };

  const troopAttackHandler = TROOP_ATTACK_EFFECTS.get(effectId(attackingCard));
  if (troopAttackHandler) troopAttackHandler({
    state: next, playerId: attackerId, card: attackingCard,
    target: { ...target }, attackPayment: attackPayment || {}, attackContext,
    helpers: {
      grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
        grantAdditionalAttackMutable(next, targetPlayerId, troopInstanceId, amount)
    }
  });

  if (target.type === "troop") {
    const defendingCard = getFieldCharacterAtSlot(defender, target.slotIndex);
    if (defendingCard) {
      const defenseHandler = TROOP_DEFENSE_EFFECTS.get(effectId(defendingCard));
      if (defenseHandler) defenseHandler({
        state: next, playerId: defenderId, card: defendingCard,
        attackerCard: attackingCard, attackContext
      });
    }
  }

  const activeEvent = next.eventZone;
  const eventHandlers = EVENT_EFFECTS.get(effectId(activeEvent?.card));
  if (eventHandlers?.onAttackDeclared) {
    eventHandlers.onAttackDeclared({
      state: next, playerId: activeEvent.controllerId, eventCard: activeEvent.card, attackContext
    });
  }

  if (effectId(attackingCard) === "call_me_pit_team_omega_on_attack") {
    const buffedTroops = attacker.troops.filter(Boolean);
    buffedTroops.forEach(unit => addOmegaMutable(unit, 1));
    addLog(next, "Call Me Pit attacca: tutte le tue Truppe sul campo guadagnano +1 Omega.", "effect", {
      phase: "effect", playerId: attackerId, sourceCard: attackingCard, cards: buffedTroops
    });
  }

  finishWhenBothDecksEmptyMutable(next);
  if (next.status !== "active") return next;

  if (attackContext.cancelled) {
    cleanupTemporaryOmega(next, "battle");
    next.phase = "battle";
    next.battle = null;
    addLog(next, "L'attacco viene annullato da un effetto: la fase battaglia continua.", "effect", { phase: "effect", playerId: attackerId, card: attackingCard });
    return next;
  }

  next.phase = "battle_response";
  next.battle = {
    attackerId,
    defenderId,
    attack: {
      attackerId,
      attackerSlot: troopSlotIndex,
      target: { ...target },
      cancelled: false,
      targetDestroyedByAbility: attackContext.targetDestroyedByAbility || null
    },
    stack: [],
    priorityPlayerId: defenderId,
    lastPassedBy: null
  };
  const declaredDefender = target.type === "troop" ? getFieldCharacterAtSlot(defender, target.slotIndex) : null;
  addLog(next, attacker.name + " dichiara un attacco con " + (attackingCard.name || "una Truppa") + ": il difensore riceve la priorità sulle Spell.", "combat", {
    phase: "battle_response", playerId: attackerId, card: attackingCard,
    cards: [attackingCard, declaredDefender].filter(Boolean), target
  });
  return next;
}

export function playBattleSpell(state, playerId, instanceId, targets = {}) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "battle_response" || !next.battle) {
    fail("NO_BATTLE_WINDOW", "Non è aperta una finestra di risposta.");
  }
  if (next.battle.priorityPlayerId !== playerId) {
    fail("NO_SPELL_PRIORITY", "In questa risposta deve agire l'altro giocatore.");
  }

  const player = getPlayer(next, playerId);
  const { card, index } = findHandCard(player, instanceId);
  if (cardType(card) !== "spell") fail("CARD_IS_NOT_SPELL", "Durante la risposta puoi giocare soltanto una Spell.");
  const key = effectId(card);
  if (!key || !SPELL_EFFECTS.has(key)) {
    fail("SPELL_EFFECT_NOT_REGISTERED", `L'effetto della Spell "${card.name || card.id}" non è ancora implementato.`);
  }
  if (getSpellActivationTiming(card) !== "battle_response") {
    fail("SPELL_WRONG_WINDOW", "Questa Spell non può essere attivata durante il combattimento: può essere giocata soltanto nella fase principale.");
  }
  validateBattleSpellActivation(next, playerId, card, targets || {});

  payAura(player, card);
  removeFromHand(player, index);
  next.battle.stack.push({ card, controllerId: playerId, targets });
  next.battle.priorityPlayerId = getOtherPlayerId(next, playerId);
  next.battle.lastPassedBy = null;
  addLog(next, `${player.name} aggiunge ${card.name || "una Spell"} alla catena.`, "card_played", { phase: "battle_response", playerId, card });
  return next;
}

function triggerTroopShieldDestroyedEffects(state, shieldsDestroyed) {
  if (shieldsDestroyed < 1) return;
  state.players.forEach(player => {
    (player.troops || []).forEach(card => {
      if (!card) return;
      const handler = TROOP_SHIELD_DESTROYED_EFFECTS.get(effectId(card));
      if (handler) handler({
        state, playerId: player.id, card, shieldsDestroyed,
        helpers: {
          grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
            grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
        }
      });
    });
    [...(player.graveyard || [])].forEach(card => {
      const handler = TROOP_SHIELD_DESTROYED_EFFECTS.get(effectId(card));
      if (handler) handler({ state, playerId: player.id, card, shieldsDestroyed });
    });
  });
}

function applyDirectDamageMutable(state, targetPlayerId, amount, sourcePlayerId, sourceCard = null) {
  const target = getPlayer(state, targetPlayerId);
  const damage = Number(amount);
  if (!Number.isInteger(damage) || damage < 1) {
    fail("INVALID_DIRECT_DAMAGE", "Il danno diretto deve essere un numero intero positivo.");
  }
  const before = target.shields;
  target.shields = Math.max(0, target.shields - damage);
  const shieldsDestroyed = before - target.shields;
  addLog(state, `${target.name} subisce ${shieldsDestroyed} danno diretto: restano ${target.shields} scudi.`, "combat", {
    phase: "combat",
    playerId: sourcePlayerId,
    card: sourceCard,
    target: { type: "player", playerId: targetPlayerId }
  });
  triggerTroopShieldDestroyedEffects(state, shieldsDestroyed);
  if (target.shields === 0) {
    state.status = "finished";
    state.winnerId = sourcePlayerId && sourcePlayerId !== targetPlayerId ? sourcePlayerId : null;
    state.finishReason = "shields";
    state.phase = "finished";
    addLog(state, `${target.name} perde tutti gli scudi. Partita terminata.`, "result");
  }
}

export function applyDirectDamage(state, targetPlayerId, amount = 1, source = {}) {
  const next = cloneState(state);
  ensureActiveGame(next);
  applyDirectDamageMutable(next, targetPlayerId, amount, source.playerId ?? null, source.card ?? source.sourceCard ?? null);
  return next;
}

function resolveNonSiMollaReactionsMutable(state, attack, destroyedOwnTroopInstanceId, opposingTroopInstanceId) {
  const reactions = Array.isArray(attack.nonSiMollaReactions) ? attack.nonSiMollaReactions : [];
  reactions.forEach((reaction) => {
    if (reaction.ownTroopInstanceId !== destroyedOwnTroopInstanceId
      || reaction.opposingTroopInstanceId !== opposingTroopInstanceId) return;

    const result = flipCoin();
    addLog(state, "Non si molla lancia una moneta: " + result + ".", "effect", {
      phase: "effect",
      playerId: reaction.controllerId,
      card: reaction.sourceCard
    });

    if (result === "testa") {
      const destroyedOpponent = destroyTroopByInstance(
        state,
        reaction.opposingPlayerId,
        reaction.opposingTroopInstanceId,
        reaction.sourceCard
      );
      if (destroyedOpponent) {
        addLog(state, "Non si molla fa uscire testa e distrugge la Truppa avversaria che ha appena combattuto.", "effect", {
          phase: "effect",
          playerId: reaction.controllerId,
          card: reaction.sourceCard,
          sourceCard: destroyedOpponent
        });
      } else {
        addLog(state, "Non si molla fa uscire testa, ma la Truppa avversaria non è più sul campo.", "warning", {
          phase: "effect",
          playerId: reaction.controllerId,
          card: reaction.sourceCard
        });
      }
    } else {
      addLog(state, "Non si molla fa uscire croce: la Truppa avversaria resta in campo.", "effect", {
        phase: "effect",
        playerId: reaction.controllerId,
        card: reaction.sourceCard
      });
    }
  });
}

function resolveMaiFareArrabbiareLaSposaReactionsMutable(state, attack, destroyedDefenderInstanceId) {
  const reactions = Array.isArray(attack.maiFareArrabbiareLaSposaReactions)
    ? attack.maiFareArrabbiareLaSposaReactions
    : [];
  reactions.forEach(reaction => {
    if (reaction.defenderInstanceId !== destroyedDefenderInstanceId) return;
    const owner = getPlayer(state, reaction.controllerId);
    const drawn = drawCardsMutable(state, reaction.controllerId, 1, reaction.sourceCard, "effect");
    if (!drawn.length) {
      addLog(state, "Mai fare arrabbiare la sposa non può pescare: il tuo mazzo è vuoto.", "warning", {
        phase: "effect", playerId: reaction.controllerId, card: reaction.sourceCard
      });
      return;
    }
    const revealed = drawn[0];
    addLog(state, owner.name + " rivela la carta pescata con Mai fare arrabbiare la sposa: " + (revealed.name || "carta senza nome") + ".", "card_revealed", {
      phase: "effect", playerId: reaction.controllerId, card: revealed, sourceCard: reaction.sourceCard, cards: [revealed]
    });
    if (!isCharacterCard(revealed)) {
      addLog(state, "La carta rivelata non è un Personaggio: nessuna Truppa viene distrutta.", "effect", {
        phase: "effect", playerId: reaction.controllerId, card: revealed, sourceCard: reaction.sourceCard
      });
      return;
    }
    const opponent = getPlayer(state, reaction.opponentId);
    if (!(opponent.troops || []).some(Boolean)) {
      addLog(state, "La carta rivelata è un Personaggio, ma l'avversario non controlla Truppe da distruggere.", "effect", {
        phase: "effect", playerId: reaction.controllerId, card: revealed, sourceCard: reaction.sourceCard
      });
      return;
    }
    state.pendingRuleResolution = {
      type: "mai_fare_arrabbiare_la_sposa_destroy_choice",
      playerId: reaction.controllerId,
      opponentId: reaction.opponentId,
      revealedInstanceId: revealed.instanceId,
      revealedCard: { ...revealed },
      sourceCard: reaction.sourceCard
    };
    addLog(state, "La carta rivelata è un Personaggio: scegli una Truppa avversaria da distruggere con Mai fare arrabbiare la sposa.", "effect", {
      phase: "effect", playerId: reaction.controllerId, card: revealed, sourceCard: reaction.sourceCard
    });
  });
}

function resolveDeclaredAttackMutable(state, attack) {
  const attacker = getPlayer(state, attack.attackerId);
  const attackingCard = getFieldCharacterAtSlot(attacker, attack.attackerSlot);
  const attackerSnapshot = attackingCard ? { ...attackingCard } : null;
  if (!attackingCard) {
    addLog(state, "L'attacco non si risolve: la Truppa attaccante non è più sul campo.", "warning");
    return;
  }

  if (attack.target.type === "player") {
    const defender = getPlayer(state, attack.target.playerId);
    if (characterCount(defender) > 0 && effectId(attackingCard) !== "marchett_nazgull_direct_shields") {
      addLog(state, `L'attacco agli scudi di ${defender.name} viene bloccato: ha ancora Truppe sul campo.`, "combat");
      return;
    }
    applyDirectDamageMutable(state, attack.target.playerId, 1, attack.attackerId, attackerSnapshot);
    return;
  }

  const defender = getPlayer(state, attack.target.playerId);
  const defendingCard = getFieldCharacterAtSlot(defender, attack.target.slotIndex);
  const defenderSnapshot = defendingCard ? { ...defendingCard } : null;
  if (!defendingCard) {
    const directAbility = attack.targetDestroyedByAbility;
    if (directAbility?.destroyedCard) {
      addLog(state,
        (directAbility.sourceCard?.name || "L'abilità della Truppa attaccante")
          + " aveva già distrutto " + (directAbility.destroyedCard.name || "il bersaglio")
          + " direttamente: il confronto Omega non viene eseguito.",
        "combat",
        {
          phase: "combat",
          playerId: attack.attackerId,
          card: attackerSnapshot,
          sourceCard: directAbility.sourceCard || null,
          cards: [attackerSnapshot, directAbility.destroyedCard].filter(Boolean),
          target: attack.target
        }
      );
    } else {
      addLog(state, "Il bersaglio non è più nello slot indicato: il confronto Omega non viene eseguito.", "warning");
    }
    return;
  }

  const attackerOmega = effectiveOmegaValue(state, attack.attackerId, attackingCard);
  const defenderOmega = effectiveOmegaValue(state, attack.target.playerId, defendingCard);
  const omegaComparison = {
    attackerOmega,
    defenderOmega,
    result: attackerOmega > defenderOmega ? "attacker_wins" : attackerOmega < defenderOmega ? "defender_wins" : "tie"
  };
  if (attackerOmega > defenderOmega) {
    moveFieldCharacterToGraveyard(defender, attack.target.slotIndex, state, attackerSnapshot);
    addLog(state, `${attackingCard.name || "Il personaggio attaccante"} prevale in Omega (${attackerOmega} contro ${defenderOmega}): il personaggio difensivo viene distrutto.`, "combat", { phase: "combat", playerId: attack.attackerId, card: attackerSnapshot, cards: [attackerSnapshot, defenderSnapshot].filter(Boolean), destroyedCards: [defenderSnapshot], omegaComparison });
    if (attack.tiPresto5EuroExtraAttack?.playerId === attack.attackerId
      && attack.tiPresto5EuroExtraAttack?.troopInstanceId === attackingCard.instanceId
      && attack.tiPresto5EuroExtraAttack?.opposingTroopInstanceId === defenderSnapshot.instanceId) {
      grantAdditionalAttackMutable(state, attack.attackerId, attackingCard.instanceId, 1);
      addLog(state, "Ti presto 5 euro: la Truppa che ha vinto il combattimento ottiene un secondo attacco.", "effect", {
        phase: "effect", playerId: attack.attackerId, card: attack.tiPresto5EuroExtraAttack.sourceCard || null, sourceCard: attackingCard
      });
    }
    resolveMaiFareArrabbiareLaSposaReactionsMutable(state, attack, defenderSnapshot.instanceId);
    const commander = attacker.commander;
    if (commander?.zone === "field" && commander.card.commander_passive_effect_id === "criminal_dux_winning_combat_draw") {
      drawCardsMutable(state, attacker.id, 1, commander.card);
      addLog(state, "Criminal Dux fa pescare una carta dopo la vittoria in combattimento.", "effect", { phase: "effect", playerId: attacker.id, card: commander.card });
    }
    const activeEvent = state.eventZone;
    const eventHandlers = EVENT_EFFECTS.get(effectId(activeEvent?.card));
    if (eventHandlers?.onCombatVictory) eventHandlers.onCombatVictory({
      state, playerId: activeEvent.controllerId, eventCard: activeEvent.card,
      attack, attackingTroop: attackingCard, destroyedTroop: defenderSnapshot,
      helpers: {
        grantAdditionalAttack: (targetPlayerId, troopInstanceId, amount = 1) =>
          grantAdditionalAttackMutable(state, targetPlayerId, troopInstanceId, amount)
      }
    });
    resolveNonSiMollaReactionsMutable(state, attack, defenderSnapshot.instanceId, attackerSnapshot.instanceId);
  } else if (attackerOmega < defenderOmega) {
    moveFieldCharacterToGraveyard(attacker, attack.attackerSlot, state, defendingCard);
    addLog(state, `${defendingCard.name || "Il personaggio difensivo"} prevale in Omega (${defenderOmega} contro ${attackerOmega}): il personaggio attaccante viene distrutto.`, "combat", { phase: "combat", playerId: attack.target.playerId, card: attackerSnapshot, cards: [attackerSnapshot, defenderSnapshot].filter(Boolean), destroyedCards: [attackerSnapshot], omegaComparison });
    if (attack.tiPresto5EuroExtraAttack?.playerId === defender.id
      && attack.tiPresto5EuroExtraAttack?.troopInstanceId === defendingCard.instanceId
      && attack.tiPresto5EuroExtraAttack?.opposingTroopInstanceId === attackerSnapshot.instanceId) {
      grantAdditionalAttackMutable(state, defender.id, defendingCard.instanceId, 1);
      addLog(state, "Ti presto 5 euro: la Truppa che ha vinto il combattimento da difensore ottiene un secondo attacco.", "effect", {
        phase: "effect", playerId: defender.id, card: attack.tiPresto5EuroExtraAttack.sourceCard || null, sourceCard: defendingCard
      });
    }
    const commander = defender.commander;
    if (commander?.zone === "field" && commander.card.commander_passive_effect_id === "criminal_dux_winning_combat_draw") {
      drawCardsMutable(state, defender.id, 1, commander.card);
      addLog(state, "Criminal Dux fa pescare una carta dopo la vittoria in combattimento.", "effect", { phase: "effect", playerId: defender.id, card: commander.card });
    }
    resolveNonSiMollaReactionsMutable(state, attack, attackerSnapshot.instanceId, defenderSnapshot.instanceId);
  } else {
    moveFieldCharacterToGraveyard(attacker, attack.attackerSlot, state, defenderSnapshot);
    moveFieldCharacterToGraveyard(defender, attack.target.slotIndex, state, attackerSnapshot);
    addLog(state, `Omega pari (${attackerOmega} a ${defenderOmega}): entrambi i personaggi vengono distrutti.`, "combat", { phase: "combat", playerId: attack.attackerId, card: attackerSnapshot, cards: [attackerSnapshot, defenderSnapshot].filter(Boolean), destroyedCards: [attackerSnapshot, defenderSnapshot].filter(Boolean), omegaComparison });
  }
}

function resolveBattleMutable(state) {
  let battle = state.battle;
  const stack = [...(battle?.stack || [])].reverse();

  stack.forEach((item) => {
    // When a resolving Spell ends the game, later cards in the stack do not
    // resolve, but they must still leave the stack and enter their owners'
    // graveyards so no card disappears from the game state.
    if (state.status !== "active") {
      getPlayer(state, item.controllerId).graveyard.push(item.card);
      addLog(state, `La Spell ${item.card.name || item.card.id} non si risolve perché la partita è terminata.`, "card_resolved", {
        phase: "resolution", playerId: item.controllerId, card: item.card
      });
      return;
    }

    const atomicState = cloneState(state);
    try {
      executeSpellEffect(atomicState, item.card, item.controllerId, item.targets, atomicState.battle?.attack || null);
      getPlayer(atomicState, item.controllerId).graveyard.push(item.card);
      addLog(atomicState, `Si risolve la Spell ${item.card.name || item.card.id}.`, "card_resolved", { phase: "resolution", playerId: item.controllerId, card: item.card });
      finishWhenBothDecksEmptyMutable(atomicState);
      Object.keys(state).forEach(key => { state[key] = atomicState[key]; });
      battle = state.battle;
    } catch (error) {
      getPlayer(state, item.controllerId).graveyard.push(item.card);
      addLog(state, `La Spell ${item.card.name || item.card.id} non si risolve: ${error?.message || "bersagli non più validi"}. La carta va nel cimitero.`, "warning", {
        phase: "resolution", playerId: item.controllerId, card: item.card
      });
      battle = state.battle;
    }
  });

  if (state.pendingRuleResolution?.type === "final_battle_discard_choice") {
    const responder = getPlayer(state, state.pendingRuleResolution.playerId);
    if (!responder.hand.length) {
      const playerId = responder.id;
      state.pendingRuleResolution = null;
      addLog(state, "Final Battle non richiede più uno scarto: " + responder.name + " non ha carte in mano.", "effect", {
        phase: "effect", playerId
      });
    }
  }

  battle = state.battle || battle;
  if (state.status === "active" && !battle?.attack?.cancelled) resolveDeclaredAttackMutable(state, battle.attack);
  cleanupTemporaryOmega(state, "battle");
  state.battle = null;
  finishWhenBothDecksEmptyMutable(state);
  if (state.status === "active" && !state.pendingRuleResolution) state.phase = "battle";
  if (state.status === "finished") state.phase = "finished";
}

export function passBattlePriority(state, playerId) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "battle_response" || !next.battle) {
    fail("NO_BATTLE_WINDOW", "Non è aperta una finestra di risposta.");
  }
  if (next.battle.priorityPlayerId !== playerId) {
    fail("NO_SPELL_PRIORITY", "Non hai la priorità per passare in questo momento.");
  }

  const otherId = getOtherPlayerId(next, playerId);
  if (next.battle.lastPassedBy === otherId) {
    addLog(next, "Entrambi i giocatori passano: la catena si risolve dall'ultima Spell giocata alla prima.");
    resolveBattleMutable(next);
  } else {
    next.battle.lastPassedBy = playerId;
    next.battle.priorityPlayerId = otherId;
    addLog(next, `${getPlayer(next, playerId).name} passa la priorità.`);
  }
  return next;
}

/**
 * Conclude la prima fase principale e apre la finestra degli attacchi.
 * La battaglia rimane aperta fino alla scelta esplicita di passare alla seconda fase principale.
 */
export function beginBattlePhase(state, playerId) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  if (Number(next.mainPhaseNumber || 1) !== 1) {
    fail("BATTLE_PHASE_ALREADY_COMPLETED", "La fase battaglia è già stata superata in questo turno.");
  }

  next.phase = "battle";
  next.battle = null;
  addLog(next, getPlayer(next, playerId).name + " entra nella fase battaglia.", "phase", {
    phase: "battle_phase", playerId
  });
  return next;
}

/**
 * Permette di saltare la battaglia e passare direttamente alla seconda fase principale.
 */
export function skipBattlePhase(state, playerId) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  if (Number(next.mainPhaseNumber || 1) !== 1) {
    fail("BATTLE_PHASE_ALREADY_COMPLETED", "La fase battaglia è già stata superata in questo turno.");
  }

  next.mainPhaseNumber = 2;
  next.phase = "main";
  addLog(next, getPlayer(next, playerId).name + " salta la battaglia e passa alla seconda fase principale.", "phase", {
    phase: "main_2", playerId
  });
  return next;
}

/**
 * Chiude la fase battaglia dopo uno o più attacchi (o senza attaccare).
 */
export function finishBattlePhase(state, playerId) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "battle" || next.battle) {
    fail("CANNOT_FINISH_BATTLE", "Prima devi completare la risposta e la risoluzione di ogni combattimento.");
  }
  if (next.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può concludere la battaglia soltanto il giocatore attivo.");
  }

  next.mainPhaseNumber = 2;
  next.phase = "main";
  addLog(next, getPlayer(next, playerId).name + " conclude la battaglia e passa alla seconda fase principale.", "phase", {
    phase: "main_2", playerId
  });
  return next;
}

export function resolveOmegaTie(state) {
  const next = cloneState(state);
  if (!next.pendingRuleResolution || next.pendingRuleResolution.type !== "omega_tie") {
    fail("NO_PENDING_OMEGA_TIE", "Non c'è uno scontro Omega pari da recuperare.");
  }
  const pending = next.pendingRuleResolution;
  moveTroopToGraveyard(getPlayer(next, pending.attackerId), pending.attackerSlot, next);
  moveTroopToGraveyard(getPlayer(next, pending.defenderId), pending.defenderSlot, next);
  next.pendingRuleResolution = null;
  next.phase = "battle";
  addLog(next, "Omega pari: entrambe le Truppe vengono distrutte.", "combat");
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

/** Concede la partita: l'altro giocatore vince immediatamente. */
export function surrenderGame(state, playerId) {
  const next = cloneState(state);
  if (next.status !== "active") fail("GAME_OVER", "La partita è già terminata.");
  const loser = getPlayer(next, playerId);
  const winnerId = getOtherPlayerId(next, playerId);
  const winner = getPlayer(next, winnerId);
  next.status = "finished";
  next.phase = "finished";
  next.winnerId = winner.id;
  next.finishReason = "surrender";
  next.battle = null;
  next.pendingRuleResolution = null;
  addLog(next, loser.name + " si arrende: " + winner.name + " vince per resa.", "result", {
    phase: "result",
    playerId: loser.id
  });
  return next;
}

/**
 * Scadenza del timer: chiude il turno attivo anche se il giocatore non ha
 * raggiunto la seconda fase principale.
 *
 * Le risposte aperte al combattimento vengono passate automaticamente fino
 * alla risoluzione della catena. Le scelte obbligatorie di Scarta la prigione
 * vengono risolte con un costo predefinito (prima carta in mano, altrimenti
 * prima Truppa); poi si applicano normalmente gli effetti di fine turno.
 */
export function expireTurn(state, playerId) {
  let next = cloneState(state);
  // Timer expiry is also responsible for applying deterministic fallbacks
  // to pending choices; unlike ordinary player actions, it must be allowed
  // to enter while pendingRuleResolution is set.
  if (next.status !== "active") fail("GAME_OVER", "La partita è già terminata.");
  if (next.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Il timer può concludere soltanto il turno del giocatore attivo.");
  }

  if (next.pendingRuleResolution?.type === "scarta_la_prigione_choice") {
    const player = getPlayer(next, playerId);
    if (player.hand.length > 0) {
      next = resolveScartaLaPrigioneChoice(next, playerId, {
        type: "discard",
        instanceId: player.hand[0].instanceId
      });
      addLog(next, "Tempo scaduto: Scarta la prigione viene risolta scartando la prima carta della mano.", "warning", {
        phase: "effect", playerId
      });
    } else {
      const firstTroop = (player.troops || []).find(Boolean);
      if (firstTroop) {
        next = resolveScartaLaPrigioneChoice(next, playerId, {
          type: "destroy",
          instanceId: firstTroop.instanceId
        });
        addLog(next, "Tempo scaduto: Scarta la prigione viene risolta distruggendo la prima Truppa disponibile.", "warning", {
          phase: "effect", playerId, card: firstTroop
        });
      } else {
        next.pendingRuleResolution = null;
        addLog(next, "Tempo scaduto: non ci sono carte o Truppe disponibili per risolvere Scarta la prigione.", "warning", {
          phase: "effect", playerId
        });
      }
    }
  } else if (next.pendingRuleResolution?.type === "final_battle_discard_choice") {
    const pending = next.pendingRuleResolution;
    const responder = getPlayer(next, pending.playerId);
    if (responder.hand.length) {
      next = resolveFinalBattleDiscardChoice(next, responder.id, responder.hand[0].instanceId);
      addLog(next, "Tempo scaduto: Final Battle viene risolta scartando la prima carta della mano del difensore.", "warning", {
        phase: "effect", playerId: responder.id
      });
    } else {
      next.pendingRuleResolution = null;
      if (next.phase === "battle_response" && !next.battle) next.phase = "battle";
    }
  } else if (next.pendingRuleResolution?.type === "bera_e_kuma_graveyard_choice") {
    const pending = next.pendingRuleResolution;
    const owner = getPlayer(next, pending.playerId);
    if (owner.graveyard.length) next = resolveBeraKumaGraveyardChoice(next, pending.playerId, owner.graveyard[0].instanceId);
    else next.pendingRuleResolution = null;
  } else if (next.pendingRuleResolution?.type === "vullo_trumpo_choice") {
    const pending = next.pendingRuleResolution;
    const owner = getPlayer(next, pending.playerId);
    if (owner.hand.length) next = resolveVulloTrumpoChoice(next, pending.playerId, { type: "discard", instanceId: owner.hand[0].instanceId });
    else {
      const firstTroop = (owner.troops || []).find(Boolean);
      if (firstTroop) next = resolveVulloTrumpoChoice(next, pending.playerId, { type: "destroy", instanceId: firstTroop.instanceId });
      else if (owner.commander?.zone === "field" && owner.commander.card) {
        next = resolveVulloTrumpoChoice(next, pending.playerId, { type: "destroy", instanceId: owner.commander.card.instanceId });
      } else next.pendingRuleResolution = null;
    }
  } else if (next.pendingRuleResolution?.type === "mai_fare_arrabbiare_la_sposa_destroy_choice") {
    const pending = next.pendingRuleResolution;
    const opponent = getPlayer(next, pending.opponentId);
    const firstTroop = (opponent.troops || []).find(Boolean);
    if (firstTroop) next = resolveMaiFareArrabbiareLaSposaChoice(next, pending.playerId, firstTroop.instanceId);
    else next.pendingRuleResolution = null;
  } else if (next.pendingRuleResolution?.type === "lady_furiosa_discard_choice") {
    const pending = next.pendingRuleResolution;
    const owner = getPlayer(next, pending.playerId);
    if (owner.deck.length) {
      next = resolveLadyFuriosaDiscardChoice(next, pending.playerId, { type: "mill" });
      addLog(next, "Tempo scaduto: Lady Furiosa viene risolta mandando al cimitero le prime due carte del mazzo avversario.", "warning", { phase: "effect", playerId: pending.playerId });
    } else if (owner.hand.length) {
      next = resolveLadyFuriosaDiscardChoice(next, pending.playerId, { type: "discard", instanceId: owner.hand[0].instanceId });
      addLog(next, "Tempo scaduto: Lady Furiosa viene risolta scartando la prima carta della mano avversaria.", "warning", { phase: "effect", playerId: pending.playerId });
    } else {
      next.pendingRuleResolution = null;
    }
  } else if (next.pendingRuleResolution?.type === "giorgia_darco_draw_choice") {
    const pending = next.pendingRuleResolution;
    const firstId = pending.revealedInstanceIds?.[0];
    if (firstId) {
      next = resolveGiorgiaDarcoDrawChoice(next, pending.playerId, firstId);
      addLog(next, "Tempo scaduto: Giorgia D'Arco viene risolta scegliendo la prima carta rivelata.", "warning", { phase: "draw", playerId: pending.playerId });
    } else next.pendingRuleResolution = null;
  } else if (next.pendingRuleResolution?.type === "re_stregone_optional_reveal") {
    const pending = next.pendingRuleResolution;
    next = resolveReStregoneRevealChoice(next, pending.playerId, false);
    addLog(next, "Tempo scaduto: Re Stregone non rivela la carta appena pescata.", "warning", {
      phase: "draw", playerId: pending.playerId
    });
  } else if (next.pendingRuleResolution?.type === "re_stregone_draw_bottom_choice") {
    const pending = next.pendingRuleResolution;
    const owner = getPlayer(next, pending.playerId);
    if (owner.hand.length) {
      next = resolveReStregoneDrawChoice(next, pending.playerId, owner.hand[0].instanceId);
      addLog(next, "Tempo scaduto: Re Stregone Sburrazio viene risolto mettendo in fondo la prima carta della mano.", "warning", { phase: "draw", playerId: pending.playerId });
    } else next.pendingRuleResolution = null;
  } else if (next.pendingRuleResolution?.type === "omega_tie") {
    next = resolveOmegaTie(next);
  } else if (next.pendingRuleResolution) {
    fail("UNRESOLVED_RULE_RESOLUTION", "Non è possibile terminare automaticamente il turno con questa scelta ancora aperta.");
  }

  let safetyPasses = 0;
  while (next.status === "active" && next.phase === "battle_response" && next.battle && safetyPasses < 4) {
    next = passBattlePriority(next, next.battle.priorityPlayerId);
    safetyPasses += 1;
  }
  if (next.status !== "active") return next;
  if (next.phase === "battle_response" || next.battle) {
    fail("BATTLE_RESPONSE_NOT_RESOLVED", "La risposta al combattimento non si è risolta: il turno non può essere chiuso.");
  }

  const playerName = getPlayer(next, playerId).name;
  next.phase = "main";
  next.mainPhaseNumber = 2;
  next.battle = null;
  addLog(next, "Tempo scaduto per " + playerName + ": il turno viene terminato automaticamente.", "warning", {
    phase: "turn_end", playerId
  });
  return endTurn(next, playerId);
}

export function resolveFinalBattleDiscardChoice(state, playerId, instanceId) {
  const next = cloneState(state);
  const pending = next.pendingRuleResolution;
  if (!pending || pending.type !== "final_battle_discard_choice" || pending.playerId !== playerId) {
    fail("NO_FINAL_BATTLE_DISCARD_CHOICE", "Non c'è una scelta di scarto di Final Battle aperta per questo giocatore.");
  }
  const player = getPlayer(next, playerId);
  const index = player.hand.findIndex(item => item.instanceId === String(instanceId || ""));
  if (index < 0) fail("FINAL_BATTLE_DISCARD_REQUIRED", "Scegli una carta ancora presente nella tua mano.");
  const [discarded] = player.hand.splice(index, 1);
  player.graveyard.push(discarded);
  next.pendingRuleResolution = null;
  if (next.phase === "battle_response" && !next.battle) next.phase = "battle";
  addLog(next, player.name + " sceglie di scartare " + discarded.name + " per Final Battle.", "effect", {
    phase: "effect", playerId, card: discarded
  });
  finishWhenBothDecksEmptyMutable(next);
  return next;
}

export function endTurn(state, playerId) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "main" || next.battle || Number(next.mainPhaseNumber || 1) !== 2) {
    fail("CANNOT_END_TURN", "Puoi terminare il turno soltanto dopo la seconda fase principale.");
  }
  if (next.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può terminare il turno soltanto il giocatore attivo.");
  }

  const currentPlayer = getPlayer(next, playerId);
  (currentPlayer.troops || []).filter(Boolean).forEach(card => {
    const handler = TROOP_END_TURN_EFFECTS.get(effectId(card));
    if (handler) handler({ state: next, playerId, card });
  });
  cleanupTemporaryOmega(next, "turn");
  const pendingDestructions = next.delayedDestruction || [];
  next.delayedDestruction = pendingDestructions.filter(entry => {
    if (entry.activatorId !== playerId || Number(entry.dueTurnNumber) > next.turnNumber) return true;
    const targetPlayer = getPlayer(next, entry.ownerId);
    const target = getTroopByInstance(targetPlayer, entry.instanceId);
    if (target) {
      destroyTroopByInstance(next, targetPlayer.id, target.card.instanceId, entry.sourceCard);
      addLog(next, target.card.name + " viene distrutto alla fine del turno per l'effetto di " + (entry.sourceCard?.name || "una carta") + ".", "effect", { phase: "effect", playerId, card: target.card, sourceCard: entry.sourceCard });
    }
    return false;
  });
  finishWhenBothDecksEmptyMutable(next);
  if (next.status !== "active") return next;

  const nextPlayerId = getOtherPlayerId(next, playerId);
  next.activePlayerId = nextPlayerId;
  next.turnNumber += 1;
  addLog(next, `Termina il turno di ${getPlayer(next, playerId).name}.`, "phase", { phase: "turn_end", playerId });
  beginTurnMutable(next, nextPlayerId);
  return next;
}
