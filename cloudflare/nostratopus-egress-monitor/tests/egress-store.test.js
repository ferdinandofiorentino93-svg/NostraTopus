import test from "node:test";
import assert from "node:assert/strict";
import { EgressStore } from "../src/egress-store.js";

class FakeSql {
  constructor() {
    this.rows = [];
  }
  exec(query, ...values) {
    if (query.includes("CREATE TABLE") || query.includes("CREATE INDEX")) return { toArray: () => [] };
    if (query.includes("SELECT value FROM maintenance")) {
      return { toArray: () => this.rows.filter((row) => row.key === "retention_day") };
    }
    if (query.includes("DELETE FROM hourly_usage")) {
      return { toArray: () => [] };
    }
    if (query.includes("INSERT INTO maintenance")) {
      this.rows = this.rows.filter((row) => row.key !== "retention_day");
      this.rows.push({ key: values[0], value: values[1] });
      return { toArray: () => [] };
    }
    if (query.includes("INSERT INTO hourly_usage")) {
      return { toArray: () => [] };
    }
    if (query.includes("GROUP BY service, cache_class")) {
      return { toArray: () => [{ service: "storage", cache_class: "cached", requests: 2, response_bytes: 4096 }] };
    }
    if (query.includes("GROUP BY hour_start_ms")) {
      return { toArray: () => [{ hour_start_ms: 0, requests: 2, response_bytes: 4096 }] };
    }
    throw new Error("Unexpected SQL in test: " + query);
  }
}

test("EgressStore accepts a valid aggregate event", async () => {
  const state = {
    storage: {
      sql: new FakeSql()
    }
  };
  const store = new EgressStore(state);
  const response = await store.fetch(new Request("https://store/record", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ service: "storage", cacheClass: "cached", status: 200, bytes: 2048 })
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test("EgressStore rejects invalid metric categories and negative byte counts", async () => {
  const state = { storage: { sql: new FakeSql() } };
  const store = new EgressStore(state);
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
  const state = { storage: { sql: new FakeSql() } };
  const store = new EgressStore(state);
  const response = await store.fetch(new Request("https://store/query?from=0&to=3600000"));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.byService[0].responseBytes, 4096);
  assert.equal(data.byHour.length, 1);
});

test("EgressStore rejects ranges longer than 31 days", async () => {
  const state = { storage: { sql: new FakeSql() } };
  const store = new EgressStore(state);
  const response = await store.fetch(new Request("https://store/query?from=0&to=3000000000"));
  assert.equal(response.status, 400);
});
