import test from "node:test";
import assert from "node:assert/strict";
import { buildSynergyDeck, computerMustAct } from "../src/topoloni-goat-ai.js";

const rarities = ["non-dignitosa", "dignitosa", "cmp", "profetica"];

function makeCatalogue() {
  const catalogue = [];
  ["ferdi", "samu", "furiosa", "giorgia", "ivan"].forEach((family, familyIndex) => {
    rarities.forEach((rarity, rarityIndex) => {
      catalogue.push({
        id: `${family}-${rarity}`,
        name: `${family} ${rarity}`,
        game_type: "troop",
        character_family: family,
        rarity_key: rarity,
        aura_cost: 1 + rarityIndex,
        omega: 2 + familyIndex + rarityIndex,
        effect_id: familyIndex % 2 ? "draw_and_recover" : "team_omega_buff",
        goat_effect_description: familyIndex % 2 ? "Recupera carte dal cimitero e pesca" : "Aumenta Omega della famiglia"
      });
    });
  });
  for (let index = 0; index < 7; index += 1) {
    catalogue.push({
      id: `spell-${index}`, name: `Spell ${index}`, game_type: "spell",
      aura_cost: 1, effect_id: `spell_effect_${index}`,
      goat_effect_description: index % 2 ? "Distrugge una truppa nemica" : "Pesca e aumenta Omega"
    });
  }
  for (let index = 0; index < 5; index += 1) {
    catalogue.push({
      id: `event-${index}`, name: `Evento ${index}`, game_type: "event",
      aura_cost: 0, effect_id: `event_effect_${index}`,
      goat_effect_description: index % 2 ? "Recupera dal cimitero" : "Bonus Omega alle truppe"
    });
  }
  return catalogue;
}

test("il mazzo sinergico CPU rispetta la composizione obbligatoria e usa tre famiglie", () => {
  const commander = [{
    id: "commander-1", name: "Commander sinergico", game_type: "commander",
    commander_activated_effect_id: "el_pharaon_recycle_grave_gain_aura",
    goat_effect_description: "Recupera carte dal cimitero e potenzia il campo"
  }];
  const deck = buildSynergyDeck(makeCatalogue(), commander);

  assert.equal(deck.cards.length, 20);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "troop").length, 12);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "spell").length, 5);
  assert.equal(deck.cards.filter(card => makeCatalogue().find(item => item.id === card.card_id)?.game_type === "event").length, 3);
  assert.equal(deck.commander_card_id, "commander-1");
  assert.equal(new Set(deck.cards.map(card => card.card_id)).size, 20);
  assert.equal(deck.summary.families.length, 3);
});

test("l'IA agisce solo quando il turno, la priorità o una scelta pendente le spettano", () => {
  assert.equal(computerMustAct({
    status: "active", phase: "mulligan", mulligan: { playerId: "cpu" }
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "cpu"
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "battle_response", battle: { priorityPlayerId: "cpu" }
  }, "cpu"), true);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "cpu",
    pendingRuleResolution: { type: "draw_choice", playerId: "human" }
  }, "cpu"), false);
  assert.equal(computerMustAct({
    status: "active", phase: "main", activePlayerId: "human",
    pendingRuleResolution: { type: "discard_choice", playerId: "cpu" }
  }, "cpu"), true);
});
