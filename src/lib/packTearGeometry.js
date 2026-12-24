export const PACK_ART_WIDTH = 900;
export const PACK_ART_HEIGHT = 1400;
export const PACK_TEAR_RESISTANCE_PX = 8;
export const PACK_TEAR_INTENT_PX = 5;
export const PACK_TEAR_COMPLETE_AT = 0.7;
export const PACK_TEAR_HIT_BAND = 0.5;

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const fmt = (value) => Number(value.toFixed(1));

export function isHorizontalTearIntent(dx, dy, threshold = PACK_TEAR_INTENT_PX) {
  const horizontal = Number(dx) || 0;
  const vertical = Math.abs(Number(dy) || 0);
  return horizontal > 0 && horizontal >= threshold && horizontal >= vertical * 0.68;
}

export function getHorizontalTearDirection(dx, dy, threshold = PACK_TEAR_INTENT_PX) {
  const horizontal = Number(dx) || 0;
  if (!isHorizontalTearIntent(Math.abs(horizontal), dy, threshold)) return 0;
  return horizontal > 0 ? 1 : -1;
}

export function calculateTearProgress(travelPx, availablePx, resistancePx = PACK_TEAR_RESISTANCE_PX) {
  const travel = Math.max(0, Number(travelPx) || 0);
  const available = Math.max(1, Number(availablePx) || 1);
  const resistance = Math.max(0, Number(resistancePx) || 0);
  const usable = Math.max(1, available - resistance);
  return clamp((travel - resistance) / usable, 0, 1);
}

/**
 * Builds three SVG masks from the original 900×1400 pack artwork.
 * The front mask removes only the strip the user has physically torn;
 * the same irregular contour defines the foil underside and detached flap.
 */
export function buildPackTearMasks({
  startX,
  endX,
  startY = 92,
  endY = startY,
  amplitude = 8
} = {}) {
  const x1 = clamp(startX, 0, PACK_ART_WIDTH);
  const x2 = clamp(endX, 0, PACK_ART_WIDTH);
  const y1 = clamp(startY, 42, 320);
  const y2 = clamp(endY, 42, 320);
  if (Math.abs(x2 - x1) < 1) {
    return {
      body: `M0 0 H${PACK_ART_WIDTH} V${PACK_ART_HEIGHT} H0 Z`,
      flap: "M0 0",
      interior: "M0 0",
      edge: "M0 0"
    };
  }

  const leftToRight = x2 > x1;
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const startAtLeft = leftToRight ? y1 : y2;
  const endAtRight = leftToRight ? y2 : y1;
  const span = right - left;
  const strength = clamp(amplitude, 0, 18);

  // Sample at stable artwork-space X positions. The jagged edge therefore
  // does not shimmer when the pointer advances and the torn segment grows.
  const sampleXs = [left];
  for (let x = left + 26; x < right; x += 26) sampleXs.push(x);
  sampleXs.push(right);

  const points = sampleXs.map((x, index) => {
    const t = span > 0 ? (x - left) / span : 0;
    const baseY = startAtLeft + (endAtRight - startAtLeft) * t;
    const isEndpoint = index === 0 || index === sampleXs.length - 1;
    const edgeNoise = isEndpoint
      ? 0
      : Math.sin(x * 0.071 + startAtLeft * 0.037) * strength
        + Math.cos(x * 0.113 + startAtLeft * 0.019) * strength * 0.42;
    return { x: fmt(x), y: fmt(clamp(baseY + edgeNoise, 36, 340)) };
  });

  const edge = points.map((point, index) =>
    `${index === 0 ? "M" : "L"}${point.x} ${point.y}`
  ).join(" ");
  const reverseEdge = [...points].reverse().map((point) =>
    `L${point.x} ${point.y}`
  ).join(" ");
  const leftY = points[0].y;
  const rightY = points[points.length - 1].y;

  // Keep the original artwork everywhere except the actual torn flap segment.
  const body = [
    "M0 0",
    `H${fmt(left)}`,
    `L${fmt(left)} ${leftY}`,
    points.slice(1).map((point) => `L${point.x} ${point.y}`).join(" "),
    `L${fmt(right)} 0`,
    `H${PACK_ART_WIDTH} V${PACK_ART_HEIGHT} H0 Z`
  ].join(" ");

  const flap = [
    `M${fmt(left)} 0 H${fmt(right)}`,
    `L${fmt(right)} ${rightY}`,
    reverseEdge,
    "Z"
  ].join(" ");

  const interior = [
    `M${fmt(left)} 0 H${fmt(right)}`,
    `L${fmt(right)} ${rightY}`,
    reverseEdge,
    "Z"
  ].join(" ");

  return { body, flap, interior, edge };
}
