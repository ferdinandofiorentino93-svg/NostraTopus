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

test("raccoglie le carte di entrambi i giocatori in mazzo, mano, campo e Commander", () => {
  const match = {
    players: [
      {
        id: "host",
        deck: [{ id: "a", storage_path: "cmp/a.webp" }, { id: "b", storage_path: "cmp/b.webp" }],
        hand: [{ id: "c", storage_path: "omega/c.webp" }],
        troops: [{ id: "d", storage_path: "dignitosa/d.webp" }],
        commander: { card: { id: "e", storage_path: "profetica/e.webp" } }
      },
      {
        id: "guest",
        deck: [{ id: "f", storage_path: "cmp/f.webp" }],
        hand: [{ id: "g", storage_path: "omega/g.webp" }],
        troops: [{ id: "h", storage_path: "dignitosa/h.webp" }],
        commander: { card: { id: "i", storage_path: "profetica/i.webp" } }
      }
    ]
  };

  const cards = collectTopoloniGoatMatchCards(match);
  assert.deepEqual(new Set(cards.map(card => card.storage_path)), new Set([
    "cmp/a.webp", "cmp/b.webp", "omega/c.webp", "dignitosa/d.webp",
    "profetica/e.webp", "cmp/f.webp", "omega/g.webp", "dignitosa/h.webp",
    "profetica/i.webp"
  ]));
});

test("include eventi ed effetti in sospeso e deduplica la stessa immagine", () => {
  const sharedCard = { id: "same", storage_path: "omega/shared.webp" };
  const cards = collectTopoloniGoatMatchCards({
    players: [{ deck: [sharedCard], hand: [sharedCard] }],
    eventZone: { card: { id: "event", storage_path: "event/event.webp" } },
    battle: { defendingCard: { id: "defender", storage_path: "cmp/defender.webp" } },
    pendingRuleResolution: { selectedCard: { id: "choice", storage_path: "spell/choice.webp" } },
    pendingTroopDestroyedSpellEffects: [{ sourceCard: { id: "spell", storage_path: "spell/source.webp" } }]
  });

  assert.equal(cards.filter(card => card.storage_path === "omega/shared.webp").length, 1);
  assert.deepEqual(new Set(cards.map(card => card.storage_path)), new Set([
    "omega/shared.webp", "event/event.webp", "cmp/defender.webp",
    "spell/choice.webp", "spell/source.webp"
  ]));
});

test("ignora valori senza immagini e ritorna un array vuoto per uno stato nullo", () => {
  assert.deepEqual(collectTopoloniGoatMatchCards(null), []);
  assert.deepEqual(collectTopoloniGoatMatchCards({ players: [{ hand: [{ id: "x", name: "Carta" }] }] }), []);
});
