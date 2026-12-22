-- Keep Topoloni Goat multiplayer hands private at the database boundary.
-- Clients receive only opaque instance IDs for the opponent's hand.
create or replace function public.topoloni_goat_multiplayer_private_view(p_game_state jsonb,p_viewer_player_id text)
returns jsonb language plpgsql immutable set search_path = ''
as $function$
declare
  v_state jsonb:=p_game_state; v_players jsonb:='[]'::jsonb; v_player jsonb; v_card jsonb;
  v_safe_hand jsonb; v_log jsonb:='[]'::jsonb; v_entry jsonb;
begin
  if p_game_state is null then return null; end if;
  for v_player in select value from jsonb_array_elements(coalesce(p_game_state->'players','[]'::jsonb)) loop
    if v_player->>'id' is distinct from p_viewer_player_id then
      v_safe_hand:='[]'::jsonb;
      for v_card in select value from jsonb_array_elements(coalesce(v_player->'hand','[]'::jsonb)) loop
        v_safe_hand:=v_safe_hand||jsonb_build_array(jsonb_build_object('instanceId',v_card->>'instanceId','hidden',true,'name','Carta coperta'));
      end loop;
      v_player:=jsonb_set(v_player,'{hand}',v_safe_hand,true);
    end if;
    v_players:=v_players||jsonb_build_array(v_player);
  end loop;
  v_state:=jsonb_set(v_state,'{players}',v_players,true);
  for v_entry in select value from jsonb_array_elements(coalesce(v_state->'log','[]'::jsonb)) loop
    v_log:=v_log||jsonb_build_array(v_entry-'cards');
  end loop;
  return jsonb_set(v_state,'{log}',v_log,true);
end;
$function$;
revoke all on function public.topoloni_goat_multiplayer_private_view(jsonb,text) from public,anon,authenticated;

create or replace function public.get_topoloni_goat_multiplayer_match(p_match_id uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare v_user_id uuid:=auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
v_host_username text; v_guest_username text; v_viewer_player_id text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode='42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id=p_match_id and (host_user_id=v_user_id or guest_user_id=v_user_id);
  if not found then raise exception 'Stanza non trovata o non accessibile.'; end if;
  select p.username into v_host_username from public.profiles p where p.id=v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id=v_match.guest_user_id; end if;
  v_viewer_player_id:=case when v_match.host_user_id=v_user_id then 'mp-host' else 'mp-guest' end;
  return jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,
  'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,
  'game_state',public.topoloni_goat_multiplayer_private_view(v_match.game_state,v_viewer_player_id),'version',v_match.version,
  'host_username',v_host_username,'guest_username',v_guest_username,'viewer_role',case when v_match.host_user_id=v_user_id then 'host' else 'guest' end);
end;
$function$;

create or replace function public.get_my_topoloni_goat_multiplayer_match()
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare v_user_id uuid:=auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
v_host_username text; v_guest_username text; v_viewer_player_id text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode='42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where (host_user_id=v_user_id or guest_user_id=v_user_id)
  and status in ('lobby','active','finished') order by updated_at desc limit 1;
  if not found then return null; end if;
  select p.username into v_host_username from public.profiles p where p.id=v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id=v_match.guest_user_id; end if;
  v_viewer_player_id:=case when v_match.host_user_id=v_user_id then 'mp-host' else 'mp-guest' end;
  return jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,
  'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,
  'game_state',public.topoloni_goat_multiplayer_private_view(v_match.game_state,v_viewer_player_id),'version',v_match.version,
  'host_username',v_host_username,'guest_username',v_guest_username,'viewer_role',case when v_match.host_user_id=v_user_id then 'host' else 'guest' end);
end;
$function$;

