-- Allow either developer to concede regardless of whose turn it is.
-- Ordinary game actions remain restricted to the active player / battle priority holder.
create or replace function public.update_topoloni_goat_multiplayer_state(
  p_match_id uuid,
  p_expected_version integer,
  p_game_state jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_actor_player_id text;
  v_actor_user_id uuid;
  v_next_version integer;
  v_next_status text;
  v_is_resignation boolean;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then
    raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501';
  end if;
  select * into v_match
    from public.topoloni_goat_multiplayer_matches
    where id = p_match_id
      and (host_user_id = v_user_id or guest_user_id = v_user_id)
    for update;
  if not found or v_match.status <> 'active' then
    raise exception 'La partita non è attiva.';
  end if;
  if v_match.version <> p_expected_version then
    raise exception 'La partita è stata aggiornata dall’avversario. Sincronizzo lo stato più recente.' using errcode = '40001';
  end if;

  v_actor_player_id := coalesce(
    v_match.game_state#>>'{pendingRuleResolution,playerId}',
    v_match.game_state#>>'{battle,priorityPlayerId}',
    case when v_match.game_state->>'phase' = 'mulligan'
      then v_match.game_state#>>'{mulligan,playerId}'
      else v_match.game_state->>'activePlayerId'
    end
  );
  v_actor_user_id := case
    when v_actor_player_id = 'mp-host' then v_match.host_user_id
    when v_actor_player_id = 'mp-guest' then v_match.guest_user_id
    else null
  end;
  v_is_resignation := p_game_state->>'status' = 'finished'
    and p_game_state->>'finishReason' = 'surrender';

  if v_actor_user_id is distinct from v_user_id and not v_is_resignation then
    raise exception 'Non è il tuo turno o non hai la priorità per agire.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_game_state) <> 'object'
    or jsonb_typeof(p_game_state->'players') <> 'array'
    or jsonb_array_length(p_game_state->'players') <> 2
    or p_game_state#>>'{players,0,id}' <> 'mp-host'
    or p_game_state#>>'{players,1,id}' <> 'mp-guest'
    or p_game_state->>'activePlayerId' not in ('mp-host','mp-guest')
    or p_game_state->>'status' not in ('active','finished') then
    raise exception 'Stato aggiornato della partita non valido.';
  end if;
  v_next_status := case when p_game_state->>'status' = 'finished' then 'finished' else 'active' end;
  v_next_version := v_match.version + 1;
  update public.topoloni_goat_multiplayer_matches
    set game_state = p_game_state,
        status = v_next_status,
        version = v_next_version,
        updated_at = pg_catalog.now(),
        completed_at = case when v_next_status = 'finished' then pg_catalog.now() else null end
    where id = p_match_id;
  return v_next_version;
end;
$function$;