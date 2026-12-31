import test from "node:test";
import assert from "node:assert/strict";
import { EgressStore } from "../src/egress-store.js";

class FakeSql {
  constructor() {
    this.rows = [];
    this.leases = new Map();
    this.securityRows = [];
  }

  exec(query, ...values) {
    if (query.includes("CREATE TABLE") || query.includes("CREATE INDEX")) {
      return { toArray: () => [] };
    }

    if (query.includes("SELECT value FROM maintenance")) {
      return { toArray: () => this.rows.filter((row) => row.key === values[0]) };
    }

    if (query.includes("SELECT COUNT(*) AS count FROM request_leases WHERE priority >= 2")) {
      return { toArray: () => [{ count: [...this.leases.values()].filter((row) => row.priority >= 2).length }] };
    }
    if (query.includes("SELECT COUNT(*) AS count FROM request_leases")) {
      return { toArray: () => [{ count: this.leases.size }] };
    }
    if (query.includes("INSERT INTO request_leases")) {
      const [lease_id, service, priority, expires_at_ms] = values;
      this.leases.set(lease_id, { lease_id, service, priority, expires_at_ms });
      return { toArray: () => [] };
    }
    if (query.includes("DELETE FROM request_leases WHERE expires_at_ms")) {
      for (const [leaseId, lease] of this.leases) {
        if (lease.expires_at_ms <= values[0]) this.leases.delete(leaseId);
      }
      return { toArray: () => [] };
    }
    if (query.includes("DELETE FROM request_leases WHERE lease_id")) {
      this.leases.delete(values[0]);
      return { toArray: () => [] };
    }
    if (query.includes("UPDATE request_leases SET expires_at_ms")) {
      const lease = this.leases.get(values[1]);
      if (lease) lease.expires_at_ms = values[0];
      return { toArray: () => [] };
    }

    if (query.includes("DELETE FROM security_events")) {
      this.securityRows = this.securityRows.filter((row) => row.minute_start_ms >= values[0]);
      return { toArray: () => [] };
    }
    if (query.includes("INSERT INTO security_events")) {
      const [minute_start_ms, source_key, service, route, category, status, method, last_seen_ms] = values;
      const key = [minute_start_ms, source_key, service, route, category, status, method].join("|");
      const existing = this.securityRows.find((row) => row.key === key);
      if (existing) {
        existing.request_count += 1;
        existing.last_seen_ms = last_seen_ms;
      } else {
        this.securityRows.push({
          key, minute_start_ms, source_key, service, route, category, status, method,
          request_count: 1, last_seen_ms
        });
      }
      return { toArray: () => [] };
    }
    if (query.includes("GROUP BY source_key, service, route, category, status, method")) {
      const grouped = new Map();
      for (const row of this.securityRows.filter((item) => item.minute_start_ms >= values[0] && item.minute_start_ms < values[1])) {
        const key = [row.source_key, row.service, row.route, row.category, row.status, row.method].join("|");
        const current = grouped.get(key) || {
          source_key: row.source_key, service: row.service, route: row.route, category: row.category,
          status: row.status, method: row.method, requests: 0,
          first_seen_ms: row.minute_start_ms, last_seen_ms: row.last_seen_ms
        };
        current.requests += row.request_count;
        current.first_seen_ms = Math.min(current.first_seen_ms, row.minute_start_ms);
        current.last_seen_ms = Math.max(current.last_seen_ms, row.last_seen_ms);
        grouped.set(key, current);
      }
      return { toArray: () => [...grouped.values()] };
    }
    if (query.includes("GROUP BY source_key, category")) {
      const grouped = new Map();
      for (const row of this.securityRows.filter((item) => item.minute_start_ms >= values[0])) {
        const key = [row.source_key, row.category].join("|");
        const current = grouped.get(key) || { source_key: row.source_key, category: row.category, requests: 0 };
        current.requests += row.request_count;
        grouped.set(key, current);
      }
      return { toArray: () => [...grouped.values()] };
    }
    if (query.includes("DELETE FROM hourly_usage")) return { toArray: () => [] };
    if (query.includes("INSERT INTO maintenance")) {
      this.rows = this.rows.filter((row) => row.key !== "retention_day");
      this.rows.push({ key: values[0], value: values[1] });
      return { toArray: () => [] };
    }
    if (query.includes("INSERT INTO hourly_usage")) return { toArray: () => [] };
    if (query.includes("GROUP BY service, cache_class")) {
      return { toArray: () => [{ service: "storage", cache_class: "cached", requests: 2, response_bytes: 4096 }] };
    }
    if (query.includes("GROUP BY hour_start_ms")) {
      return { toArray: () => [{ hour_start_ms: 0, requests: 2, response_bytes: 4096 }] };
    }
    throw new Error("Unexpected SQL in test: " + query);
  }
}

