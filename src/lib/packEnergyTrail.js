export const PACK_ENERGY_TRAIL_MAX_POINTS = 600;
export const PACK_ENERGY_TRAIL_MIN_DISTANCE = 0.2;
export const PACK_ENERGY_TRAIL_SIMPLIFY_TOLERANCE = 0.85;
export const PACK_ENERGY_PARTICLE_LIMIT = 220;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));

function distanceBetween(first, second) {
  return Math.hypot(second.x - first.x, second.y - first.y);
}

function distanceToSegment(point, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared < 0.0001) return distanceBetween(point, start);
  const projection = clamp(
    ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared,
    0,
    1
  );
  return Math.hypot(
    point.x - (start.x + projection * dx),
    point.y - (start.y + projection * dy)
  );
}

/**
 * Ramer-Douglas-Peucker simplification keeps the shape of fast/coalesced
 * pointer traces without rendering hundreds of almost-collinear sub-pixels.
 * Start/end and high-curvature points are preserved.
 */
function simplifyTrail(points, tolerance) {
  if (points.length <= 2) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];

  while (stack.length) {
    const [firstIndex, lastIndex] = stack.pop();
    const first = points[firstIndex];
    const last = points[lastIndex];
    let bestDistance = tolerance;
    let bestIndex = -1;

    for (let index = firstIndex + 1; index < lastIndex; index += 1) {
      const distance = distanceToSegment(points[index], first, last);
      if (distance > bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }

    if (bestIndex !== -1) {
      keep[bestIndex] = 1;
      stack.push([firstIndex, bestIndex], [bestIndex, lastIndex]);
    }
  }

  return points.filter((point, index) => keep[index] === 1);
}

/**
 * Adds actual pointer samples in temporal order. The path may reverse X/Y;
 * only nearly identical consecutive samples are suppressed. When it grows
 * beyond the fixed budget, geometric simplification preserves its visible
 * curvature rather than selecting every Nth sample (which can flatten peaks).
 */
export function appendPackEnergyTrailPoints(existing = [], additions = [], options = {}) {
  const maxPoints = Math.max(2, Number(options.maxPoints) || PACK_ENERGY_TRAIL_MAX_POINTS);
  const minDistance = Math.max(0, Number(options.minDistance) || PACK_ENERGY_TRAIL_MIN_DISTANCE);
  const tolerance = Math.max(
    0,
    Number(options.tolerance) || PACK_ENERGY_TRAIL_SIMPLIFY_TOLERANCE
  );
  const points = Array.isArray(existing)
    ? existing.map((point) => ({ x: point.x, y: point.y }))
    : [];

  for (const rawPoint of Array.isArray(additions) ? additions : [additions]) {
    const point = {
      x: clamp(rawPoint?.x, 54, 846),
      y: clamp(rawPoint?.y, 36, 340)
    };
    const previous = points[points.length - 1];
    if (previous && distanceBetween(previous, point) < minDistance) continue;
    points.push(point);
  }

  if (points.length <= maxPoints) return points;

  let simplified = simplifyTrail(points, tolerance);
  if (simplified.length > maxPoints) {
    const bounded = [];
    for (let index = 0; index < maxPoints; index += 1) {
      const sourceIndex = Math.round(index * (simplified.length - 1) / (maxPoints - 1));
      bounded.push(simplified[sourceIndex]);
    }
    simplified = bounded;
  }
  return simplified;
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
