import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const source = path => readFileSync(new URL(path, import.meta.url), "utf8");

const appSource = source("../src/App.jsx");
const pageSource = source("../src/TopoloniGoatPage.jsx");
const lobbySource = source("../src/TopoloniGoatMultiplayerLobby.jsx");
const multiplayerEdgeSource = source("../supabase/functions/topoloni-goat-multiplayer-action/index.ts");
const launchMigration = source("../supabase/migrations/20261231230000_public_topoloni_goat_limits_and_bug_reports.sql");

test("Topoloni Goat is available to every signed-in NostraTopus profile", () => {
  assert.match(appSource, /const canAccessTopoloniGoat = profile => Boolean\(profile\?\.id\);/);
  assert.match(pageSource, /ARENA APERTA · TUTTI I GIOCATORI/);
  assert.match(pageSource, /view==="multiplayer"\?"active"/);
});

test("testing-only UI and the local pass-and-play testing mode are removed", () => {
  for (const token of [
    "testingMode",
    "testingAllowed",
    "TEST_CARD_LIMIT",
    "can_use_topoloni_goat_testing",
    "startLocalMatch",
    "Modalità Testing",
    "view===\"ranked\""
  ]) {
    assert.equal(pageSource.includes(token), false, "Unexpected testing-only path: " + token);
  }
  assert.equal(multiplayerEdgeSource.includes("can_use_topoloni_goat_testing"), false);
  assert.match(launchMigration, /if p_testing_mode then\s+raise exception 'La Modalità Testing è stata rimossa/s);
  assert.match(launchMigration, /from public\.get_topoloni_goat_owned_cards\(\) owned\s+where owned\.quantity > 0/s);
});

test("Single Player starts reserve one daily match on the server", () => {
  assert.match(pageSource, /p_mode:"singleplayer",\s*p_match_id:null,\s*p_request_id:quotaRequestId/);
  assert.match(pageSource, /humanOwnedById\.get\(String\(humanDeck\.commander_card_id/);
  assert.match(pageSource, /humanOwnedById\.get\(id\)\|\|0\) < quantity/);
  assert.match(pageSource, /dailyUsage\?\.singleplayer_used\?\?0\}\/5/);
  assert.match(pageSource, /dailyUsage\?\.singleplayer_remaining\?\?5\)<=0/);
  assert.match(launchMigration, /v_reservation_key := p_request_id/);
  assert.match(launchMigration, /p_request_id uuid default null/);
  assert.match(launchMigration, /singleplayer_used = singleplayer_used \+ 1/);
});

test("Multiplayer daily reservation atomically counts both participants", () => {
  assert.match(multiplayerEdgeSource, /reserve_topoloni_goat_daily_match/);
  assert.match(multiplayerEdgeSource, /p_mode: "multiplayer",\s*p_match_id: matchId/);
  assert.match(multiplayerEdgeSource, /user_collectible_cards/);
  assert.match(multiplayerEdgeSource, /hasOwnedDeck/);
  assert.match(multiplayerEdgeSource, /total === 20 && troops === 12 && spells === 5 && events === 3/);
  assert.match(lobbySource, /dailyUsage\?\.multiplayer_remaining/);
  assert.match(launchMigration, /array_agg\(distinct users\.user_id order by users\.user_id\)/);
  assert.match(launchMigration, /foreach v_player_id in array v_players loop/);
  assert.match(launchMigration, /v_reservation_key := p_match_id/);
  assert.match(launchMigration, /multiplayer_used = multiplayer_used \+ 1/);
  assert.match(launchMigration, /v_used, 0\) >= 5/);
});

test("Daily counters reset using the Europe/Rome calendar day", () => {
  assert.match(launchMigration, /clock_timestamp\(\) at time zone 'Europe\/Rome'/);
  assert.match(launchMigration, /'timezone', 'Europe\/Rome'/);
  assert.match(pageSource, /reset a mezzanotte \(ora italiana\)/);
});

test("Bug reports are categorized, privately stored, and tagged with game context", () => {
  assert.match(pageSource, /submit_topoloni_goat_bug_report/);
  assert.match(pageSource, /bugReportCategory/);
  assert.match(pageSource, /bugReportDescription/);
  assert.match(pageSource, /p_game_mode:gameMode/);
  assert.match(pageSource, /p_game_phase:gamePhase/);
  assert.match(launchMigration, /create table if not exists public\.topoloni_goat_bug_reports/);
  assert.match(launchMigration, /user_id = \(select auth\.uid\(\)\)/);
  assert.match(launchMigration, /create or replace function public\.submit_topoloni_goat_bug_report/);
});
