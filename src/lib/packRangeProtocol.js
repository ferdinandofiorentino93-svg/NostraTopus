export function buildByteRangeHeader(start, end) {
  const from = Number(start);
  const to = Number(end);
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to < from) {
    throw new RangeError("Intervallo di byte non valido.");
  }
  return `bytes=${from}-${to}`;
}

export function parseByteContentRange(value) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(value || ""));
  if (!match) return null;
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      !Number.isSafeInteger(total) || start < 0 || end < start || total <= end) return null;
  return { start, end, total };
}

export function matchesByteContentRange(value, start, end, total) {
  const parsed = parseByteContentRange(value);
  return Boolean(parsed &&
    parsed.start === Number(start) &&
    parsed.end === Number(end) &&
    parsed.total === Number(total));
}
