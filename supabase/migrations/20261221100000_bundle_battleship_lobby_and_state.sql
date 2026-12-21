-- Bundle the Battleship lobby and game state into one API call.
-- Hashes let the client keep stable snapshots and avoid retransferring unchanged JSON.
-- This function is SECURITY INVOKER; existing RPCs retain all player/game checks.
create or replace function public.get_battleship_lobby_bundle(
  p_fallback_game_id uuid default null,
  p_last_lobby_hash text default null,
  p_last_game_hash text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $function$
declare
  v_lobby jsonb;
  v_game_id uuid;
  v_game jsonb := null;
  v_lobby_hash text;
  v_game_hash text;
begin
  v_lobby := public.get_battleship_lobby();
  v_game_id := coalesce(
    nullif(v_lobby ->> 'current_game_id', '')::uuid,
    p_fallback_game_id
  );

  if v_game_id is not null then
    v_game := public.get_battleship_game_state(v_game_id);
  end if;

  v_lobby_hash := case
    when v_lobby is null then null
    else md5(v_lobby::text)
  end;
  v_game_hash := case
    when v_game is null then null
    else md5(v_game::text)
  end;

  return jsonb_build_object(
    'lobby_changed', v_lobby_hash is distinct from p_last_lobby_hash,
    'lobby_hash', v_lobby_hash,
    'lobby', case
      when v_lobby_hash is distinct from p_last_lobby_hash then v_lobby
      else null
    end,
    'game_changed', v_game_hash is distinct from p_last_game_hash,
    'game_hash', v_game_hash,
    'game', case
      when v_game_hash is distinct from p_last_game_hash then v_game
      else null
    end
  );
end;
$function$;

revoke all on function public.get_battleship_lobby_bundle(uuid, text, text) from public, anon;
grant execute on function public.get_battleship_lobby_bundle(uuid, text, text) to authenticated;

comment on function public.get_battleship_lobby_bundle(uuid, text, text) is
  'Returns the authenticated caller Battleship lobby/game snapshots only when their JSON hashes change; delegates authorization to existing public RPC wrappers.';
