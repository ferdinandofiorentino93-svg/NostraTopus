import test from "node:test";
import assert from "node:assert/strict";
import { createRequestCoalescer } from "../src/lib/requestCoalescer.js";

const REST_URL = "https://fwnayovvcdqrxtlkpevf.supabase.co/rest/v1/profiles?select=id";

test("identical in-flight REST reads share one network request and get independent responses", async () => {
  let calls = 0;
  let releaseFetch;
  const gate = new Promise((resolve) => { releaseFetch = resolve; });
  const coalescedFetch = createRequestCoalescer(async () => {
    calls += 1;
    await gate;
    return new Response(JSON.stringify([{ id: "profile-1" }]), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    });
  });

  const first = coalescedFetch(REST_URL, {
    headers: { Authorization: "Bearer user-a", apikey: "public-key" }
  });
  const second = coalescedFetch(REST_URL, {
    headers: { Authorization: "Bearer user-a", apikey: "public-key" }
  });

  await Promise.resolve();
  releaseFetch();
  const [firstResponse, secondResponse] = await Promise.all([first, second]);

  assert.equal(calls, 1);
  assert.deepEqual(await firstResponse.json(), [{ id: "profile-1" }]);
  assert.deepEqual(await secondResponse.json(), [{ id: "profile-1" }]);
});

test("different authorization headers never share a response", async () => {
  const calls = [];
  const coalescedFetch = createRequestCoalescer(async (request) => {
    calls.push(request.headers.get("Authorization"));
    return new Response(request.headers.get("Authorization"), { status: 200 });
  });

  const [first, second] = await Promise.all([
    coalescedFetch(REST_URL, { headers: { Authorization: "Bearer user-a" } }),
    coalescedFetch(REST_URL, { headers: { Authorization: "Bearer user-b" } })
  ]);

  assert.equal(calls.length, 2);
  assert.equal(await first.text(), "Bearer user-a");
  assert.equal(await second.text(), "Bearer user-b");
});

test("writes and non-REST reads are never coalesced", async () => {
  let calls = 0;
  const coalescedFetch = createRequestCoalescer(async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response("ok", { status: 200 });
  });

  await Promise.all([
    coalescedFetch("https://fwnayovvcdqrxtlkpevf.supabase.co/rest/v1/rpc/mutate", { method: "POST", body: "{}" }),
    coalescedFetch("https://fwnayovvcdqrxtlkpevf.supabase.co/rest/v1/rpc/mutate", { method: "POST", body: "{}" }),
    coalescedFetch("https://fwnayovvcdqrxtlkpevf.supabase.co/functions/v1/read", { method: "GET" }),
    coalescedFetch("https://fwnayovvcdqrxtlkpevf.supabase.co/functions/v1/read", { method: "GET" })
  ]);

  assert.equal(calls, 4);
});

test("completed REST responses are not cached", async () => {
  let calls = 0;
  const coalescedFetch = createRequestCoalescer(async () => {
    calls += 1;
    return new Response(String(calls), { status: 200 });
  });

  const first = await coalescedFetch(REST_URL);
  const second = await coalescedFetch(REST_URL);
  assert.equal(await first.text(), "1");
  assert.equal(await second.text(), "2");
  assert.equal(calls, 2);
});
