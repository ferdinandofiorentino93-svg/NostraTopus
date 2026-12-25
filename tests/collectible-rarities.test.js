import test from "node:test";
import assert from "node:assert/strict";
import { RARITIES, RARITY_REVEAL_LABELS, buildPackCards } from "../src/lib/collectibleRarities.js";

function makePack(specialIndex = 2) {
  return Array.from({ length: 5 }, (_, index) => ({
    id: "card-" + index,
    name: "Carta " + index,
    rarity_key: index === specialIndex ? "special" : "dignitosa",
    storage_path: "cards/card-" + index + ".png"
  }));
}

test("Special is a supported rarity with the correct once-per-pack rate", () => {
  const rarity = RARITIES.find((item) => item.id === "special");
  assert.ok(rarity);
  assert.equal(rarity.rate, 1.5);
  assert.match(rarity.description, /per bustina/);
  assert.match(RARITY_REVEAL_LABELS.special, /SPECIAL/);
});

test("a Special drawn in an official pack is prepared for visual reveal", () => {
  const pack = buildPackCards(makePack(3), ["card-3"]);
  assert.equal(pack.length, 5);
  assert.equal(pack[3].rarity.id, "special");
  assert.equal(pack[3].isNew, true);
  assert.equal(pack[3].imageLoading, true);
  assert.equal(pack[3].imageUrl, "");
});

test("duplicate copies in one pack are marked new only once", () => {
  const cards = makePack(-1);
  cards[1] = { ...cards[0] };
  const pack = buildPackCards(cards, ["card-0"]);
  assert.equal(pack[0].isNew, true);
  assert.equal(pack[1].isNew, false);
});

test("invalid pack size and missing illustration metadata still fail safely", () => {
  assert.throws(() => buildPackCards(makePack().slice(0, 4)), /cinque carte/);
  const cards = makePack();
  cards[0] = { ...cards[0], storage_path: "" };
  assert.throws(() => buildPackCards(cards), /non è completa/);
});
