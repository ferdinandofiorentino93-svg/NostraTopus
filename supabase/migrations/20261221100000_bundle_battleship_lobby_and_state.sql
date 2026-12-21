-- Bundle the Battleship lobby and selected game snapshot into one API call.
-- This is SECURITY INVOKER: the existing authenticated wrappers continue to
-- enforce their current player and game-access checks.
create or replace function public.get_battleship_lobby_bundle(
  p_fallback_game_id uuid default null
)
returns jsonb
language plpgsql
set search_path = pg_catalog
as $function$
declare
  v_lobby jsonb;
  v_game_id uuid;
  v_game jsonb := null;
begin
  v_lobby := public.get_battleship_lobby();
  v_game_id := coalesce(
    nullif(v_lobby ->> 'current_game_id', '')::uuid,
    p_fallback_game_id
  );

  if v_game_id is not null then
    v_game := public.get_battleship_game_state(v_game_id);
  end if;

  return jsonb_build_object(
    'lobby', coalesce(v_lobby, '{}'::jsonb),
    'game', v_game
  );
end;
$function$;

revoke all on function public.get_battleship_lobby_bundle(uuid) from public, anon;
grant execute on function public.get_battleship_lobby_bundle(uuid) to authenticated;

comment on function public.get_battleship_lobby_bundle(uuid) is
  'Returns the authenticated caller Battleship lobby and current/fallback game state in a single request; delegates authorization to existing public RPC wrappers.';