function createStore() {
  const state = { storage: { sql: new FakeSql() } };
  return { store: new EgressStore(state), sql: state.storage.sql };
}

async function acquire(store, { service = "database", priority = 1, waitMs = 0 } = {}) {
  const response = await store.fetch(new Request("https://store/acquire", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service, priority, waitMs })
  }));
  return { response, data: await response.json() };
}

test("EgressStore accepts a valid aggregate event", async () => {
  const { store } = createStore();
  const response = await store.fetch(new Request("https://store/record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service: "storage", cacheClass: "cached", status: 200, bytes: 2048 })
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("EgressStore rejects invalid metric categories and negative byte counts", async () => {
  const { store } = createStore();
  for (const payload of [
    { service: "secret", cacheClass: "cached", status: 200, bytes: 4 },
    { service: "storage", cacheClass: "wrong", status: 200, bytes: 4 },
    { service: "storage", cacheClass: "cached", status: 200, bytes: -1 }
  ]) {
    const response = await store.fetch(new Request("https://store/record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }));
    assert.equal(response.status, 400);
  }
});

test("EgressStore returns the selected aggregate range", async () => {
  const { store } = createStore();
  const response = await store.fetch(new Request("https://store/query?from=0&to=3600000"));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.byService[0].responseBytes, 4096);
  assert.equal(data.byHour.length, 1);
});

test("EgressStore rejects ranges longer than 31 days", async () => {
  const { store } = createStore();
  const response = await store.fetch(new Request("https://store/query?from=0&to=3000000000"));
  assert.equal(response.status, 400);
});

test("the governor caps bulk traffic but reserves global slots for interactive requests", async () => {
  const { store } = createStore();
  const bulkLeases = [];
  for (let index = 0; index < 8; index += 1) {
    const { response, data } = await acquire(store, { service: "storage", priority: 2 });
    assert.equal(response.status, 200);
    bulkLeases.push(data.leaseId);
  }

  const ninthBulk = await acquire(store, { service: "storage", priority: 2 });
  assert.equal(ninthBulk.response.status, 503);
  assert.equal(ninthBulk.data.code, "NT_QUEUE_BUSY");

  const interactive = await acquire(store, { service: "database", priority: 1 });
  assert.equal(interactive.response.status, 200);
  assert.equal(interactive.data.ok, true);
});

test("higher-priority interactive requests jump ahead of queued image work", async () => {
  const { store } = createStore();
  const activeLeases = [];
  for (let index = 0; index < 24; index += 1) {
    const { response, data } = await acquire(store, { service: "database", priority: 1 });
    assert.equal(response.status, 200);
    activeLeases.push(data.leaseId);
  }

  const lowPriorityPending = store.fetch(new Request("https://store/acquire", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service: "storage", priority: 2, waitMs: 180 })
  })).then(async (response) => ({ response, data: await response.json() }));

  const highPriorityPending = store.fetch(new Request("https://store/acquire", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service: "database", priority: 0, waitMs: 500 })
  })).then(async (response) => ({ response, data: await response.json() }));

  // Ensure both waiters are registered before freeing the occupied slot.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const release = await store.fetch(new Request("https://store/release", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leaseId: activeLeases.pop() })
  }));
  assert.equal(release.status, 200);

  const highPriority = await highPriorityPending;
  assert.equal(highPriority.response.status, 200);
  assert.equal(highPriority.data.priority, 0);

  const lowPriority = await lowPriorityPending;
  assert.equal(lowPriority.response.status, 503);
  assert.equal(lowPriority.data.code, "NT_QUEUE_TIMEOUT");
});

