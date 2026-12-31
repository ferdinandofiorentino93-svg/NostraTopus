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

function makeStore(records = [], queryResult = null, options = {}) {
  const leases = new Map();
  const securityRecords = [];
  let nextLease = 0;
  return {
    leases,
    securityRecords,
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
          if (parsed.pathname === "/security-record") {
            securityRecords.push(JSON.parse(init.body));
            return Response.json({ ok: true });
          }
          if (parsed.pathname === "/security-query") {
            return Response.json({ ok: true, totals: {}, byCategory: [], byService: [], bySource: [], alerts: [] });
          }
          if (parsed.pathname === "/acquire") {
            if (options.queueBusy) {
              return Response.json({
                ok: false,
                code: "NT_QUEUE_TIMEOUT",
                retryAfterSeconds: 1
              }, { status: 503 });
            }
            const body = JSON.parse(init.body);
            const leaseId = "lease-" + (++nextLease);
            leases.set(leaseId, body);
            return Response.json({ ok: true, leaseId, priority: body.priority });
          }
          if (parsed.pathname === "/release") {
            leases.delete(JSON.parse(init.body).leaseId);
            return Response.json({ ok: true });
          }
          if (parsed.pathname === "/renew") {
            return Response.json({ ok: true });
          }
          if (parsed.pathname === "/status") {
            return Response.json({
              ok: true,
              active: leases.size,
              activeBulk: [...leases.values()].filter((lease) => lease.priority >= 2).length,
              waiting: 0,
              limits: { active: 24, activeBulk: 8, waiting: 120 }
            });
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

test("gateway acquires and releases a shared request slot around a streamed response", async () => {
  const originalFetch = globalThis.fetch;
  const store = makeStore([]);
  globalThis.fetch = async () => new Response(new Uint8Array([9, 8, 7]), { status: 200 });

  try {
    const response = await worker.fetch(new Request("https://gateway.example/rest/v1/profiles", {
      headers: { apikey: "test-public-key", Authorization: "Bearer test-user-token" }
    }), { EGRESS_STORE: store }, makeContext());

    assert.equal(response.status, 200);
    assert.equal(store.leases.size, 1);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [9, 8, 7]);
    assert.equal(store.leases.size, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway returns a retryable busy response without contacting Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let upstreamCalls = 0;
  const store = makeStore([], null, { queueBusy: true });
  globalThis.fetch = async () => {
    upstreamCalls += 1;
    throw new Error("The upstream must not be called while admission is denied");
  };

  try {
    const response = await worker.fetch(new Request("https://gateway.example/rest/v1/rpc/action", {
      method: "POST",
      headers: {
        apikey: "test-public-key",
        Authorization: "Bearer test-user-token",
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action: "play" })
    }), { EGRESS_STORE: store }, makeContext());

    assert.equal(response.status, 503);
    assert.equal(response.headers.get("X-NostraTopus-Queue"), "busy");
    assert.equal(response.headers.get("Retry-After"), "1");
    assert.equal(upstreamCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway releases its slot when the Supabase upstream fails", async () => {
  const originalFetch = globalThis.fetch;
  const store = makeStore([]);
  globalThis.fetch = async () => {
    throw new Error("upstream failure");
  };

  try {
    const response = await worker.fetch(new Request("https://gateway.example/rest/v1/profiles"), {
      EGRESS_STORE: store
    }, makeContext());

    assert.equal(response.status, 502);
    assert.equal(store.leases.size, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway records failed auth attempts using only a masked source network", async () => {
  const originalFetch = globalThis.fetch;
  const store = makeStore([]);
  const ctx = makeContext();

  globalThis.fetch = async () => Response.json(
    { message: "Invalid login credentials" },
    { status: 400 }
  );

  try {
    const response = await worker.fetch(new Request("https://gateway.example/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.42",
        apikey: "test-public-key"
      },
      body: JSON.stringify({ email: "private@example.test", password: "not-stored" })
    }), { EGRESS_STORE: store }, ctx);

    assert.equal(response.status, 400);
    await response.text();
    await ctx.drain();

    assert.equal(store.securityRecords.length, 1);
    assert.deepEqual(store.securityRecords[0], {
      sourceKey: "203.0.113.0/24",
      service: "auth",
      route: "auth_token",
      category: "auth_failure",
      status: 400,
      method: "POST"
    });
    assert.equal(JSON.stringify(store.securityRecords[0]).includes("203.0.113.42"), false);
    assert.equal(JSON.stringify(store.securityRecords[0]).includes("private@example.test"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gateway answers CORS preflight for the admin security endpoint", async () => {
  const response = await worker.fetch(new Request("https://gateway.example/_nt/security?range=24h", {
    method: "OPTIONS",
    headers: {
      Origin: "https://ferdinandofiorentino93-svg.github.io",
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "apikey,authorization"
    }
  }), {}, makeContext());

  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
  assert.match(response.headers.get("Access-Control-Allow-Headers") || "", /apikey/i);
  assert.match(response.headers.get("Access-Control-Allow-Headers") || "", /authorization/i);
});
