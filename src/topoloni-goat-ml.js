const STATE_FEATURE_SIZE = 64;
const DECK_FEATURE_SIZE = 48;
const HIDDEN_SIZE = 24;
const SCHEMA_VERSION = 1;

let activeModel = null;

const normalise = value => String(value ?? "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .toLowerCase();

function cardType(card) {
  const type = normalise(card?.game_type ?? card?.gameType ?? card?.topoloni_goat_type ?? card?.type);
  if (type === "troop" || type === "truppa") return "troop";
  if (type === "spell") return "spell";
  if (type === "event" || type === "evento") return "event";
  if (type === "commander") return "commander";
  return "";
}

function cardText(card) {
  return normalise([
    card?.name,
    card?.effect_id,
    card?.goat_effect_description,
    card?.description,
    card?.effect_description,
    card?.commander_passive_effect_id,
    card?.commander_enter_effect_id,
    card?.commander_activated_effect_id,
    card?.commander_field_activated_effect_id
  ].filter(Boolean).join(" "));
}

function cardId(card) {
  return String(card?.id ?? card?.card_id ?? card?.cardId ?? "");
}

function instanceId(card) {
  return String(card?.instanceId ?? "");
}

function rarityIndex(card) {
  const rarity = normalise(card?.rarity_key ?? card?.rarity);
  if (rarity.includes("non-dignitosa")) return 0;
  if (rarity.includes("dignitosa")) return 1;
  if (rarity === "cmp") return 2;
  if (rarity === "profetica") return 3;
  return -1;
}

function fieldCards(player) {
  if (!player) return [];
  const cards = (player.troops || []).filter(Boolean);
  if (player.commander?.zone === "field" && player.commander.card) {
    cards.push(player.commander.card);
  }
  return cards;
}

function hashBucket(value, buckets = 8) {
  const text = normalise(value);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % buckets;
}

function safeNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function ratio(value, max) {
  return Math.max(0, Math.min(1, safeNumber(value) / max));
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

function countType(cards, type) {
  return (cards || []).filter(card => cardType(card) === type).length;
}

function countTag(cards, pattern) {
  return (cards || []).filter(card => pattern.test(cardText(card))).length;
}

function effectScore(card) {
  const text = cardText(card);
  let score = 0;
  if (/distrugg|elimin|annull|nega|rimuov|riduce.*omega/.test(text)) score += 1;
  if (/pesca|draw|recuper|cimitero|graveyard|cerca nel mazzo/.test(text)) score += 1;
  if (/omega|potenzi|bonus|aumenta|incrementa/.test(text)) score += 1;
  if (/scud|attacc|attacco aggiuntivo|aura/.test(text)) score += 0.5;
  return Math.min(1, score / 3.5);
}

export function encodeGoatStateFeatures(state, playerId, opponentId) {
  const own = state?.players?.find(player => player.id === playerId);
  const opponent = state?.players?.find(player => player.id === opponentId);
  if (!own || !opponent) return new Array(STATE_FEATURE_SIZE).fill(0);

  const ownField = fieldCards(own);
  const opponentField = fieldCards(opponent);
  const ownHand = own.hand || [];
  const opponentHand = opponent.hand || [];
  const ownHandCosts = ownHand.map(card => safeNumber(card.aura_cost ?? card.auraCost));
  const opponentHandCosts = opponentHand.map(card => safeNumber(card.aura_cost ?? card.auraCost));
  const ownFieldOmegas = ownField.map(card => safeNumber(card.omega ?? card.constitution));
  const opponentFieldOmegas = opponentField.map(card => safeNumber(card.omega ?? card.constitution));
  const ownFieldCosts = ownField.map(card => safeNumber(card.aura_cost ?? card.auraCost));
  const opponentFieldCosts = opponentField.map(card => safeNumber(card.aura_cost ?? card.auraCost));
  const ownFamilies = new Set(ownField.map(card => normalise(card.character_family)).filter(Boolean));
  const opponentFamilies = new Set(opponentField.map(card => normalise(card.character_family)).filter(Boolean));
  const ownGraveCharacters = countType(own.graveyard, "troop");
  const opponentGraveCharacters = countType(opponent.graveyard, "troop");
  const ownUsedAttacks = ownField.reduce((sum, card) => sum + safeNumber(card.attacksThisTurn), 0);
  const opponentUsedAttacks = opponentField.reduce((sum, card) => sum + safeNumber(card.attacksThisTurn), 0);
  const phase = String(state?.phase || "");
  const pending = state?.pendingRuleResolution;
  const ownCommander = own.commander?.card;
  const opponentCommander = opponent.commander?.card;
  const ownTotalCards = ownHand.length + (own.deck || []).length + ownField.length + (own.graveyard || []).length;
  const opponentTotalCards = opponentHand.length + (opponent.deck || []).length + opponentField.length + (opponent.graveyard || []).length;

  const features = new Array(STATE_FEATURE_SIZE).fill(0);
  features[0] = ratio(own.shields, 3);
  features[1] = ratio(opponent.shields, 3);
  features[2] = (safeNumber(own.shields) - safeNumber(opponent.shields)) / 3;
  features[3] = ratio(own.aura, 10);
  features[4] = ratio(opponent.aura, 10);
  features[5] = ratio(own.auraTapped, 10);
  features[6] = ratio(opponent.auraTapped, 10);
  features[7] = ratio(ownHand.length, 10);
  features[8] = ratio(opponentHand.length, 10);
  features[9] = ratio((own.deck || []).length, 20);
  features[10] = ratio((opponent.deck || []).length, 20);
  features[11] = ratio((own.graveyard || []).length, 20);
  features[12] = ratio((opponent.graveyard || []).length, 20);
  features[13] = ratio(ownField.length, 4);
  features[14] = ratio(opponentField.length, 4);
  features[15] = ratio(ownFieldOmegas.reduce((sum, value) => sum + value, 0), 30);
  features[16] = ratio(opponentFieldOmegas.reduce((sum, value) => sum + value, 0), 30);
  features[17] = ratio(Math.max(0, ...ownFieldOmegas), 10);
  features[18] = ratio(Math.max(0, ...opponentFieldOmegas), 10);
  features[19] = ratio(average(ownFieldCosts), 10);
  features[20] = ratio(average(opponentFieldCosts), 10);
  features[21] = ratio(countType(ownHand, "troop"), 10);
  features[22] = ratio(countType(opponentHand, "troop"), 10);
  features[23] = ratio(countType(ownHand, "spell"), 6);
  features[24] = ratio(countType(opponentHand, "spell"), 6);
  features[25] = ratio(countType(ownHand, "event"), 5);
  features[26] = ratio(countType(opponentHand, "event"), 5);
  features[27] = ratio(state?.turnNumber, 60);
  features[28] = state?.activePlayerId === playerId ? 1 : 0;
  features[29] = phase === "main" ? 1 : 0;
  features[30] = phase === "battle" ? 1 : 0;
  features[31] = phase === "battle_response" ? 1 : 0;
  features[32] = own.commander?.zone === "field" ? 1 : 0;
  features[33] = opponent.commander?.zone === "field" ? 1 : 0;
  features[34] = ratio(ownCommander?.omega ?? ownCommander?.constitution, 10);
  features[35] = ratio(opponentCommander?.omega ?? opponentCommander?.constitution, 10);
  features[36] = state?.eventZone?.controllerId === playerId ? 1 : 0;
  features[37] = state?.eventZone?.controllerId === opponentId ? 1 : 0;
  features[38] = pending?.playerId === playerId ? 1 : 0;
  features[39] = pending?.playerId === opponentId ? 1 : 0;
  features[40] = pending?.type ? (hashBucket(pending.type, 17) / 8) - 1 : 0;
  features[41] = ratio(ownFamilies.size, 3);
  features[42] = ratio(opponentFamilies.size, 3);
  features[43] = ratio(ownField.filter(card => rarityIndex(card) <= 1).length, 3);
  features[44] = ratio(ownField.filter(card => rarityIndex(card) >= 2).length, 3);
  features[45] = ratio(opponentField.filter(card => rarityIndex(card) <= 1).length, 3);
  features[46] = ratio(opponentField.filter(card => rarityIndex(card) >= 2).length, 3);
  features[47] = ratio(average(ownHandCosts), 10);
  features[48] = ratio(average(opponentHandCosts), 10);
  features[49] = ratio(ownUsedAttacks, 3);
  features[50] = ratio(opponentUsedAttacks, 3);
  features[51] = average(ownField.map(effectScore));
  features[52] = average(opponentField.map(effectScore));
  features[53] = ratio(ownGraveCharacters, 20);
  features[54] = ratio(opponentGraveCharacters, 20);
  features[55] = ratio(Math.max(0, 3 - (own.troops || []).filter(Boolean).length), 3);
  features[56] = ratio(Math.max(0, 3 - (opponent.troops || []).filter(Boolean).length), 3);
  features[57] = Number(state?.mainPhaseNumber) === 2 ? 1 : 0;
  features[58] = safeNumber(state?.turnNumber) % 2;
  features[59] = ratio(ownTotalCards, 42);
  features[60] = ratio(opponentTotalCards, 42);
  features[61] = ratio(own.aura, Math.max(1, own.aura + own.auraTapped));
  features[62] = ratio(opponent.aura, Math.max(1, opponent.aura + opponent.auraTapped));
  features[63] = state?.status === "finished" ? 1 : 0;
  return features;
}

export function encodeGoatDeckFeatures(deck, catalogue = []) {
  const byId = new Map((catalogue || []).map(card => [cardId(card), card]));
  const cards = (deck?.cards || []).map(entry => {
    if (entry && typeof entry === "object" && (entry.game_type || entry.gameType || entry.topoloni_goat_type)) return entry;
    return byId.get(String(entry?.card_id ?? entry?.cardId ?? entry?.id ?? entry));
  }).filter(Boolean);
  const commander = byId.get(String(deck?.commander_card_id ?? deck?.commanderCardId ?? ""));
  const troops = cards.filter(card => cardType(card) === "troop");
  const spells = cards.filter(card => cardType(card) === "spell");
  const events = cards.filter(card => cardType(card) === "event");
  const families = new Map();
  troops.forEach(card => {
    const family = normalise(card.character_family);
    if (family) families.set(family, (families.get(family) || 0) + 1);
  });
  const allText = cards.map(cardText);
  const features = new Array(DECK_FEATURE_SIZE).fill(0);
  features[0] = ratio(troops.length, 12);
  features[1] = ratio(spells.length, 5);
  features[2] = ratio(events.length, 3);
  features[3] = ratio(new Set(cards.map(cardId)).size, 20);
  for (let rarity = 0; rarity < 4; rarity += 1) {
    features[4 + rarity] = ratio(troops.filter(card => rarityIndex(card) === rarity).length, 12);
  }
  features[8] = ratio(families.size, 8);
  features[9] = ratio(Math.max(0, ...families.values()), 12);
  features[10] = ratio(average(troops.map(card => safeNumber(card.omega ?? card.constitution))), 10);
  features[11] = ratio(average(troops.map(card => safeNumber(card.aura_cost ?? card.auraCost))), 10);
  features[12] = ratio(average(spells.map(card => safeNumber(card.aura_cost ?? card.auraCost))), 10);
  features[13] = ratio(average(events.map(card => safeNumber(card.aura_cost ?? card.auraCost))), 10);
  features[14] = ratio(troops.filter(card => card.effect_id).length, 12);
  features[15] = ratio(countTag(spells, /cimitero|graveyard|recuper/), 5);
  features[16] = ratio(countTag(spells, /pesca|draw/), 5);
  features[17] = ratio(countTag(spells, /distrugg|annull|nega|control/), 5);
  features[18] = ratio(countTag(spells, /omega|potenzi|bonus|aumenta/), 5);
  features[19] = ratio(countTag(events, /cimitero|graveyard|recuper/), 3);
  features[20] = ratio(countTag(events, /pesca|draw/), 3);
  features[21] = ratio(countTag(events, /omega|potenzi|bonus|aumenta/), 3);
  features[22] = ratio(countTag(events, /distrugg|annull|nega/), 3);
  features[23] = average(cards.map(effectScore));
  features[24] = ratio(spells.filter(card => safeNumber(card.aura_cost) <= 1).length, 5);
  features[25] = ratio(troops.filter(card => safeNumber(card.aura_cost) >= 5).length, 12);
  features[26] = ratio(troops.filter(card => safeNumber(card.aura_cost) <= 2).length, 12);
  features[27] = ratio(average(troops.map(card => safeNumber(card.omega ?? card.constitution))), 12);
  features[28] = ratio(commander?.omega ?? commander?.constitution, 10);
  features[29] = ratio(commander?.aura_cost, 10);
  const commanderFamily = normalise(commander?.character_family);
  features[30] = commanderFamily && troops.length
    ? ratio(troops.filter(card => cardText(card).includes(commanderFamily)).length, troops.length)
    : 0;
  features[31] = commanderFamily && spells.length
    ? ratio(spells.filter(card => cardText(card).includes(commanderFamily)).length, spells.length)
    : 0;
  for (const [family, count] of families.entries()) {
    features[32 + hashBucket(family, 8)] += ratio(count, 12);
  }
  const commanderEffect = [
    commander?.commander_passive_effect_id,
    commander?.commander_enter_effect_id,
    commander?.commander_activated_effect_id,
    commander?.commander_field_activated_effect_id
  ].filter(Boolean).join("_");
  for (let index = 0; index < 8; index += 1) {
    features[40 + index] = commanderEffect ? (hashBucket(commanderEffect, 8) === index ? 1 : 0) : 0;
  }
  return features;
}

function validNetwork(network, inputSize) {
  return Boolean(network
    && Number(network.inputSize) === inputSize
    && Number(network.hiddenSize) > 0
    && Array.isArray(network.w1) && network.w1.length === inputSize * network.hiddenSize
    && Array.isArray(network.b1) && network.b1.length === network.hiddenSize
    && Array.isArray(network.w2) && network.w2.length === network.hiddenSize
    && Number.isFinite(Number(network.b2)));
}

export function validateGoatMlModel(model) {
  return Boolean(model
    && model.schemaVersion === SCHEMA_VERSION
    && model.trained === true
    && validNetwork(model.stateValue, STATE_FEATURE_SIZE)
    && validNetwork(model.deckValue, DECK_FEATURE_SIZE));
}

export function setActiveGoatMlModel(model) {
  activeModel = validateGoatMlModel(model) ? model : null;
  return Boolean(activeModel);
}

export function getActiveGoatMlModel() {
  return activeModel;
}

export async function loadGoatMlModel(url, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") {
    activeModel = null;
    return null;
  }
  try {
    const response = await fetchImpl(url || "/models/topoloni-goat/model.json", { cache: "no-store" });
    if (!response?.ok) {
      activeModel = null;
      return null;
    }
    const model = await response.json();
    activeModel = validateGoatMlModel(model) ? model : null;
    return activeModel;
  } catch {
    activeModel = null;
    return null;
  }
}

function predictNetwork(network, features, activation) {
  if (!Array.isArray(features) || !validNetwork(network, features.length)) return null;
  const hidden = new Array(network.hiddenSize);
  for (let unit = 0; unit < network.hiddenSize; unit += 1) {
    let value = safeNumber(network.b1[unit]);
    for (let input = 0; input < network.inputSize; input += 1) {
      value += safeNumber(features[input]) * safeNumber(network.w1[input * network.hiddenSize + unit]);
    }
    hidden[unit] = Math.tanh(value);
  }
  let output = safeNumber(network.b2);
  for (let unit = 0; unit < network.hiddenSize; unit += 1) {
    output += hidden[unit] * safeNumber(network.w2[unit]);
  }
  const prediction = activation === "tanh"
    ? Math.tanh(output)
    : 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, output))));
  return Number.isFinite(prediction) ? prediction : null;
}