test("releasing and renewing request leases updates the shared active count", async () => {
  const { store } = createStore();
  const { response, data } = await acquire(store, { service: "database", priority: 0 });
  assert.equal(response.status, 200);

  const renewed = await store.fetch(new Request("https://store/renew", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leaseId: data.leaseId })
  }));
  assert.equal(renewed.status, 200);

  const statusBefore = await store.fetch(new Request("https://store/status"));
  assert.equal((await statusBefore.json()).active, 1);

  const released = await store.fetch(new Request("https://store/release", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ leaseId: data.leaseId })
  }));
  assert.equal(released.status, 200);

  const statusAfter = await store.fetch(new Request("https://store/status"));
  assert.equal((await statusAfter.json()).active, 0);
});

test("the governor rejects invalid service names and bounds queue length", async () => {
  const { store } = createStore();
  const invalid = await acquire(store, { service: "realtime", priority: 1 });
  assert.equal(invalid.response.status, 400);

  for (let index = 0; index < 24; index += 1) {
    await acquire(store, { service: "database", priority: 1 });
  }

  const pending = [];
  for (let index = 0; index < 120; index += 1) {
    pending.push(store.fetch(new Request("https://store/acquire", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ service: "database", priority: 1, waitMs: 200 })
    })).then(async (response) => ({ response, data: await response.json() })));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));

  const full = await acquire(store, { service: "database", priority: 1, waitMs: 200 });
  assert.equal(full.response.status, 503);
  assert.equal(full.data.code, "NT_QUEUE_FULL");

  const results = await Promise.all(pending);
  assert.ok(results.every((item) =>
    item.response.status === 503 && item.data.code === "NT_QUEUE_TIMEOUT"
  ));
});

test("EgressStore aggregates privacy-aware security events and flags authentication bursts", async () => {
  const { store } = createStore();
  for (let index = 0; index < 8; index += 1) {
    const response = await store.fetch(new Request("https://store/security-record", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceKey: "203.0.113.0/24",
        service: "auth",
        route: "auth_token",
        category: "auth_failure",
        status: 400,
        method: "POST"
      })
    }));
    assert.equal(response.status, 200);
  }

  const from = Date.now() - 60 * 60 * 1000;
  const to = Date.now() + 1000;
  const response = await store.fetch(new Request(`https://store/security-query?from=${from}&to=${to}`));
  assert.equal(response.status, 200);
  const data = await response.json();

  assert.equal(data.totals.authFailures, 8);
  assert.equal(data.bySource[0].source, "203.0.113.0/24");
  assert.equal(data.bySource[0].authFailures, 8);
  assert.equal(data.alerts[0].code, "auth_failure_burst");
  assert.equal(data.alerts[0].count, 8);
});

test("EgressStore rejects invalid security event fields and overlong query ranges", async () => {
  const { store } = createStore();
  const invalid = await store.fetch(new Request("https://store/security-record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sourceKey: "203.0.113.42",
      service: "auth",
      route: "auth_token",
      category: "auth_failure",
      status: 400,
      method: "POST"
    })
  }));
  assert.equal(invalid.status, 400);

  const tooWide = await store.fetch(new Request("https://store/security-query?from=1&to=999999999"));
  assert.equal(tooWide.status, 400);
});

