import test from "node:test";
import assert from "node:assert/strict";
import { createEgressGatewayFetch } from "../src/lib/egressGatewayFetch.js";

const SUPABASE_ORIGIN = "https://fwnayovvcdqrxtlkpevf.supabase.co";
const GATEWAY_ORIGIN = "https://nostratopus-egress-monitor.ferdinandofiorentino93.workers.dev";

test("routes Supabase SDK API calls through the gateway and preserves their request data", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push({
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" ? null : await request.text()
    });
    return new Response("ok", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  const response = await fetchWithGateway(
    SUPABASE_ORIGIN + "/rest/v1/rpc/perform_game_action?select=*",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Test": "preserved" },
      body: JSON.stringify({ move: "advance" })
    }
  );

  assert.equal(response.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(new URL(calls[0].url).origin, GATEWAY_ORIGIN);
  assert.equal(new URL(calls[0].url).pathname, "/rest/v1/rpc/perform_game_action");
  assert.equal(new URL(calls[0].url).search, "?select=*");
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].headers.get("X-Test"), "preserved");
  assert.deepEqual(JSON.parse(calls[0].body), { move: "advance" });
});

test("does not proxy external requests or non-Supabase paths", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    calls.push(request.url);
    return new Response("direct", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  await fetchWithGateway("https://cdn.example.com/image.webp");
  await fetchWithGateway(SUPABASE_ORIGIN + "/custom/path");

  assert.deepEqual(calls, [
    "https://cdn.example.com/image.webp",
    SUPABASE_ORIGIN + "/custom/path"
  ]);
});

test("retries one gateway queue response without losing a mutation request body", async () => {
  const calls = [];
  const waits = [];
  const nativeFetch = async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    const body = await request.text();
    calls.push({ url: request.url, method: request.method, body });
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
    return new Response("accepted", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN, {
    retryDelay: async (seconds) => waits.push(seconds)
  });

  const response = await fetchWithGateway(
    SUPABASE_ORIGIN + "/rest/v1/rpc/settle_round",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roundId: "round-1" })
    }
  );

  assert.equal(response.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((call) => call.body), [
    JSON.stringify({ roundId: "round-1" }),
    JSON.stringify({ roundId: "round-1" })
  ]);
  assert.deepEqual(waits, [1]);
});

test("does not retry unrelated upstream 503 responses", async () => {
  let calls = 0;
  const fetchWithGateway = createEgressGatewayFetch(async (request) => {
    if (new URL(request.url).pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls += 1;
    return new Response("upstream unavailable", { status: 503 });
  }, SUPABASE_ORIGIN, GATEWAY_ORIGIN, {
    retryDelay: async () => assert.fail("Unexpected queue retry")
  });

  const response = await fetchWithGateway(SUPABASE_ORIGIN + "/rest/v1/profiles");
  assert.equal(response.status, 503);
  assert.equal(calls, 1);
});


test("fails open to the canonical Supabase origin if the gateway network is unavailable", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push(request.url);
    if (url.origin === GATEWAY_ORIGIN) {
      throw new TypeError("Gateway network unavailable");
    }
    return new Response("direct fallback", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  const response = await fetchWithGateway(SUPABASE_ORIGIN + "/rest/v1/profiles");
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    GATEWAY_ORIGIN + "/rest/v1/profiles",
    SUPABASE_ORIGIN + "/rest/v1/profiles"
  ]);
});


test("keeps Supabase Auth requests on the direct client connection", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    calls.push(request.url);
    return new Response("direct", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  const response = await fetchWithGateway(SUPABASE_ORIGIN + "/auth/v1/token?grant_type=password");
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    SUPABASE_ORIGIN + "/auth/v1/token?grant_type=password"
  ]);
});


test("bypasses an old gateway until it advertises the shared request governor", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    const url = new URL(request.url);
    calls.push(url.origin + url.pathname);
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, service: "nostratopus-egress-monitor" });
    }
    return new Response("direct", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  const response = await fetchWithGateway(SUPABASE_ORIGIN + "/rest/v1/profiles");
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    GATEWAY_ORIGIN + "/healthz",
    SUPABASE_ORIGIN + "/rest/v1/profiles"
  ]);
});

test("uses the gateway only when health confirms the governor is active", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    const url = new URL(request.url);
    calls.push(url.origin + url.pathname);
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    return new Response("proxied", { status: 200 });
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN);

  const response = await fetchWithGateway(SUPABASE_ORIGIN + "/rest/v1/profiles");
  assert.equal(response.status, 200);
  assert.deepEqual(calls, [
    GATEWAY_ORIGIN + "/healthz",
    GATEWAY_ORIGIN + "/rest/v1/profiles"
  ]);
});


test("does not bypass a prior queue-busy response if the one retry loses gateway connectivity", async () => {
  const calls = [];
  const nativeFetch = async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, requestGovernor: true });
    }
    calls.push(url.origin);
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
    throw new TypeError("Gateway failed during queue retry");
  };
  const fetchWithGateway = createEgressGatewayFetch(nativeFetch, SUPABASE_ORIGIN, GATEWAY_ORIGIN, {
    retryDelay: async () => undefined
  });

  await assert.rejects(
    () => fetchWithGateway(SUPABASE_ORIGIN + "/rest/v1/rpc/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "play" })
    }),
    /Gateway failed during queue retry/
  );
  assert.deepEqual(calls, [GATEWAY_ORIGIN, GATEWAY_ORIGIN]);
});
