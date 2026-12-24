export const PACK_ART_WIDTH = 900;
export const PACK_ART_HEIGHT = 1400;
export const PACK_ART_EDGE_LEFT = 54;
export const PACK_ART_EDGE_RIGHT = 846;
export const PACK_TEAR_RESISTANCE_PX = 8;
export const PACK_TEAR_INTENT_PX = 5;
export const PACK_TEAR_COMPLETE_AT = 0.7;
// Capture almost the whole pouch; only the lowest 12% remains outside the grab zone.
export const PACK_TEAR_HIT_BAND = 0.88;
export const PACK_TEAR_TRACE_Y_RANGE = 156;

/**
 * Original outer foil contour from before-the-ko-pack-hd.svg.
 * Used to anchor the irregular top edge of the moving foil flap; the complete
 * artwork itself is never clipped to this inner contour.
 */
export const PACK_OUTER_SILHOUETTE_PATH =
  "M90 38 L810 38 L846 72 L846 1328 L810 1362 L90 1362 L54 1328 L54 72 Z";

/**
 * The SVG artwork already contains its foil outline and heat-sealed edges.
 * Keep its complete viewBox at rest and during the tear; only the opening
 * itself is removed from this outer canvas path.
 */
export const PACK_FULL_ART_CANVAS_PATH =
  "M0 0 L900 0 L900 1400 L0 1400 Z";

const TOP_PROFILE = [
  { x: PACK_ART_EDGE_LEFT, y: 72 },
  { x: 90, y: 38 },
  { x: 810, y: 38 },
  { x: PACK_ART_EDGE_RIGHT, y: 72 }
];

const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));
const fmt = (value) => Number(value.toFixed(1));

/**
 * Converts artwork-space SVG paths (900×1400) to objectBoundingBox coordinates.
 * These paths are consumed by CSS clip-path on responsive HTML elements, where
 * userSpaceOnUse would incorrectly interpret artwork units as CSS pixels.
 * All generated mask paths use only M/L coordinate pairs and Z.
 */
export function toPackObjectBoundingBoxPath(pathData) {
  return String(pathData || "").replace(
    /([ML])\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g,
    (_match, command, rawX, rawY) => {
      const x = Number(rawX) / PACK_ART_WIDTH;
      const y = Number(rawY) / PACK_ART_HEIGHT;
      return command + x.toFixed(6) + " " + y.toFixed(6);
    }
  );
}

export function isPackTearGrabPoint(localY, packHeight, band = PACK_TEAR_HIT_BAND, topTolerance = 0.035) {
  const height = Math.max(1, Number(packHeight) || 1);
  const y = Number(localY);
  if (!Number.isFinite(y)) return false;
  return y >= -height * topTolerance && y <= height * band;
}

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

function getTopEdgeY(x) {
  const safeX = clamp(x, PACK_ART_EDGE_LEFT, PACK_ART_EDGE_RIGHT);
  for (let index = 0; index < TOP_PROFILE.length - 1; index += 1) {
    const first = TOP_PROFILE[index];
    const second = TOP_PROFILE[index + 1];
    if (safeX > second.x) continue;
    const ratio = clamp((safeX - first.x) / Math.max(0.001, second.x - first.x), 0, 1);
    return first.y + (second.y - first.y) * ratio;
  }
  return TOP_PROFILE[TOP_PROFILE.length - 1].y;
}

function buildTopBoundary(left, right) {
  const xs = [left, ...TOP_PROFILE
    .map((point) => point.x)
    .filter((x) => x > left && x < right), right];
  return xs.map((x) => ({ x: fmt(x), y: fmt(getTopEdgeY(x)) }));
}

/**
 * Builds an organic tear mask that never changes the original outer silhouette.
 *
 * The body uses an even-odd compound path: the complete 900×1400 artwork
 * canvas is the outer contour and the torn flap is a hole. This keeps the foil
 * border and sealed crimped edges in the image. The moving flap uses the actual
 * package top profile and the traced tear edge.
 *
 * points are artwork-space samples collected from the actual pointer trace.
 * Without them, the legacy endpoints define a gently curved line.
 */
