import test from "node:test";
import assert from "node:assert/strict";
import {
  PACK_ENERGY_TRAIL_MAX_POINTS,
  appendPackEnergyTrailPoints,
  createPackEnergyParticles
} from "../src/lib/packEnergyTrail.js";

test("slow linear drags retain the complete sequence of pointer points", () => {
  const points = appendPackEnergyTrailPoints([], [
    { x: 80, y: 92 },
    { x: 110, y: 94 },
    { x: 140, y: 98 },
    { x: 170, y: 101 }
  ]);
  assert.deepEqual(points, [
    { x: 80, y: 92 },
    { x: 110, y: 94 },
    { x: 140, y: 98 },
    { x: 170, y: 101 }
  ]);
});

test("fast drags keep their endpoints and a bounded number of samples", () => {
  const samples = Array.from({ length: 1800 }, (_, index) => ({
    x: 80 + index * 0.4,
    y: 100 + Math.sin(index / 20) * 22
  }));
  const points = appendPackEnergyTrailPoints([], samples);
  assert.ok(points.length <= PACK_ENERGY_TRAIL_MAX_POINTS);
  assert.deepEqual(points[0], { x: 80, y: 100 });
  assert.equal(points.at(-1).x, Math.min(846, samples.at(-1).x));
  assert.ok(points.some((point) => point.y > 118));
  assert.ok(points.some((point) => point.y < 82));
});

test("curves and changes of direction remain in their original pointer order", () => {
  const points = appendPackEnergyTrailPoints([], [
    { x: 120, y: 90 },
    { x: 180, y: 122 },
    { x: 240, y: 82 },
    { x: 210, y: 146 },
    { x: 160, y: 112 },
    { x: 230, y: 170 }
  ]);
  assert.deepEqual(points, [
    { x: 120, y: 90 },
    { x: 180, y: 122 },
    { x: 240, y: 82 },
    { x: 210, y: 146 },
    { x: 160, y: 112 },
    { x: 230, y: 170 }
  ]);
});

test("an interrupted drag retains the already crossed trail until explicitly cleared", () => {
  const first = appendPackEnergyTrailPoints([], [
    { x: 100, y: 94 },
    { x: 160, y: 104 },
    { x: 220, y: 96 }
  ]);
  const reversed = appendPackEnergyTrailPoints(first, [
    { x: 190, y: 120 },
    { x: 150, y: 132 }
  ]);
  assert.equal(reversed.length, 5);
  assert.deepEqual(reversed.slice(0, 3), first);
  assert.deepEqual(reversed.slice(-2), [
    { x: 190, y: 120 },
    { x: 150, y: 132 }
  ]);
});

test("energy particles are deterministic, sparse, and spread beside the cut", () => {
  const segment = [{ x: 100, y: 100 }, { x: 340, y: 145 }];
  const first = createPackEnergyParticles(segment[0], segment[1], 42);
  const second = createPackEnergyParticles(segment[0], segment[1], 42);
  assert.deepEqual(first, second);
  assert.ok(first.length > 0 && first.length <= 12);
  assert.ok(first.some((particle) => particle.radius > 4));
  assert.ok(first.every((particle) =>
    Number.isFinite(particle.vx) &&
    Number.isFinite(particle.vy) &&
    particle.lifeMs >= 480 &&
    particle.lifeMs <= 1000
  ));
});

test("very short pointer jitter does not create unnecessary particles", () => {
  assert.deepEqual(
    createPackEnergyParticles({ x: 200, y: 100 }, { x: 201, y: 101 }, 7),
    []
  );
});
