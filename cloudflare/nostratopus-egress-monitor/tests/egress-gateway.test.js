import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function makeContext() {
  const tasks = [];
  return {
    tasks,
    waitUntil(promise) {
      tasks.push(Promise.resolve(promise));
    },
    async drain() {
      await Promise.all(tasks);
    }
  };
}

function makeStore(records = [], queryResult = null) {
  return {
    idFromName(name) {
      assert.equal(name, "nostratopus-production");
      return name;
    },
    get() {
      return {
        async fetch(url, init = {}) {
          const parsed = new URL(url);
          if (parsed.pathname === "/record") {
            records.push(JSON.parse(init.body));
            return Response.json({ ok: true });
          }
          if (parsed.pathname === "/query") {
            return Response.json(queryResult || {
              ok: true,
              from: 0,
              to: 3600000,
              byService: [],
              byHour: []
            });
          }
          return new Response("Not found", { status: 404 });
        }
      };
    }
  };
}

test("gateway streams the upstream body and stores its actual byte length", async () => {
  const originalFetch = globalThis.fetch;
  const records = [];
  const ctx = makeContext();

  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4, 5, 6, 7]), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });

  try {
    const response = await worker.fetch(new Request("https://gateway.example/rest/v1/profiles", {
      headers: { apikey: "test-public-key", Authorization: "Bearer test-user-token" }
    }), { EGRESS_STORE: makeStore(records) }, ctx);

    assert.equal(response.status, 200);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3, 4, 5, 6, 7]);
    await ctx.drain();

    assert.equal(records.length, 1);
    assert.deepEqual(records[0], {
      service: "database",
      cacheClass: "uncached",
      status: 200,
      bytes: 7
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("admin metrics endpoint verifies the caller and returns cached/uncached totals", async () => {
  const originalFetch = globalThis.fetch;
  const records = [];
  const ctx = makeContext();
  const queryResult = {
    ok: true,
    from: 0,
    to: 3600000,
    byService: [
      { service: "storage", cacheClass: "cached", requests: 2, responseBytes: 2048 },
      { service: "database", cacheClass: "uncached", requests: 3, responseBytes: 1024 },
      { service: "storage", cacheClass: "unknown", requests: 1, responseBytes: 512 }
    ],
    byHour: [{ hourStart: new Date(0).toISOString(), requests: 6, responseBytes: 3584 }]
  };

  globalThis.fetch = async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, "/rest/v1/rpc/is_admin");
    return Response.json(true);
  };

  try {
    const response = await worker.fetch(new Request("https://gateway.example/_nt/metrics?range=24h", {
      headers: { apikey: "test-public-key", Authorization: "Bearer test-admin-token" }
    }), { EGRESS_STORE: makeStore(records, queryResult) }, ctx);

    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.totals.responseBytes, 3584);
    assert.equal(data.totals.cachedBytes, 2048);
    assert.equal(data.totals.uncachedBytes, 1024);
    assert.equal(data.totals.unknownCacheBytes, 512);
    assert.equal(data.byService.length, 2);
    const storage = data.byService.find((service) => service.service === "storage");
    assert.equal(storage.responseBytes, 2560);
    assert.equal(storage.cachedBytes, 2048);
    assert.equal(storage.unknownCacheBytes, 512);
    await ctx.drain();

    assert.equal(records.length, 1);
    assert.equal(records[0].service, "database");
    assert.equal(records[0].bytes, 4);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway refuses unknown paths without contacting Supabase", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error("Unexpected upstream request");
  };

  try {
    const response = await worker.fetch(new Request("https://gateway.example/private-path"), {}, makeContext());
    assert.equal(response.status, 404);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
