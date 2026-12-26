import assert from "node:assert/strict";
import test from "node:test";

import {
  collectTopoloniGoatMatchCards,
  getTopoloniGoatCardStoragePath
} from "../src/lib/topoloniGoatImages.js";

test("ricava i percorsi immagine dai diversi formati del catalogo Goat", () => {
  assert.equal(getTopoloniGoatCardStoragePath({ storage_path: "omega/card.webp" }), "omega/card.webp");
  assert.equal(getTopoloniGoatCardStoragePath({ storagePath: "cmp/card.webp" }), "cmp/card.webp");
  assert.equal(getTopoloniGoatCardStoragePath({ thumbnail_path: "dignitosa/card.webp" }), "dignitosa/card.webp");
  assert.equal(getTopoloniGoatCardStoragePath({ image_url: "game/card.webp" }), "game/card.webp");
  assert.equal(getTopoloniGoatCardStoragePath({ image_url: "https://cdn.example/card.webp" }), "");
  assert.equal(getTopoloniGoatCardStoragePath({ imageUrl: "data:image/webp;base64,abc" }), "");
  assert.equal(getTopoloniGoatCardStoragePath(null), "");
});

test("raccoglie carte scoperte di entrambi i giocatori ma solo la mano del visualizzatore", () => {
  const match = {
    players: [
      {
        id: "mp-host",
        deck: [{ id: "hidden-deck-card", storage_path: "cmp/deck.webp" }],
        hand: [{ id: "a", storage_path: "cmp/a.webp" }],
        graveyard: [{ id: "b", storage_path: "omega/b.webp" }],
        troops: [{ id: "c", storage_path: "dignitosa/c.webp" }],
        commander: { card: { id: "d", storage_path: "profetica/d.webp" } }
      },
      {
        id: "mp-guest",
        deck: [{ id: "hidden-deck-card-2", storage_path: "cmp/deck2.webp" }],
        hand: [{ id: "hidden-opponent-card", storage_path: "cmp/opponent-hand.webp" }],
        troops: [{ id: "e", storage_path: "cmp/e.webp" }],
        commander: { card: { id: "f", storage_path: "profetica/f.webp" } }
      }
    ]
  };

  const cards = collectTopoloniGoatMatchCards(match, "mp-host");
  assert.deepEqual(new Set(cards.map(card => card.storage_path)), new Set([
    "cmp/a.webp", "omega/b.webp", "dignitosa/c.webp", "profetica/d.webp",
    "cmp/e.webp", "profetica/f.webp"
  ]));
});

test("include eventi, Spell in catena ed effetti in sospeso e deduplica le immagini", () => {
  const sharedCard = { id: "same", storage_path: "omega/shared.webp" };
  const cards = collectTopoloniGoatMatchCards({
    players: [{ id: "mp-guest", deck: [sharedCard], hand: [sharedCard] }],
    eventZone: { card: { id: "event", storage_path: "event/event.webp" } },
    battle: { stack: [{ card: { id: "spell", storage_path: "spell/source.webp" } }] },
    pendingRuleResolution: { selectedCard: { id: "choice", storage_path: "spell/choice.webp" } },
    pendingTroopDestroyedSpellEffects: [{ sourceCard: { id: "destroyed", storage_path: "cmp/destroyed.webp" } }]
  }, "mp-guest");

  assert.equal(cards.filter(card => card.storage_path === "omega/shared.webp").length, 1);
  assert.deepEqual(new Set(cards.map(card => card.storage_path)), new Set([
    "omega/shared.webp", "event/event.webp", "spell/source.webp",
    "spell/choice.webp", "cmp/destroyed.webp"
  ]));
});

test("ignora valori senza immagini, carte coperte e stati nulli", () => {
  assert.deepEqual(collectTopoloniGoatMatchCards(null), []);
  assert.deepEqual(collectTopoloniGoatMatchCards({ players: [{ id: "mp-guest", hand: [{ id: "x", name: "Carta" }] }] }, "mp-guest"), []);
  assert.deepEqual(collectTopoloniGoatMatchCards({ players: [{ id: "mp-guest", hand: [{ hidden: true, storage_path: "secret/hidden.webp" }] }] }, "mp-guest"), []);
});
