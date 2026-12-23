const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const ALLOWED_SERVICES = new Set(["database", "storage", "auth", "functions", "realtime", "other"]);
const ALLOWED_CACHE_CLASSES = new Set(["cached", "uncached", "unknown"]);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }
  });
}

function asSafeInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : fallback;
}

export class EgressStore {
  constructor(state) {
    this.state = state;
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS hourly_usage (
        hour_start_ms INTEGER NOT NULL,
        service TEXT NOT NULL,
        cache_class TEXT NOT NULL,
        status_class TEXT NOT NULL,
        requests INTEGER NOT NULL DEFAULT 0,
        response_bytes INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (hour_start_ms, service, cache_class, status_class)
      )
    `);
    this.state.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS hourly_usage_hour_idx ON hourly_usage (hour_start_ms)"
    );
    this.state.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS maintenance (key TEXT PRIMARY KEY, value INTEGER NOT NULL)"
    );
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/record") {
      return this.record(request);
    }

    if (request.method === "GET" && url.pathname === "/query") {
      return this.query(url);
    }

    return json({ ok: false, error: "Not found" }, 404);
  }

  async record(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }

    const service = String(payload?.service || "");
    const cacheClass = String(payload?.cacheClass || "unknown");
    const status = asSafeInteger(payload?.status, 0);
    const bytes = asSafeInteger(payload?.bytes, -1);
    const requestCount = payload?.requestCount === undefined ? 1 : asSafeInteger(payload.requestCount, -1);

    if (!ALLOWED_SERVICES.has(service) ||
        !ALLOWED_CACHE_CLASSES.has(cacheClass) ||
        status < 100 || status > 599 ||
        bytes < 0 || requestCount < 1 || requestCount > 10000) {
      return json({ ok: false, error: "Invalid metric" }, 400);
    }

    const now = Date.now();
    const hourStartMs = Math.floor(now / 3_600_000) * 3_600_000;
    const statusClass = `${Math.floor(status / 100)}xx`;

    this.state.storage.sql.exec(
      `INSERT INTO hourly_usage
        (hour_start_ms, service, cache_class, status_class, requests, response_bytes)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (hour_start_ms, service, cache_class, status_class)
       DO UPDATE SET
         requests = hourly_usage.requests + excluded.requests,
         response_bytes = hourly_usage.response_bytes + excluded.response_bytes`,
      hourStartMs,
      service,
      cacheClass,
      statusClass,
      requestCount,
      bytes
    );

    // Keep only 90 days of hourly aggregates. The maintenance row prevents
    // running the retention DELETE on every request.
    const currentDay = Math.floor(now / DAY_MS);
    const maintenance = this.state.storage.sql.exec(
      "SELECT value FROM maintenance WHERE key = ?",
      "retention_day"
    ).toArray();
    const lastPrunedDay = Number(maintenance[0]?.value ?? -1);

    if (lastPrunedDay !== currentDay) {
      this.state.storage.sql.exec(
        "DELETE FROM hourly_usage WHERE hour_start_ms < ?",
        now - RETENTION_DAYS * DAY_MS
      );
      this.state.storage.sql.exec(
        `INSERT INTO maintenance (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        "retention_day",
        currentDay
      );
    }

    return json({ ok: true });
  }

  query(url) {
    const from = Number(url.searchParams.get("from"));
    const to = Number(url.searchParams.get("to"));

    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
        from < 0 || to <= from || to - from > 31 * DAY_MS) {
      return json({ ok: false, error: "Invalid query range" }, 400);
    }

    const byService = this.state.storage.sql.exec(
      `SELECT service, cache_class,
              SUM(requests) AS requests,
              SUM(response_bytes) AS response_bytes
       FROM hourly_usage
       WHERE hour_start_ms >= ? AND hour_start_ms < ?
       GROUP BY service, cache_class
       ORDER BY service, cache_class`,
      from,
      to
    ).toArray();

    const byHour = this.state.storage.sql.exec(
      `SELECT hour_start_ms,
              SUM(requests) AS requests,
              SUM(response_bytes) AS response_bytes
       FROM hourly_usage
       WHERE hour_start_ms >= ? AND hour_start_ms < ?
       GROUP BY hour_start_ms
       ORDER BY hour_start_ms`,
      from,
      to
    ).toArray();

    return json({
      ok: true,
      from,
      to,
      byService: byService.map((row) => ({
        service: String(row.service),
        cacheClass: String(row.cache_class),
        requests: asSafeInteger(row.requests),
        responseBytes: asSafeInteger(row.response_bytes)
      })),
      byHour: byHour.map((row) => ({
        hourStart: new Date(Number(row.hour_start_ms)).toISOString(),
        requests: asSafeInteger(row.requests),
        responseBytes: asSafeInteger(row.response_bytes)
      }))
    });
  }
}