export function predictGoatStateValue(state, playerId, opponentId, model = activeModel) {
  if (!validateGoatMlModel(model)) return null;
  return predictNetwork(model.stateValue, encodeGoatStateFeatures(state, playerId, opponentId), "tanh");
}

export function predictGoatDeckWinRate(deck, catalogue, model = activeModel) {
  if (!validateGoatMlModel(model)) return null;
  return predictNetwork(model.deckValue, encodeGoatDeckFeatures(deck, catalogue), "sigmoid");
}

function createRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function shuffle(items, random) {
  const output = [...items];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [output[index], output[swap]] = [output[swap], output[index]];
  }
  return output;
}

function calculateRmse(network, samples, activation) {
  if (!samples.length) return null;
  let error = 0;
  for (const sample of samples) {
    const prediction = predictNetwork(network, sample.features, activation);
    error += (prediction - sample.target) ** 2;
  }
  return Math.sqrt(error / samples.length);
}

function trainNetwork(samples, inputSize, options) {
  const random = createRandom(options.seed);
  const hiddenSize = options.hiddenSize || HIDDEN_SIZE;
  const limit = Math.sqrt(6 / (inputSize + hiddenSize));
  const network = {
    inputSize,
    hiddenSize,
    w1: Array.from({ length: inputSize * hiddenSize }, () => (random() * 2 - 1) * limit),
    b1: Array(hiddenSize).fill(0),
    w2: Array.from({ length: hiddenSize }, () => (random() * 2 - 1) * Math.sqrt(6 / (hiddenSize + 1))),
    b2: 0
  };
  const shuffled = shuffle(samples, random);
  const validationSize = Math.max(1, Math.floor(shuffled.length * 0.15));
  const validation = shuffled.slice(0, validationSize);
  const training = shuffled.slice(validationSize);
  const activation = options.activation;
  const learningRate = options.learningRate;
  const epochs = options.epochs;
  const history = [];

  for (let epoch = 0; epoch < epochs; epoch += 1) {
    const order = shuffle(training, random);
    for (const sample of order) {
      const hidden = new Array(hiddenSize);
      for (let unit = 0; unit < hiddenSize; unit += 1) {
        let value = network.b1[unit];
        for (let input = 0; input < inputSize; input += 1) {
          value += sample.features[input] * network.w1[input * hiddenSize + unit];
        }
        hidden[unit] = Math.tanh(value);
      }
      let raw = network.b2;
      for (let unit = 0; unit < hiddenSize; unit += 1) raw += hidden[unit] * network.w2[unit];
      const prediction = activation === "tanh" ? Math.tanh(raw) : 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, raw))));
      const error = prediction - sample.target;
      const derivative = activation === "tanh" ? 1 - prediction * prediction : prediction * (1 - prediction);
      const outputGradient = Math.max(-2, Math.min(2, 2 * error * derivative));
      const oldOutputWeights = [...network.w2];

      for (let unit = 0; unit < hiddenSize; unit += 1) {
        network.w2[unit] -= learningRate * outputGradient * hidden[unit];
      }
      network.b2 -= learningRate * outputGradient;

      for (let unit = 0; unit < hiddenSize; unit += 1) {
        const hiddenGradient = outputGradient * oldOutputWeights[unit] * (1 - hidden[unit] * hidden[unit]);
        network.b1[unit] -= learningRate * hiddenGradient;
        for (let input = 0; input < inputSize; input += 1) {
          const index = input * hiddenSize + unit;
          network.w1[index] -= learningRate * hiddenGradient * sample.features[input];
        }
      }
    }
    if ((epoch + 1) % Math.max(1, Math.floor(epochs / 5)) === 0 || epoch === epochs - 1) {
      history.push({
        epoch: epoch + 1,
        trainingRmse: calculateRmse(network, training, activation),
        validationRmse: calculateRmse(network, validation, activation)
      });
    }
  }

  return { network, history, trainingCount: training.length, validationCount: validation.length };
}

