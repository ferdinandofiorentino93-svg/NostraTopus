import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const IMAGE_WORKER_URL = "https://images.example";
const EGRESS_GATEWAY_URL = "https://nostratopus-egress-monitor.ferdinandofiorentino93.workers.dev";
const SUPABASE_ORIGIN = "https://fwnayovvcdqrxtlkpevf.supabase.co";

function makeToken(exp = Math.floor(Date.now() / 1000) + 3600) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ exp })}.signature`;
}

function makeRequest(method = "GET") {
  const token = makeToken();
  return new Request(
    IMAGE_WORKER_URL + "/storage/v1/object/sign/collectible-cards/medium/cmp/17-card.webp?token=" + encodeURIComponent(token),
    { method, headers: { Accept: "image/avif,image/webp,*/*" } }
  );
}

function makeEnv(gatewayUrl = EGRESS_GATEWAY_URL) {
  return {
    SUPABASE_URL: SUPABASE_ORIGIN,
    EGRESS_GATEWAY_URL: gatewayUrl
  };
}

test("image cache misses use the shared gateway and preserve the signed path", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push(request);
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { "Content-Type": "image/webp" }
    });
  };

  try {
    const response = await worker.fetch(makeRequest("GET"), makeEnv());
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0].url).origin, EGRESS_GATEWAY_URL);
    assert.equal(new URL(calls[0].url).pathname, "/storage/v1/object/sign/collectible-cards/medium/cmp/17-card.webp");
    assert.ok(new URL(calls[0].url).searchParams.has("token"));
    assert.equal(calls[0].headers.get("Accept"), "image/avif,image/webp,*/*");
    assert.match(response.headers.get("Cache-Control"), /public/);
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image cache retries a gateway queue response once and never bypasses saturation", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push(request);
    if (calls.length === 1) {
      return new Response(JSON.stringify({ ok: false, code: "NT_QUEUE_TIMEOUT" }), {
        status: 503,
        headers: {
          "Content-Type": "application/json",
          "X-NostraTopus-Queue": "busy",
          "Retry-After": "1"
        }
      });
    }
    return new Response(new Uint8Array([4, 5, 6]), {
      status: 200,
      headers: { "Content-Type": "image/webp" }
    });
  };

  try {
    const response = await worker.fetch(makeRequest("GET"), makeEnv());
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((request) => new URL(request.url).origin === EGRESS_GATEWAY_URL));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image cache falls back to direct Storage only if the gateway cannot be reached", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push(request);
    if (calls.length === 1) throw new Error("Gateway network failure");
    return new Response(new Uint8Array([7, 8, 9]), {
      status: 200,
      headers: { "Content-Type": "image/webp" }
    });
  };

  try {
    const response = await worker.fetch(makeRequest("GET"), makeEnv());
    assert.equal(response.status, 200);
    assert.equal(calls.length, 2);
    assert.equal(new URL(calls[0].url).origin, EGRESS_GATEWAY_URL);
    assert.equal(new URL(calls[1].url).origin, SUPABASE_ORIGIN);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("image cache uses direct Storage while the shared governor is not advertised", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, service: "nostratopus-egress-monitor" });
    }
    calls.push(request);
    return new Response(new Uint8Array([1, 1, 1]), {
      status: 200,
      headers: { "Content-Type": "image/webp" }
    });
  };

  try {
    const oldGateway = "https://old-egress.example";
    const response = await worker.fetch(makeRequest("GET"), makeEnv(oldGateway));
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(new URL(calls[0].url).origin, SUPABASE_ORIGIN);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
