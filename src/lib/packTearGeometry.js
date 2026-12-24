export const PACK_ART_WIDTH = 900;
export const PACK_ART_HEIGHT = 1400;
export const PACK_TEAR_RESISTANCE_PX = 8;
export const PACK_TEAR_INTENT_PX = 5;
export const PACK_TEAR_COMPLETE_AT = 0.7;
export const PACK_TEAR_HIT_BAND = 0.5;
export const PACK_TEAR_TRACE_Y_RANGE = 156;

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
 * Builds the torn edge from the actual pointer trace in 900×1400 artwork space.
 * When no trace is supplied, the two legacy endpoints are treated as a line.
 */
export function buildPackTearMasks({
  startX,
  endX,
  startY = 92,
  endY = startY,
  points,
  amplitude = 8
} = {}) {
  const fallbackStartX = clamp(startX, 0, PACK_ART_WIDTH);
  const fallbackEndX = clamp(endX, 0, PACK_ART_WIDTH);
  const fallbackStartY = clamp(startY, 42, 320);
  const fallbackEndY = clamp(endY, 42, 320);
  const sourcePoints = Array.isArray(points) && points.length >= 2
    ? points
    : [
        { x: fallbackStartX, y: fallbackStartY },
        { x: fallbackEndX, y: fallbackEndY }
      ];

  let trace = sourcePoints.map((point) => ({
    x: clamp(point?.x, 0, PACK_ART_WIDTH),
    y: clamp(point?.y, 36, 340)
  }));

  // The cut boundary is represented as a left-to-right profile. The gesture
  // itself may have travelled either way; reversing it keeps the finger path.
  if (trace[trace.length - 1].x < trace[0].x) trace = trace.reverse();

  const monotonicTrace = [];
  for (const point of trace) {
    const previous = monotonicTrace[monotonicTrace.length - 1];
    if (!previous) {
      monotonicTrace.push(point);
      continue;
    }
    const x = Math.max(previous.x, point.x);
    if (x - previous.x < 0.25) {
      // Preserve the most recent vertical position when consecutive samples
      // occupy effectively the same horizontal coordinate.
      previous.y = point.y;
    } else {
      monotonicTrace.push({ x, y: point.y });
    }
  }

  if (monotonicTrace.length < 2) {
    return {
      body: `M0 0 H${PACK_ART_WIDTH} V${PACK_ART_HEIGHT} H0 Z`,
      flap: "M0 0",
      interior: "M0 0",
      edge: "M0 0"
    };
  }

  const left = monotonicTrace[0].x;
  const right = monotonicTrace[monotonicTrace.length - 1].x;
  if (right - left < 1) {
    return {
      body: `M0 0 H${PACK_ART_WIDTH} V${PACK_ART_HEIGHT} H0 Z`,
      flap: "M0 0",
      interior: "M0 0",
      edge: "M0 0"
    };
  }

  const strength = clamp(amplitude, 0, 18);

  // Include every actual pointer sample plus fixed artwork-space samples.
  // This preserves the traced curve while keeping the jagged foil edge stable
  // as the pointer advances and new samples arrive.
  const sampleXSet = new Set([left, right]);
  for (const point of monotonicTrace) sampleXSet.add(point.x);
  for (let x = left + 26; x < right; x += 26) sampleXSet.add(x);
  const sampleXs = [...sampleXSet].sort((a, b) => a - b);

  function yAt(x) {
    if (x <= left) return monotonicTrace[0].y;
    if (x >= right) return monotonicTrace[monotonicTrace.length - 1].y;
    for (let index = 0; index < monotonicTrace.length - 1; index += 1) {
      const first = monotonicTrace[index];
      const second = monotonicTrace[index + 1];
      if (x > second.x) continue;
      const span = Math.max(0.001, second.x - first.x);
      const ratio = clamp((x - first.x) / span, 0, 1);
      return first.y + (second.y - first.y) * ratio;
    }
    return monotonicTrace[monotonicTrace.length - 1].y;
  }

  const shapedPoints = sampleXs.map((x, index) => {
    const baseY = yAt(x);
    const isEndpoint = index === 0 || index === sampleXs.length - 1;
    const edgeNoise = isEndpoint
      ? 0
      : Math.sin(x * 0.071 + baseY * 0.037) * strength
        + Math.cos(x * 0.113 + baseY * 0.019) * strength * 0.42;
    return { x: fmt(x), y: fmt(clamp(baseY + edgeNoise, 36, 340)) };
  });

  const edge = shapedPoints.map((point, index) =>
    `${index === 0 ? "M" : "L"}${point.x} ${point.y}`
  ).join(" ");
  const reverseEdge = [...shapedPoints].reverse().map((point) =>
    `L${point.x} ${point.y}`
  ).join(" ");
  const leftY = shapedPoints[0].y;
  const rightY = shapedPoints[shapedPoints.length - 1].y;

  const body = [
    "M0 0",
    `H${fmt(left)}`,
    `L${fmt(left)} ${leftY}`,
    shapedPoints.slice(1).map((point) => `L${point.x} ${point.y}`).join(" "),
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
