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

test("raccoglie le carte visibili di entrambi i giocatori in mano, campo e Commander", () => {
  const match = {
    players: [
      {
        id: "host",
        deck: [{ id: "hidden-deck-card", storage_path: "cmp/deck.webp" }],
        hand: [{ id: "a", storage_path: "cmp/a.webp" }],
        graveyard: [{ id: "b", storage_path: "omega/b.webp" }],
        troops: [{ id: "c", storage_path: "dignitosa/c.webp" }],
        commander: { card: { id: "d", storage_path: "profetica/d.webp" } }
      },
      {
        id: "guest",
        deck: [{ id: "hidden-deck-card-2", storage_path: "cmp/deck2.webp" }],
        hand: [{ id: "e", storage_path: "cmp/e.webp" }],
        troops: [{ id: "f", storage_path: "dignitosa/f.webp" }],
        commander: { card: { id: "g", storage_path: "profetica/g.webp" } }
      }
    ]
  };

  const cards = collectTopoloniGoatMatchCards(match);
  assert.deepEqual(new Set(cards.map(card => card.storage_path)), new Set([
    "cmp/a.webp", "omega/b.webp", "dignitosa/c.webp", "profetica/d.webp",
    "cmp/e.webp", "dignitosa/f.webp", "profetica/g.webp"
  ]));
});

test("include eventi ed effetti in sospeso, ma ignora carte coperte e mazzi", () => {
  const sharedCard = { id: "same", storage_path: "omega/shared.webp" };
  const cards = collectTopoloniGoatMatchCards({
    players: [{ deck: [sharedCard], hand: [sharedCard, { hidden: true, storage_path: "secret/hidden.webp" }] }],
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
