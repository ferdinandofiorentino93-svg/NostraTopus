import test from "node:test";
import assert from "node:assert/strict";
import {
  PACK_TEAR_COMPLETE_AT,
  PACK_TEAR_HIT_BAND,
  PACK_TEAR_RESISTANCE_PX,
  PACK_OUTER_SILHOUETTE_PATH,
  buildPackTearMasks,
  calculateTearProgress,
  getHorizontalTearDirection,
  isHorizontalTearIntent
} from "../src/lib/packTearGeometry.js";

test("touch intent accepts horizontal drags with ordinary vertical drift", () => {
  assert.equal(isHorizontalTearIntent(18, 12), true);
  assert.equal(isHorizontalTearIntent(28, -18), true);
  assert.equal(isHorizontalTearIntent(4, 0), false);
  assert.equal(isHorizontalTearIntent(8, 24), false);
  assert.equal(PACK_TEAR_HIT_BAND, 0.5);
});

test("players can begin the tear from anywhere and swipe either direction", () => {
  assert.equal(getHorizontalTearDirection(36, 8), 1);
  assert.equal(getHorizontalTearDirection(-36, -8), -1);
  assert.equal(getHorizontalTearDirection(4, 0), 0);
  assert.equal(getHorizontalTearDirection(18, 28), 0);
});

test("foil resistance prevents a tap or tiny movement from opening the pack", () => {
  assert.equal(calculateTearProgress(0, 260), 0);
  assert.equal(calculateTearProgress(5, 260), 0);
  assert.equal(calculateTearProgress(PACK_TEAR_RESISTANCE_PX, 260), 0);
  assert.ok(calculateTearProgress(40, 260) > 0);
  assert.equal(calculateTearProgress(999, 260), 1);
  assert.equal(PACK_TEAR_RESISTANCE_PX, 8);
  assert.equal(PACK_TEAR_COMPLETE_AT, 0.7);
});

test("tear masks create a separated irregular flap and a matching opening", () => {
  const masks = buildPackTearMasks({
    startX: 120,
    endX: 680,
    startY: 94,
    endY: 108,
    amplitude: 10
  });
  assert.ok(masks.body.startsWith(PACK_OUTER_SILHOUETTE_PATH));
  assert.match(masks.flap, /^M120 38/);
  assert.equal(masks.interior, masks.flap);
  assert.match(masks.edge, /^M120/);
  assert.match(masks.edge, /L680 108$/);
  assert.notEqual(masks.body, masks.flap);
});

test("jagged edge samples stay stable as the tear segment extends", () => {
  const partial = buildPackTearMasks({
    startX: 100, endX: 420, startY: 90, endY: 90, amplitude: 8
  });
  const extended = buildPackTearMasks({
    startX: 100, endX: 680, startY: 90, endY: 90, amplitude: 8
  });
  const partialPoints = partial.edge.split(" ").slice(0, 7).join(" ");
  const extendedPoints = extended.edge.split(" ").slice(0, 7).join(" ");
  assert.equal(extendedPoints, partialPoints);
});

test("tear masks follow every point traced by the finger", () => {
  const masks = buildPackTearMasks({
    startX: 80,
    endX: 820,
    startY: 80,
    endY: 140,
    points: [
      { x: 80, y: 80 },
      { x: 240, y: 124 },
      { x: 430, y: 92 },
      { x: 660, y: 150 },
      { x: 820, y: 140 }
    ],
    amplitude: 0
  });
  assert.match(masks.edge, /^M80 80/);
  assert.ok(masks.edge.includes("L240 124"));
  assert.ok(masks.edge.includes("L430 92"));
  assert.ok(masks.edge.includes("L660 150"));
  assert.match(masks.edge, /L820 140$/);
  assert.match(masks.flap, /^M80 47\\.4 L90 38/);
});

test("a reversed pointer trace is normalized without losing its curve", () => {
  const masks = buildPackTearMasks({
    points: [
      { x: 820, y: 160 },
      { x: 610, y: 135 },
      { x: 360, y: 95 },
      { x: 80, y: 120 }
    ],
    amplitude: 0
  });
  assert.match(masks.edge, /^M80 120/);
  assert.ok(masks.edge.includes("L360 95"));
  assert.ok(masks.edge.includes("L610 135"));
  assert.match(masks.edge, /L820 160$/);
});

test("tear masks support a drag that travels right-to-left", () => {
  const masks = buildPackTearMasks({ startX: 780, endX: 250, startY: 116, endY: 101 });
  assert.match(masks.flap, /^M250 38/);
  assert.match(masks.edge, /^M250/);
  assert.match(masks.edge, /L780 116$/);
});


test("completed masks preserve the original angled top corners and package sides", () => {
  const masks = buildPackTearMasks({
    startX: 54,
    endX: 846,
    startY: 94,
    endY: 102,
    amplitude: 0
  });
  assert.ok(masks.body.startsWith(PACK_OUTER_SILHOUETTE_PATH));
  assert.match(masks.flap, /^M54 72 L90 38 L810 38 L846 72/);
  assert.doesNotMatch(masks.flap, /H900|V1400/);
  assert.doesNotMatch(masks.body, /^M0 0/);
});

test("zero-distance geometry is a safe closed state", () => {
  const masks = buildPackTearMasks({ startX: 340, endX: 340 });
  assert.equal(masks.body, PACK_OUTER_SILHOUETTE_PATH);
  assert.equal(masks.flap, "M0 0");
  assert.equal(masks.interior, "M0 0");
});