export function buildPackTearMasks({
  startX,
  endX,
  startY = 92,
  endY = startY,
  points,
  amplitude = 8
} = {}) {
  const fallbackStartX = clamp(startX, PACK_ART_EDGE_LEFT, PACK_ART_EDGE_RIGHT);
  const fallbackEndX = clamp(endX, PACK_ART_EDGE_LEFT, PACK_ART_EDGE_RIGHT);
  const fallbackStartY = clamp(startY, 72, 340);
  const fallbackEndY = clamp(endY, 72, 340);
  const sourcePoints = Array.isArray(points) && points.length >= 2
    ? points
    : [
        { x: fallbackStartX, y: fallbackStartY },
        { x: fallbackEndX, y: fallbackEndY }
      ];

  let trace = sourcePoints.map((point) => {
    const x = clamp(point?.x, PACK_ART_EDGE_LEFT, PACK_ART_EDGE_RIGHT);
    return {
      x,
      y: clamp(point?.y, getTopEdgeY(x) + 10, 340)
    };
  });

  // SVG masks are profiled left-to-right even when the finger travelled in
  // the opposite direction. Vertical undulations are retained point-for-point.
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
      previous.y = point.y;
    } else {
      monotonicTrace.push({ x, y: point.y });
    }
  }

  if (monotonicTrace.length < 2) {
    return {
      body: PACK_FULL_ART_CANVAS_PATH,
      flap: "M0 0",
      interior: "M0 0",
      edge: "M0 0"
    };
  }

  const left = monotonicTrace[0].x;
  const right = monotonicTrace[monotonicTrace.length - 1].x;
  if (right - left < 1) {
    return {
      body: PACK_FULL_ART_CANVAS_PATH,
      flap: "M0 0",
      interior: "M0 0",
      edge: "M0 0"
    };
  }

  const strength = clamp(amplitude, 0, 18);
  const sampleXSet = new Set([left, right]);
  for (const point of monotonicTrace) sampleXSet.add(point.x);
  for (const point of buildTopBoundary(left, right)) sampleXSet.add(point.x);
  for (let x = left + 26; x < right; x += 26) sampleXSet.add(x);
  const sampleXs = [...sampleXSet].sort((a, b) => a - b);

  function yAt(x) {
    if (x <= left) return monotonicTrace[0].y;
    if (x >= right) return monotonicTrace[monotonicTrace.length - 1].y;
    for (let index = 0; index < monotonicTrace.length - 1; index += 1) {
      const first = monotonicTrace[index];
      const second = monotonicTrace[index + 1];
      if (x > second.x) continue;
      const ratio = clamp((x - first.x) / Math.max(0.001, second.x - first.x), 0, 1);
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
    return {
      x: fmt(x),
      y: fmt(clamp(baseY + edgeNoise, getTopEdgeY(x) + 8, 340))
    };
  });

  const edge = shapedPoints.map((point, index) =>
    (index === 0 ? "M" : "L") + point.x + " " + point.y
  ).join(" ");
  const reverseEdge = [...shapedPoints].reverse().map((point) =>
    "L" + point.x + " " + point.y
  ).join(" ");

  // Preserve the actual angled upper silhouette rather than using a rectangle
  // from y=0 to the tear line for the detached foil flap.
  const topBoundary = buildTopBoundary(left, right);
  const flap = [
    "M" + topBoundary[0].x + " " + topBoundary[0].y,
    topBoundary.slice(1).map((point) => "L" + point.x + " " + point.y).join(" "),
    "L" + shapedPoints[shapedPoints.length - 1].x + " " + shapedPoints[shapedPoints.length - 1].y,
    reverseEdge,
    "Z"
  ].join(" ");

  // evenodd clip-rule makes the flap path a true cut-out inside the original
  // package contour. The outer edge can no longer square off at x=0 or x=900.
  const body = PACK_FULL_ART_CANVAS_PATH + " " + flap;

  return { body, flap, interior: flap, edge };
}
