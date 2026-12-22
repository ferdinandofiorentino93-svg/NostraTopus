-- Move multiplayer state transitions behind the server-side Topoloni Goat engine.
alter table public.topoloni_goat_multiplayer_matches
  add column if not exists turn_started_at timestamptz;

-- Clients may no longer submit arbitrary game states through the legacy RPCs.
-- The Edge Function runs the shared game engine and writes the canonical state with CAS versioning.
revoke all on function public.start_topoloni_goat_multiplayer_match(uuid,jsonb) from public, anon, authenticated;
revoke all on function public.update_topoloni_goat_multiplayer_state(uuid,integer,jsonb) from public, anon, authenticated;
