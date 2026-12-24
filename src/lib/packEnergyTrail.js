export const PACK_ENERGY_TRAIL_MAX_POINTS = 600;
export const PACK_ENERGY_TRAIL_MIN_DISTANCE = 1.25;
export const PACK_ENERGY_PARTICLE_LIMIT = 220;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));

function distanceBetween(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

/**
 * Adds actual pointer samples without sorting by X or trimming a previously
 * crossed area. This is intentionally separate from the tear mask's monotonic
 * profile: energy remains visible even when the finger reverses direction.
 */
export function appendPackEnergyTrailPoints(existing = [], additions = [], options = {}) {
  const maxPoints = Math.max(2, Number(options.maxPoints) || PACK_ENERGY_TRAIL_MAX_POINTS);
  const minDistance = Math.max(0, Number(options.minDistance) || PACK_ENERGY_TRAIL_MIN_DISTANCE);
  const points = Array.isArray(existing) ? existing.map((point) => ({ x: point.x, y: point.y })) : [];

  for (const rawPoint of Array.isArray(additions) ? additions : [additions]) {
    const point = {
      x: clamp(rawPoint?.x, 54, 846),
      y: clamp(rawPoint?.y, 36, 340)
    };
    const previous = points[points.length - 1];
    if (!previous) {
      points.push(point);
      continue;
    }
    if (distanceBetween(previous, point) < minDistance) {
      // Never move the initial incision point: rapid sub-pixel samples can
      // otherwise overwrite it before the trail has a second stored point.
      // Once the trail has length, keep the latest fine movement on its tail.
      if (points.length > 1) {
        previous.x = point.x;
        previous.y = point.y;
      }
      continue;
    }
    points.push(point);
  }

  if (points.length <= maxPoints) return points;

  const stride = Math.ceil((points.length - 2) / (maxPoints - 2));
  return points.filter((point, index) =>
    index === 0 || index === points.length - 1 || index % stride === 0
  );
}

/**
 * Generates a small deterministic burst along one newly crossed segment.
 * Particle coordinates/velocities use the same 900×1400 artwork space as SVG.
 */
export function createPackEnergyParticles(first, second, seed = 1) {
  if (!first || !second) return [];
  const dx = Number(second.x) - Number(first.x);
  const dy = Number(second.y) - Number(first.y);
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 2) return [];

  let state = (Number(seed) >>> 0) || 1;
  const random = () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const count = Math.max(1, Math.min(12, Math.ceil(length / 24)));
  const normalX = -dy / length;
  const normalY = dx / length;
  const tangentX = dx / length;
  const tangentY = dy / length;
  const palette = ["#fff7ff", "#f7c5ff", "#e39aff", "#bd8bff"];

  return Array.from({ length: count }, (_, index) => {
    const t = (index + 0.25 + random() * 0.5) / count;
    const spread = (random() - 0.5) * 24;
    const along = (random() - 0.5) * 12;
    return {
      x: Number(first.x) + dx * t + normalX * spread,
      y: Number(first.y) + dy * t + normalY * spread,
      vx: normalX * (random() - 0.5) * 92 + tangentX * along,
      vy: normalY * (random() - 0.5) * 92 + tangentY * along,
      radius: 2 + random() * 4.5,
      lifeMs: 480 + random() * 520,
      color: palette[Math.floor(random() * palette.length)]
    };
  });
}
