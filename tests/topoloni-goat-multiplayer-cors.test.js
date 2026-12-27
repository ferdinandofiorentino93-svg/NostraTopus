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

const pageSource = await readFile(
  new URL("../src/TopoloniGoatPage.jsx", import.meta.url),
  "utf8"
);
const matchUiSource = await readFile(
  new URL("../src/TopoloniGoatMatchUI.jsx", import.meta.url),
  "utf8"
);

test("il polling multiplayer non sovrappone richieste né applica snapshot obsoleti", () => {
  assert.match(pageSource, /remoteSyncInFlightRef\.current\s*\|\|\s*remoteWritePendingRef\.current/);
  assert.match(pageSource, /incomingVersion\s*<\s*Number\(remoteVersionRef\.current\s*\|\|\s*0\)/);
  assert.match(pageSource, /if\(!active\|\|remoteSyncInFlightRef\.current\|\|remoteWritePendingRef\.current\)return/);
  assert.match(pageSource, /responseVersion\s*<\s*Number\(remoteVersionRef\.current\s*\|\|\s*0\)/);
});

test("l'orologio multiplayer avanza quando cambia il giocatore attivo", () => {
  assert.match(functionSource, /next\.activePlayerId\s*!==\s*state\.activePlayerId/);
  assert.match(functionSource, /turn_started_at:\s*startsNewClock\s*\?\s*now\s*:/);
});

test("attaccante e bersaglio si scelgono toccando le carte sul campo", () => {
  assert.match(matchUiSource, /setSelectedAttackerSlot\(index\)/);
  assert.match(matchUiSource, /if\s*\(canChooseTargets\)\s*\{/);
  assert.match(matchUiSource, /onAttack\?\.\(selectedAttackerSlot,\s*\{\s*type:\s*["']troop["']/);
  assert.match(matchUiSource, /is-attack-target/);
  assert.match(matchUiSource, /setSelectedAttackerSlot\(null\);\s*\},\s*\[gameState\?\.activePlayerId,\s*gameState\?\.turnNumber,\s*gameState\?\.phase\]/);
  assert.doesNotMatch(matchUiSource, /className=["']topoloni-goat-select-attacker["']/);
});

test("il Commander resta visibile anche quando è schierato sul campo", () => {
  assert.match(matchUiSource, /fieldPlayer\.commander\?\.card\s*\?/);
  assert.match(matchUiSource, /Schierato · slot/);
  assert.match(matchUiSource, /getTopoloniGoatCardOriginalUrl\(card, imageUrls\)/);
});
