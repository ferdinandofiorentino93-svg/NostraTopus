import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const functionSource = await readFile(
  new URL("../supabase/functions/topoloni-goat-multiplayer-action/index.ts", import.meta.url),
  "utf8"
);

test("la Edge Function multiplayer autorizza tutte le intestazioni usate dal client web", () => {
  const match = functionSource.match(/["']Access-Control-Allow-Headers["']\s*:\s*["']([^"']+)["']/i);
  assert.ok(match, "Access-Control-Allow-Headers deve essere configurato");

  const allowedHeaders = new Set(match[1].split(",").map(value => value.trim().toLowerCase()));
  for (const header of ["authorization", "x-client-info", "apikey", "content-type", "x-nostratopus-client"]) {
    assert.ok(allowedHeaders.has(header), `Header CORS non autorizzato: ${header}`);
  }
});

test("la Edge Function multiplayer accetta il preflight e limita i metodi applicativi a POST", () => {
  const methods = functionSource.match(/["']Access-Control-Allow-Methods["']\s*:\s*["']([^"']+)["']/i);
  assert.ok(methods);
  assert.deepEqual(new Set(methods[1].split(",").map(value => value.trim().toUpperCase())), new Set(["POST", "OPTIONS"]));
  assert.match(functionSource, /req\.method\s*===\s*["']OPTIONS["']/);
  assert.match(functionSource, /req\.method\s*!==\s*["']POST["']/);
});