export function trainGoatMlModel(records, options = {}) {
  const stateSamples = [];
  const deckSamples = [];
  for (const record of records || []) {
    const features = Array.isArray(record?.features) ? record.features.map(Number) : [];
    const target = Number(record?.target);
    if (!features.every(Number.isFinite) || !Number.isFinite(target)) continue;
    if (record.task === "state_value" && features.length === STATE_FEATURE_SIZE && target >= -1 && target <= 1) {
      stateSamples.push({ features, target });
    }
    if (record.task === "deck_value" && features.length === DECK_FEATURE_SIZE && target >= 0 && target <= 1) {
      deckSamples.push({ features, target });
    }
  }
  if (stateSamples.length < 16 || deckSamples.length < 16) {
    throw new Error("Dataset ML insufficiente: servono almeno 16 esempi state_value e 16 deck_value.");
  }

  const sharedOptions = {
    hiddenSize: Math.max(8, Math.min(64, Number(options.hiddenSize) || HIDDEN_SIZE)),
    epochs: Math.max(1, Math.min(300, Number(options.epochs) || 35)),
    learningRate: Math.max(0.0001, Math.min(0.05, Number(options.learningRate) || 0.003)),
    seed: Number(options.seed) || 20261230
  };
  const stateResult = trainNetwork(stateSamples, STATE_FEATURE_SIZE, { ...sharedOptions, activation: "tanh", seed: sharedOptions.seed });
  const deckResult = trainNetwork(deckSamples, DECK_FEATURE_SIZE, { ...sharedOptions, activation: "sigmoid", seed: sharedOptions.seed + 7919 });
  return {
    schemaVersion: SCHEMA_VERSION,
    trained: true,
    algorithm: "two-head-mlp",
    featureSchema: {
      stateValue: STATE_FEATURE_SIZE,
      deckValue: DECK_FEATURE_SIZE,
      hiddenSize: sharedOptions.hiddenSize
    },
    trainedAt: new Date().toISOString(),
    trainingSummary: {
      stateSamples: stateSamples.length,
      deckSamples: deckSamples.length,
      epochs: sharedOptions.epochs,
      learningRate: sharedOptions.learningRate,
      stateHistory: stateResult.history,
      deckHistory: deckResult.history
    },
    stateValue: stateResult.network,
    deckValue: deckResult.network
  };
}

export const GOAT_ML_FEATURE_SCHEMA = Object.freeze({
  version: SCHEMA_VERSION,
  stateValueSize: STATE_FEATURE_SIZE,
  deckValueSize: DECK_FEATURE_SIZE,
  hiddenSize: HIDDEN_SIZE
});
