/**
 * Topoloni Goat - motore di gioco (core).
 *
 * Le funzioni restituiscono un nuovo stato: non mutano lo stato ricevuto.
 * Per usare le carte occorre normalizzare i dati catalogo con:
 * { id, name, game_type: "troop" | "spell", aura_cost, omega, effect_id }.
 * Le abilità Spell si collegano con registerSpellEffect().
 */

export const GAME_RULES = Object.freeze({
  startingHand: 4,
  startingShields: 3,
  auraPerTurn: 1,
  maxTroops: 3,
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

function fail(code, message) {
  throw new GameRuleError(code, message);
}

function cloneState(state) {
  return JSON.parse(JSON.stringify(state));
}

function cardType(card) {
  const value = String(card?.game_type ?? card?.topoloni_goat_type ?? card?.type ?? "")
    .trim()
    .toLowerCase();
  if (value === "troop" || value === "truppa") return "troop";
  if (value === "spell") return "spell";
  return value;
}

function auraCost(card) {
  const value = Number(card?.aura_cost ?? card?.auraCost);
  if (!Number.isFinite(value) || value < 0) {
    fail("INVALID_AURA_COST", `Costo Aura non valido per "${card?.name || card?.id || "carta"}".`);
  }
  return value;
}

function omegaValue(card) {
  const value = Number(card?.omega);
  if (!Number.isFinite(value) || value < 0) {
    fail("INVALID_OMEGA", `Valore Omega non valido per "${card?.name || card?.id || "truppa"}".`);
  }
  return value;
}

function effectId(card) {
  return String(card?.effect_id ?? card?.effectId ?? card?.ability_effect_id ?? "").trim();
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

function ensureActiveGame(state) {
  if (state.status !== "active") fail("GAME_OVER", "La partita è già terminata.");
  if (state.pendingRuleResolution) {
    fail("RULE_PENDING", "Prima va definita o risolta la regola ancora in sospeso.");
  }
}

function ensureMainPhase(state, playerId) {
  ensureActiveGame(state);
  if (state.phase !== "main" || state.battle) {
    fail("WRONG_PHASE", "Questa azione è disponibile soltanto fuori dalla finestra di combattimento.");
  }
  if (state.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può agire soltanto il giocatore di turno.");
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
}

function addLog(state, message, type = "info") {
  state.log.push({ turn: state.turnNumber, type, message, at: new Date().toISOString() });
}

function removeFromHand(player, index) {
  return player.hand.splice(index, 1)[0];
}

function moveTroopToGraveyard(player, slotIndex) {
  const card = player.troops[slotIndex];
  if (!card) return null;
  player.troops[slotIndex] = null;
  player.graveyard.push(card);
  return card;
}

function beginTurnMutable(state, playerId) {
  const player = getPlayer(state, playerId);
  player.aura += GAME_RULES.auraPerTurn;

  if (player.deck.length) {
    const card = player.deck.shift();
    player.hand.push(card);
    addLog(state, `${player.name} pesca una carta.`);
  } else {
    addLog(state, `${player.name} non può pescare: il mazzo è vuoto.`, "warning");
  }

  addLog(state, `${player.name} guadagna 1 Aura (totale: ${player.aura}).`);
  state.phase = "main";
  state.battle = null;
}

function buildDeck(player, cardsById, random) {
  const entries = Array.isArray(player.deck) ? player.deck : player.deck?.cards;
  if (!Array.isArray(entries)) fail("INVALID_DECK", `Mazzo non valido per ${player.name || player.id}.`);

  const cards = [];
  entries.forEach((entry) => {
    const cardId = String(entry.card_id ?? entry.cardId ?? entry.id ?? "");
    const quantity = Number(entry.quantity ?? 1);
    if (!cardId || !Number.isInteger(quantity) || quantity < 1) {
      fail("INVALID_DECK_CARD", "Una voce del mazzo ha ID o quantità non validi.");
    }
    const definition = cardsById instanceof Map
      ? cardsById.get(cardId)
      : cardsById?.[cardId];
    const base = definition || entry.card || entry;
    for (let copy = 0; copy < quantity; copy += 1) {
      cards.push({
        ...base,
        id: base.id ?? cardId,
        cardId,
        instanceId: `${player.id}:${cardId}:${cards.length}`
      });
    }
  });

  if (cards.length < GAME_RULES.startingHand) {
    fail("DECK_TOO_SMALL", `Il mazzo di ${player.name || player.id} deve contenere almeno 4 carte.`);
  }
  if (cards.length > GAME_RULES.maxDeckSize) {
    fail("DECK_TOO_LARGE", `Il mazzo di ${player.name || player.id} supera il limite di 20 carte.`);
  }

  for (let index = cards.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [cards[index], cards[swapIndex]] = [cards[swapIndex], cards[index]];
  }
  return cards;
}

export function registerSpellEffect(id, handler) {
  const key = String(id || "").trim();
  if (!key || typeof handler !== "function") {
    fail("INVALID_EFFECT_REGISTRATION", "Per registrare un effetto servono un ID e una funzione.");
  }
  SPELL_EFFECTS.set(key, handler);
  return () => SPELL_EFFECTS.delete(key);
}

function executeSpellEffect(state, card, controllerId, targets, battle) {
  const key = effectId(card);
  const handler = key ? SPELL_EFFECTS.get(key) : null;
  if (!handler) {
    fail("SPELL_EFFECT_NOT_REGISTERED", `L'effetto della Spell "${card.name || card.id}" non è ancora implementato.`);
  }
  handler(state, {
    card,
    controllerId,
    targets: targets || {},
    battle: battle || null,
    helpers: {
      dealDirectDamage: (targetPlayerId, amount = 1) =>
        applyDirectDamageMutable(state, targetPlayerId, amount, controllerId),
      gainAura: (targetPlayerId, amount = 1) => {
        const value = Number(amount);
        if (!Number.isInteger(value) || value < 0) fail("INVALID_AURA_CHANGE", "La variazione di Aura deve essere un intero non negativo.");
        getPlayer(state, targetPlayerId).aura += value;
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
          target.hand.push(target.deck.shift());
          addLog(state, `${target.name} pesca una carta per effetto Spell.`);
        }
      },
      destroyTroop: (targetPlayerId, slotIndex) => {
        if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= GAME_RULES.maxTroops) {
          fail("INVALID_TROOP_SLOT", "Lo slot Truppa indicato dall'effetto non è valido.");
        }
        moveTroopToGraveyard(getPlayer(state, targetPlayerId), slotIndex);
      }
    }
  });
}

export function createGameState({ players, cardsById = {}, random = Math.random }) {
  if (!Array.isArray(players) || players.length !== 2) {
    fail("TWO_PLAYERS_REQUIRED", "Topoloni Goat si gioca in due: servono esattamente due giocatori.");
  }

  const prepared = players.map((player) => {
    if (!player?.id) fail("PLAYER_ID_REQUIRED", "Ogni giocatore deve avere un ID.");
    const deck = buildDeck(player, cardsById, random);
    return {
      id: player.id,
      name: player.name || String(player.id),
      deck,
      hand: [],
      graveyard: [],
      troops: Array(GAME_RULES.maxTroops).fill(null),
      commander: null,
      shields: GAME_RULES.startingShields,
      aura: 0
    };
  });

  const state = {
    status: "active",
    phase: "main",
    turnNumber: 1,
    activePlayerId: prepared[0].id,
    players: prepared,
    battle: null,
    pendingRuleResolution: null,
    winnerId: null,
    log: []
  };

  prepared.forEach((player) => {
    for (let index = 0; index < GAME_RULES.startingHand; index += 1) {
      player.hand.push(player.deck.shift());
    }
    addLog(state, `${player.name} inizia con 4 carte e 3 scudi.`);
  });

  addLog(state, `Inizia la partita: tocca a ${prepared[0].name}.`);
  beginTurnMutable(state, prepared[0].id);
  return state;
}

export function playTroop(state, playerId, instanceId, slotIndex) {
  const next = cloneState(state);
  ensureMainPhase(next, playerId);
  if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= GAME_RULES.maxTroops) {
    fail("INVALID_TROOP_SLOT", "La truppa deve essere collocata in uno dei tre slot disponibili.");
  }

  const player = getPlayer(next, playerId);
  if (player.troops[slotIndex]) fail("TROOP_SLOT_OCCUPIED", "Questo slot truppa è già occupato.");
  const { card, index } = findHandCard(player, instanceId);
  if (cardType(card) !== "troop") fail("CARD_IS_NOT_TROOP", "Questa carta non è classificata come Truppa.");

  omegaValue(card);
  payAura(player, card);
  player.troops[slotIndex] = removeFromHand(player, index);
  addLog(next, `${player.name} evoca ${card.name || "una Truppa"} nello slot ${slotIndex + 1}.`);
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

  payAura(player, card);
  removeFromHand(player, index);
  executeSpellEffect(next, card, playerId, targets, null);
  getPlayer(next, playerId).graveyard.push(card);
  addLog(next, `${player.name} gioca la Spell ${card.name || card.id}.`);
  return next;
}

export function declareAttack(state, attackerId, troopSlotIndex, target) {
  const next = cloneState(state);
  ensureMainPhase(next, attackerId);
  if (!Number.isInteger(troopSlotIndex) || troopSlotIndex < 0 || troopSlotIndex >= GAME_RULES.maxTroops) {
    fail("INVALID_ATTACKER_SLOT", "Lo slot dell'attaccante non è valido.");
  }
  const attacker = getPlayer(next, attackerId);
  const attackingCard = attacker.troops[troopSlotIndex];
  if (!attackingCard) fail("EMPTY_ATTACKER_SLOT", "Non c'è una Truppa da cui dichiarare l'attacco.");

  const defenderId = getOtherPlayerId(next, attackerId);
  if (!target || !["player", "troop"].includes(target.type) || target.playerId !== defenderId) {
    fail("INVALID_ATTACK_TARGET", "Il bersaglio deve appartenere al giocatore avversario.");
  }
  if (target.type === "troop" && (!Number.isInteger(target.slotIndex) || target.slotIndex < 0 || target.slotIndex >= GAME_RULES.maxTroops)) {
    fail("INVALID_DEFENDER_SLOT", "Lo slot della Truppa difensiva non è valido.");
  }

  next.phase = "battle_response";
  next.battle = {
    attackerId,
    defenderId,
    attack: {
      attackerId,
      attackerSlot: troopSlotIndex,
      target: { ...target }
    },
    stack: [],
    priorityPlayerId: defenderId,
    lastPassedBy: null
  };
  addLog(next, `${attacker.name} dichiara un attacco: il difensore riceve la priorità sulle Spell.`);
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

  payAura(player, card);
  removeFromHand(player, index);
  next.battle.stack.push({ card, controllerId: playerId, targets });
  next.battle.priorityPlayerId = getOtherPlayerId(next, playerId);
  next.battle.lastPassedBy = null;
  addLog(next, `${player.name} aggiunge ${card.name || "una Spell"} alla catena.`);
  return next;
}

function applyDirectDamageMutable(state, targetPlayerId, amount, sourcePlayerId) {
  const target = getPlayer(state, targetPlayerId);
  const damage = Number(amount);
  if (!Number.isInteger(damage) || damage < 1) {
    fail("INVALID_DIRECT_DAMAGE", "Il danno diretto deve essere un numero intero positivo.");
  }
  const before = target.shields;
  target.shields = Math.max(0, target.shields - damage);
  addLog(state, `${target.name} subisce ${before - target.shields} danno diretto: restano ${target.shields} scudi.`, "combat");
  if (target.shields === 0) {
    state.status = "finished";
    state.winnerId = sourcePlayerId && sourcePlayerId !== targetPlayerId ? sourcePlayerId : null;
    state.phase = "finished";
    addLog(state, `${target.name} perde tutti gli scudi. Partita terminata.`, "result");
  }
}

export function applyDirectDamage(state, targetPlayerId, amount = 1, source = {}) {
  const next = cloneState(state);
  ensureActiveGame(next);
  applyDirectDamageMutable(next, targetPlayerId, amount, source.playerId ?? null);
  return next;
}

function resolveDeclaredAttackMutable(state, attack) {
  const attacker = getPlayer(state, attack.attackerId);
  const attackingCard = attacker.troops[attack.attackerSlot];
  if (!attackingCard) {
    addLog(state, "L'attacco non si risolve: la Truppa attaccante non è più sul campo.", "warning");
    return;
  }

  if (attack.target.type === "player") {
    applyDirectDamageMutable(state, attack.target.playerId, 1, attack.attackerId);
    return;
  }

  const defender = getPlayer(state, attack.target.playerId);
  const defendingCard = defender.troops[attack.target.slotIndex];
  if (!defendingCard) {
    addLog(state, "Il bersaglio non è più nello slot indicato: l'attacco non produce danno diretto.", "warning");
    return;
  }

  const attackerOmega = omegaValue(attackingCard);
  const defenderOmega = omegaValue(defendingCard);
  if (attackerOmega > defenderOmega) {
    moveTroopToGraveyard(defender, attack.target.slotIndex);
    addLog(state, `${attackingCard.name || "La Truppa attaccante"} prevale in Omega: la Truppa difensiva viene distrutta.`, "combat");
  } else if (attackerOmega < defenderOmega) {
    moveTroopToGraveyard(attacker, attack.attackerSlot);
    addLog(state, `${defendingCard.name || "La Truppa difensiva"} prevale in Omega: la Truppa attaccante viene distrutta.`, "combat");
  } else {
    state.pendingRuleResolution = {
      type: "omega_tie",
      attackerId: attack.attackerId,
      attackerSlot: attack.attackerSlot,
      defenderId: attack.target.playerId,
      defenderSlot: attack.target.slotIndex,
      omega: attackerOmega
    };
    state.phase = "pending_rule";
    addLog(state, `Scontro in parità: entrambe le Truppe hanno Omega ${attackerOmega}. Serve definire la regola del pareggio.`, "warning");
  }
}

function resolveBattleMutable(state) {
  const battle = state.battle;
  const stack = [...battle.stack].reverse();

  stack.forEach((item) => {
    if (state.status !== "active") return;
    executeSpellEffect(state, item.card, item.controllerId, item.targets, battle.attack);
    getPlayer(state, item.controllerId).graveyard.push(item.card);
    addLog(state, `Si risolve la Spell ${item.card.name || item.card.id}.`);
  });

  if (state.status === "active") resolveDeclaredAttackMutable(state, battle.attack);
  state.battle = null;
  if (state.status === "active" && !state.pendingRuleResolution) state.phase = "main";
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

export function resolveOmegaTie(state, outcome) {
  const next = cloneState(state);
  if (!next.pendingRuleResolution || next.pendingRuleResolution.type !== "omega_tie") {
    fail("NO_PENDING_OMEGA_TIE", "Non c'è uno scontro in parità da risolvere.");
  }
  const pending = next.pendingRuleResolution;
  const allowed = ["attacker_destroyed", "defender_destroyed", "both_destroyed", "neither_destroyed"];
  if (!allowed.includes(outcome)) fail("INVALID_TIE_OUTCOME", "Esito del pareggio non riconosciuto.");

  if (outcome === "attacker_destroyed" || outcome === "both_destroyed") {
    moveTroopToGraveyard(getPlayer(next, pending.attackerId), pending.attackerSlot);
  }
  if (outcome === "defender_destroyed" || outcome === "both_destroyed") {
    moveTroopToGraveyard(getPlayer(next, pending.defenderId), pending.defenderSlot);
  }
  next.pendingRuleResolution = null;
  next.phase = "main";
  addLog(next, `Pareggio Omega risolto con la regola: ${outcome}.`, "combat");
  return next;
}

export function endTurn(state, playerId) {
  const next = cloneState(state);
  ensureActiveGame(next);
  if (next.phase !== "main" || next.battle) {
    fail("CANNOT_END_TURN", "Il turno non può terminare mentre è aperta una finestra di combattimento.");
  }
  if (next.activePlayerId !== playerId) {
    fail("NOT_ACTIVE_PLAYER", "Può terminare il turno soltanto il giocatore attivo.");
  }

  const nextPlayerId = getOtherPlayerId(next, playerId);
  next.activePlayerId = nextPlayerId;
  next.turnNumber += 1;
  addLog(next, `Termina il turno di ${getPlayer(next, playerId).name}.`);
  beginTurnMutable(next, nextPlayerId);
  return next;
}