drop function if exists public.start_topoloni_goat_multiplayer_match(uuid,jsonb);
create function public.start_topoloni_goat_multiplayer_match(p_match_id uuid,p_game_state jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_version integer; v_player jsonb; v_players jsonb:='[]'::jsonb;
  v_all_cards jsonb; v_shuffled jsonb; v_hand jsonb; v_deck jsonb; v_game_state jsonb;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode='42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id=p_match_id for update;
  if not found or v_match.host_user_id<>v_user_id then raise exception 'Solo chi ha creato la stanza può avviare la partita.' using errcode='42501'; end if;
  if v_match.status<>'lobby' or v_match.guest_user_id is null or v_match.guest_deck_id is null then raise exception 'Attendi che il secondo sviluppatore scelga il proprio mazzo.'; end if;
  if jsonb_typeof(p_game_state)<>'object' or jsonb_typeof(p_game_state->'players')<>'array' or jsonb_array_length(p_game_state->'players')<>2
  or p_game_state#>>'{players,0,id}'<>'mp-host' or p_game_state#>>'{players,1,id}'<>'mp-guest'
  or p_game_state->>'activePlayerId' not in ('mp-host','mp-guest') or p_game_state->>'status'<>'active' then raise exception 'Stato iniziale della partita non valido.'; end if;
  -- Re-shuffle hand+deck on the database; the host's client-side seed hands are discarded.
  for v_player in select value from jsonb_array_elements(p_game_state->'players') loop
    v_all_cards:=coalesce(v_player->'hand','[]'::jsonb)||coalesce(v_player->'deck','[]'::jsonb);
    select coalesce(jsonb_agg(value order by pg_catalog.random()),'[]'::jsonb) into v_shuffled from jsonb_array_elements(v_all_cards);
    select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into v_hand from jsonb_array_elements(v_shuffled) with ordinality as shuffled(value,ord) where ord<=4;
    select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into v_deck from jsonb_array_elements(v_shuffled) with ordinality as shuffled(value,ord) where ord>4;
    v_player:=jsonb_set(jsonb_set(v_player,'{hand}',v_hand,true),'{deck}',v_deck,true);
    v_players:=v_players||jsonb_build_array(v_player);
  end loop;
  v_game_state:=jsonb_set(p_game_state,'{players}',v_players,true);
  v_version:=v_match.version+1;
  update public.topoloni_goat_multiplayer_matches set status='active',game_state=v_game_state,version=v_version,started_at=pg_catalog.now(),updated_at=pg_catalog.now() where id=p_match_id;
  return jsonb_build_object('version',v_version,'game_state',public.topoloni_goat_multiplayer_private_view(v_game_state,'mp-host'));
end;
$function$;
revoke all on function public.start_topoloni_goat_multiplayer_match(uuid,jsonb) from public,anon;
grant execute on function public.start_topoloni_goat_multiplayer_match(uuid,jsonb) to authenticated;

create or replace function public.update_topoloni_goat_multiplayer_state(p_match_id uuid,p_expected_version integer,p_game_state jsonb)
returns integer language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_actor_player_id text; v_actor_user_id uuid; v_next_version integer; v_next_status text;
  v_is_resignation boolean; v_viewer_player_id text; v_opponent_player_id text; v_opponent_index integer;
  v_old_hand jsonb; v_submitted_hand jsonb; v_merged_hand jsonb:='[]'::jsonb;
  v_instance_id text; v_found boolean; v_new_state jsonb:=p_game_state;
  v_players jsonb; v_player jsonb; v_graveyard jsonb; v_new_graveyard jsonb; v_zone_card jsonb; v_card jsonb;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode='42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id=p_match_id and (host_user_id=v_user_id or guest_user_id=v_user_id) for update;
  if not found or v_match.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if v_match.version<>p_expected_version then raise exception 'La partita è stata aggiornata dall’avversario. Sincronizzo lo stato più recente.' using errcode='40001'; end if;
  v_viewer_player_id:=case when v_match.host_user_id=v_user_id then 'mp-host' else 'mp-guest' end;
  v_opponent_player_id:=case when v_viewer_player_id='mp-host' then 'mp-guest' else 'mp-host' end;
  v_opponent_index:=case when v_opponent_player_id='mp-host' then 0 else 1 end;
  v_actor_player_id:=coalesce(v_match.game_state#>>'{pendingRuleResolution,playerId}',v_match.game_state#>>'{battle,priorityPlayerId}',
    case when v_match.game_state->>'phase'='mulligan' then v_match.game_state#>>'{mulligan,playerId}' else v_match.game_state->>'activePlayerId' end);
  v_actor_user_id:=case when v_actor_player_id='mp-host' then v_match.host_user_id when v_actor_player_id='mp-guest' then v_match.guest_user_id else null end;
  v_is_resignation:=p_game_state->>'status'='finished' and p_game_state->>'finishReason'='surrender';
  if v_actor_user_id is distinct from v_user_id and not v_is_resignation then raise exception 'Non è il tuo turno o non hai la priorità per agire.' using errcode='42501'; end if;
  if jsonb_typeof(p_game_state)<>'object' or jsonb_typeof(p_game_state->'players')<>'array' or jsonb_array_length(p_game_state->'players')<>2
  or p_game_state#>>'{players,0,id}'<>'mp-host' or p_game_state#>>'{players,1,id}'<>'mp-guest'
  or p_game_state->>'activePlayerId' not in ('mp-host','mp-guest') or p_game_state->>'status' not in ('active','finished') then raise exception 'Stato aggiornato della partita non valido.'; end if;

  v_old_hand:=coalesce(v_match.game_state#>array['players',v_opponent_index::text,'hand'],'[]'::jsonb);
  v_submitted_hand:=coalesce(p_game_state#>array['players',v_opponent_index::text,'hand'],'[]'::jsonb);
  for v_card in select value from jsonb_array_elements(v_old_hand) loop
    v_instance_id:=v_card->>'instanceId';
    v_found:=exists(select 1 from jsonb_array_elements(v_submitted_hand) s(value) where s.value->>'instanceId'=v_instance_id);
    if v_found then v_merged_hand:=v_merged_hand||jsonb_build_array(v_card); end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(v_submitted_hand) s(value)
    where not exists(select 1 from jsonb_array_elements(v_old_hand) o(value) where o.value->>'instanceId'=s.value->>'instanceId')) then
    raise exception 'Non puoi modificare direttamente la mano coperta dell’avversario.' using errcode='42501';
  end if;

  v_graveyard:=coalesce(p_game_state#>array['players',v_opponent_index::text,'graveyard'],'[]'::jsonb);
  v_new_graveyard:='[]'::jsonb;
  for v_zone_card in select value from jsonb_array_elements(v_graveyard) loop
    v_found:=false;
    for v_card in select value from jsonb_array_elements(v_old_hand) loop
      if v_zone_card->>'instanceId'=v_card->>'instanceId' then
        v_new_graveyard:=v_new_graveyard||jsonb_build_array(v_card); v_found:=true; exit;
      end if;
    end loop;
    if not v_found then v_new_graveyard:=v_new_graveyard||jsonb_build_array(v_zone_card); end if;
  end loop;
  v_new_state:=jsonb_set(v_new_state,array['players',v_opponent_index::text,'graveyard'],v_new_graveyard,true);
  v_players:=v_new_state->'players'; v_player:=v_players->v_opponent_index;
  v_player:=jsonb_set(v_player,'{hand}',v_merged_hand,true);
  v_players:=jsonb_set(v_players,array[v_opponent_index::text],v_player,true);
  v_new_state:=jsonb_set(v_new_state,'{players}',v_players,true);

  v_next_status:=case when v_new_state->>'status'='finished' then 'finished' else 'active' end;
  v_next_version:=v_match.version+1;
  update public.topoloni_goat_multiplayer_matches set game_state=v_new_state,status=v_next_status,version=v_next_version,
  updated_at=pg_catalog.now(),completed_at=case when v_next_status='finished' then pg_catalog.now() else null end where id=p_match_id;
  return v_next_version;
end;
$function$;

revoke select on public.topoloni_goat_multiplayer_matches from authenticated,anon;
drop policy if exists "Authorized Goat developers can read their multiplayer matches" on public.topoloni_goat_multiplayer_matches;
do $publication$
begin
  if exists(select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='topoloni_goat_multiplayer_matches') then
    alter publication supabase_realtime drop table public.topoloni_goat_multiplayer_matches;
  end if;
end;
$publication$;
