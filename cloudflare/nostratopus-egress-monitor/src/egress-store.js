const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const REQUEST_LEASE_TTL_MS = 90 * 1000;
const MAX_ACTIVE_REQUESTS = 24;
const MAX_ACTIVE_BULK_REQUESTS = 8;
const MAX_WAITING_REQUESTS = 120;
const MAX_WAIT_MS = 3000;
const SECURITY_RETENTION_DAYS = 7;
const ALLOWED_SECURITY_CATEGORIES = new Set(["auth_failure", "access_denied", "rate_limited", "server_error"]);
const ALLOWED_SECURITY_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const ALLOWED_SERVICES = new Set(["database", "storage", "auth", "functions", "realtime", "other"]);
const ALLOWED_CACHE_CLASSES = new Set(["cached", "uncached", "unknown"]);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers
    }
  });
}

function asSafeInteger(value, fallback = 0) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : fallback;
}

function safePriority(value) {
  const priority = Number(value);
  return Number.isInteger(priority) && priority >= 0 && priority <= 2 ? priority : 1;
}

export class EgressStore {
  constructor(state) {
    this.state = state;
    this.waiters = [];
    this.waiterSequence = 0;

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
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS request_leases (
        lease_id TEXT PRIMARY KEY,
        service TEXT NOT NULL,
        priority INTEGER NOT NULL,
        expires_at_ms INTEGER NOT NULL
      )
    `);
    this.state.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS request_leases_expiry_idx ON request_leases (expires_at_ms)"
    );
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS security_events (
        minute_start_ms INTEGER NOT NULL,
        source_key TEXT NOT NULL,
        service TEXT NOT NULL,
        route TEXT NOT NULL,
        category TEXT NOT NULL,
        status INTEGER NOT NULL,
        method TEXT NOT NULL,
        request_count INTEGER NOT NULL DEFAULT 0,
        last_seen_ms INTEGER NOT NULL,
        PRIMARY KEY (minute_start_ms, source_key, service, route, category, status, method)
      )
    `);
    this.state.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS security_events_time_idx ON security_events (minute_start_ms)"
    );
    this.state.storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS security_events_source_idx ON security_events (source_key, minute_start_ms)"
    );
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/record") {
      return this.record(request);
    }
    if (request.method === "POST" && url.pathname === "/acquire") {
      return this.acquire(request);
    }
    if (request.method === "POST" && url.pathname === "/release") {
      return this.release(request);
    }
    if (request.method === "POST" && url.pathname === "/renew") {
      return this.renew(request);
    }
    if (request.method === "GET" && url.pathname === "/status") {
      return this.status();
    }
    if (request.method === "GET" && url.pathname === "/query") {
      return this.query(url);
    }
    if (request.method === "POST" && url.pathname === "/security-record") {
      return this.recordSecurity(request);
    }
    if (request.method === "GET" && url.pathname === "/security-query") {
      return this.querySecurity(url);
    }

    return json({ ok: false, error: "Not found" }, 404);
  }

  activeCounts() {
    const total = this.state.storage.sql.exec(
      "SELECT COUNT(*) AS count FROM request_leases"
    ).toArray();
    const bulk = this.state.storage.sql.exec(
      "SELECT COUNT(*) AS count FROM request_leases WHERE priority >= 2"
    ).toArray();
    return {
      total: asSafeInteger(total[0]?.count),
      bulk: asSafeInteger(bulk[0]?.count)
    };
  }

  pruneExpiredLeases(now = Date.now()) {
    this.state.storage.sql.exec(
      "DELETE FROM request_leases WHERE expires_at_ms <= ?",
      now
    );
  }

  canGrant(priority) {
    const active = this.activeCounts();
    return active.total < MAX_ACTIVE_REQUESTS &&
      (priority < 2 || active.bulk < MAX_ACTIVE_BULK_REQUESTS);
  }

  grantLease(service, priority, queued = false) {
    const leaseId = crypto.randomUUID();
    const now = Date.now();
    this.state.storage.sql.exec(
      "INSERT INTO request_leases (lease_id, service, priority, expires_at_ms) VALUES (?, ?, ?, ?)",
      leaseId,
      service,
      priority,
      now + REQUEST_LEASE_TTL_MS
    );
    return {
      ok: true,
      leaseId,
      expiresAt: now + REQUEST_LEASE_TTL_MS,
      queued,
      priority
    };
  }

  pumpWaiters() {
    this.waiters.sort((a, b) => a.priority - b.priority || a.sequence - b.sequence);

    while (this.waiters.length > 0) {
      // A low-priority waiter must not block a newly queued interactive request.
      const index = this.waiters.findIndex((waiter) => this.canGrant(waiter.priority));
      if (index < 0) return;

      const [waiter] = this.waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(json(this.grantLease(waiter.service, waiter.priority, true)));
    }
  }

  async acquire(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, code: "INVALID_REQUEST" }, 400);
    }

    const service = String(payload?.service || "");
    if (!ALLOWED_SERVICES.has(service) || service === "realtime") {
      return json({ ok: false, code: "INVALID_SERVICE" }, 400);
    }

    const priority = safePriority(payload?.priority);
    const waitMs = Math.min(
      MAX_WAIT_MS,
      Math.max(0, asSafeInteger(payload?.waitMs, MAX_WAIT_MS))
    );

    this.pruneExpiredLeases();
    this.pumpWaiters();

    const hasEqualOrHigherWaiter = this.waiters.some((waiter) => waiter.priority <= priority);
    if (!hasEqualOrHigherWaiter && this.canGrant(priority)) {
      return json(this.grantLease(service, priority, false));
    }

    if (waitMs === 0) {
      return json({
        ok: false,
        code: "NT_QUEUE_BUSY",
        retryAfterSeconds: 1
      }, 503);
    }

    if (this.waiters.length >= MAX_WAITING_REQUESTS) {
      return json({
        ok: false,
        code: "NT_QUEUE_FULL",
        retryAfterSeconds: 2
      }, 503);
    }

    return new Promise((resolve) => {
      const waiter = {
        service,
        priority,
        sequence: this.waiterSequence++,
        resolve,
        timer: null
      };
      waiter.timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        resolve(json({
          ok: false,
          code: "NT_QUEUE_TIMEOUT",
          retryAfterSeconds: 1
        }, 503));
        this.pumpWaiters();
      }, waitMs);
      this.waiters.push(waiter);
      this.pumpWaiters();
    });
  }

  async release(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, code: "INVALID_REQUEST" }, 400);
    }
    const leaseId = String(payload?.leaseId || "");
    if (!leaseId || leaseId.length > 80) {
      return json({ ok: false, code: "INVALID_LEASE" }, 400);
    }

    this.state.storage.sql.exec(
      "DELETE FROM request_leases WHERE lease_id = ?",
      leaseId
    );
    this.pruneExpiredLeases();
    this.pumpWaiters();
    return json({ ok: true });
  }

  async renew(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, code: "INVALID_REQUEST" }, 400);
    }
    const leaseId = String(payload?.leaseId || "");
    if (!leaseId || leaseId.length > 80) {
      return json({ ok: false, code: "INVALID_LEASE" }, 400);
    }

    const now = Date.now();
    this.pruneExpiredLeases(now);
    this.state.storage.sql.exec(
      "UPDATE request_leases SET expires_at_ms = ? WHERE lease_id = ?",
      now + REQUEST_LEASE_TTL_MS,
      leaseId
    );
    this.pumpWaiters();
    return json({ ok: true, expiresAt: now + REQUEST_LEASE_TTL_MS });
  }

  async status() {
    this.pruneExpiredLeases();
    this.pumpWaiters();
    const active = this.activeCounts();
    return json({
      ok: true,
      active: active.total,
      activeBulk: active.bulk,
      waiting: this.waiters.length,
      limits: {
        active: MAX_ACTIVE_REQUESTS,
        activeBulk: MAX_ACTIVE_BULK_REQUESTS,
        waiting: MAX_WAITING_REQUESTS,
        maxWaitMs: MAX_WAIT_MS,
        leaseTtlMs: REQUEST_LEASE_TTL_MS
      }
    });
  }


  async recordSecurity(request) {
    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }

    const sourceKey = String(payload?.sourceKey || "unknown");
    const service = String(payload?.service || "");
    const route = String(payload?.route || "other");
    const category = String(payload?.category || "");
    const status = Number(payload?.status);
    const method = String(payload?.method || "").toUpperCase();

    if (sourceKey.length > 80 ||
        !ALLOWED_SERVICES.has(service) ||
        !/^(?:unknown|(?:\\d{1,3}\\.){3}\\d{1,3}\\.0\\/24|[0-9a-f:]{1,48}::\\/64)$/i.test(sourceKey) ||
        !/^(?:auth_token|auth_verify|auth_signup|auth_other|database_rpc|database_rest|functions|storage|realtime|other)$/.test(route) ||
        !ALLOWED_SECURITY_CATEGORIES.has(category) ||
        !Number.isInteger(status) || status < 100 || status > 599 ||
        !ALLOWED_SECURITY_METHODS.has(method)) {
      return json({ ok: false, error: "Invalid security event" }, 400);
    }

    const now = Date.now();
    const minuteStartMs = Math.floor(now / 60_000) * 60_000;
    this.state.storage.sql.exec(
      `INSERT INTO security_events
        (minute_start_ms, source_key, service, route, category, status, method, request_count, last_seen_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT (minute_start_ms, source_key, service, route, category, status, method)
       DO UPDATE SET
         request_count = security_events.request_count + 1,
         last_seen_ms = excluded.last_seen_ms`,
      minuteStartMs,
      sourceKey,
      service,
      route,
      category,
      status,
      method,
      now
    );

    const currentDay = Math.floor(now / DAY_MS);
    const maintenance = this.state.storage.sql.exec(
      "SELECT value FROM maintenance WHERE key = ?",
      "security_retention_day"
    ).toArray();
    const lastPrunedDay = Number(maintenance[0]?.value ?? -1);
    if (lastPrunedDay !== currentDay) {
      this.state.storage.sql.exec(
        "DELETE FROM security_events WHERE minute_start_ms < ?",
        now - SECURITY_RETENTION_DAYS * DAY_MS
      );
      this.state.storage.sql.exec(
        `INSERT INTO maintenance (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        "security_retention_day",
        currentDay
      );
    }

    return json({ ok: true });
  }

  querySecurity(url) {
    const from = Number(url.searchParams.get("from"));
    const to = Number(url.searchParams.get("to"));
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) ||
        from < 0 || to <= from || to - from > SECURITY_RETENTION_DAYS * DAY_MS) {
      return json({ ok: false, error: "Invalid security query range" }, 400);
    }

    const rows = this.state.storage.sql.exec(
      `SELECT source_key, service, route, category, status, method,
              SUM(request_count) AS requests,
              MIN(minute_start_ms) AS first_seen_ms,
              MAX(last_seen_ms) AS last_seen_ms
       FROM security_events
       WHERE minute_start_ms >= ? AND minute_start_ms < ?
       GROUP BY source_key, service, route, category, status, method
       ORDER BY requests DESC
       LIMIT 500`,
      from,
      to
    ).toArray();

    const categoryFields = {
      auth_failure: "authFailures",
      access_denied: "accessDenials",
      rate_limited: "rateLimited",
      server_error: "serverErrors"
    };
    const totals = {
      totalEvents: 0,
      authFailures: 0,
      accessDenials: 0,
      rateLimited: 0,
      serverErrors: 0
    };
    const byCategory = new Map();
    const byService = new Map();
    const bySource = new Map();

    for (const row of rows) {
      const count = asSafeInteger(row.requests);
      const categoryField = categoryFields[String(row.category)];
      if (!categoryField) continue;

      totals.totalEvents += count;
      totals[categoryField] += count;

      byCategory.set(row.category, (byCategory.get(row.category) || 0) + count);
      byService.set(row.service, (byService.get(row.service) || 0) + count);

      const source = bySource.get(row.source_key) || {
        source: String(row.source_key),
        totalEvents: 0,
        authFailures: 0,
        accessDenials: 0,
        rateLimited: 0,
        serverErrors: 0,
        lastSeenMs: 0
      };
      source.totalEvents += count;
      source[categoryField] += count;
      source.lastSeenMs = Math.max(source.lastSeenMs, Number(row.last_seen_ms) || 0);
      bySource.set(row.source_key, source);
    }

    const recentStart = Date.now() - 10 * 60 * 1000;
    const recentRows = this.state.storage.sql.exec(
      `SELECT source_key, category, SUM(request_count) AS requests
       FROM security_events
       WHERE minute_start_ms >= ?
       GROUP BY source_key, category`,
      recentStart
    ).toArray();
    const recentBySource = new Map();
    for (const row of recentRows) {
      const current = recentBySource.get(row.source_key) || {
        source: String(row.source_key),
        authFailures: 0,
        accessDenials: 0,
        rateLimited: 0
      };
      const count = asSafeInteger(row.requests);
      if (row.category === "auth_failure") current.authFailures += count;
      if (row.category === "access_denied") current.accessDenials += count;
      if (row.category === "rate_limited") current.rateLimited += count;
      recentBySource.set(row.source_key, current);
    }

    const alerts = [];
    for (const recent of recentBySource.values()) {
      if (recent.source === "unknown") continue;
      if (recent.authFailures >= 8) {
        alerts.push({
          severity: "warning",
          code: "auth_failure_burst",
          source: recent.source,
          count: recent.authFailures,
          windowMinutes: 10,
          message: "Raffica di tentativi di autenticazione dalla stessa rete."
        });
      }
      if (recent.accessDenials >= 20) {
        alerts.push({
          severity: "warning",
          code: "access_denial_burst",
          source: recent.source,
          count: recent.accessDenials,
          windowMinutes: 10,
          message: "Numerosi accessi negati dalla stessa rete."
        });
      }
      if (recent.rateLimited >= 10) {
        alerts.push({
          severity: "warning",
          code: "rate_limit_burst",
          source: recent.source,
          count: recent.rateLimited,
          windowMinutes: 10,
          message: "Molte richieste hanno raggiunto i limiti di frequenza."
        });
      }
    }

    const bySourceRows = [...bySource.values()]
      .sort((a, b) => b.totalEvents - a.totalEvents)
      .slice(0, 25)
      .map((row) => ({
        ...row,
        lastSeen: row.lastSeenMs ? new Date(row.lastSeenMs).toISOString() : null
      }));

    return json({
      ok: true,
      from,
      to,
      totals,
      byCategory: [...byCategory.entries()].map(([category, requests]) => ({ category, requests })),
      byService: [...byService.entries()]
        .map(([service, requests]) => ({ service, requests }))
        .sort((a, b) => b.requests - a.requests),
      bySource: bySourceRows,
      alerts: alerts.sort((a, b) => b.count - a.count)
    });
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
