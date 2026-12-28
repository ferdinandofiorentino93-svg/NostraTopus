-- Topoloni Goat stays private until the explicit public launch.
alter table public.topoloni_goat_multiplayer_matches
  alter column ranked_enabled set default false;
update public.topoloni_goat_multiplayer_matches
   set ranked_enabled = false
 where ranked_processed_at is null;

create or replace function public.topoloni_goat_ranked_enabled()
returns boolean language sql stable set search_path = ''
as $function$
  select false;
$function$;
revoke all on function public.topoloni_goat_ranked_enabled() from public, anon, authenticated;

create or replace function public.create_topoloni_goat_multiplayer_match(p_deck_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_deck public.topoloni_goat_decks%rowtype;
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_code text;
  v_username text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Devi accedere per creare una stanza.' using errcode = '42501'; end if;
  insert into public.topoloni_goat_ranked_players(user_id)
  values (v_user_id) on conflict (user_id) do nothing;
  select * into v_deck from public.topoloni_goat_decks where id = p_deck_id and owner_user_id = v_user_id;
  if not found then raise exception 'Scegli un mazzo salvato nel tuo account.'; end if;
  if exists (select 1 from public.topoloni_goat_multiplayer_matches m where m.status in ('lobby','active') and (m.host_user_id = v_user_id or m.guest_user_id = v_user_id)) then
    raise exception 'Hai già una stanza o una partita multiplayer in corso.';
  end if;
  select p.username into v_username from public.profiles p where p.id = v_user_id;
  v_code := upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.topoloni_goat_multiplayer_matches(invite_code, host_user_id, host_deck_id) values (v_code, v_user_id, p_deck_id) returning * into v_match;
  return pg_catalog.jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,'game_state',v_match.game_state,'version',v_match.version,'host_username',v_username,'guest_username',null,'viewer_role','host');
end;
$function$;

create or replace function public.join_topoloni_goat_multiplayer_match(p_invite_code text,p_deck_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_deck public.topoloni_goat_decks%rowtype;
  v_host_username text;
  v_guest_username text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Devi accedere per entrare in una stanza.' using errcode = '42501'; end if;
  insert into public.topoloni_goat_ranked_players(user_id)
  values (v_user_id) on conflict (user_id) do nothing;
  select * into v_deck from public.topoloni_goat_decks where id = p_deck_id and owner_user_id = v_user_id;
  if not found then raise exception 'Scegli un mazzo salvato nel tuo account.'; end if;
  if exists (select 1 from public.topoloni_goat_multiplayer_matches m where m.status in ('lobby','active') and (m.host_user_id = v_user_id or m.guest_user_id = v_user_id)) then
    raise exception 'Hai già una stanza o una partita multiplayer in corso.';
  end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where invite_code = upper(btrim(coalesce(p_invite_code,''))) and status = 'lobby' and guest_user_id is null for update;
  if not found then raise exception 'Codice non valido: la stanza non esiste o è già occupata.'; end if;
  if v_match.host_user_id = v_user_id then raise exception 'Non puoi entrare nella tua stessa stanza.'; end if;
  update public.topoloni_goat_multiplayer_matches set guest_user_id = v_user_id, guest_deck_id = p_deck_id, updated_at = pg_catalog.now() where id = v_match.id returning * into v_match;
  select p.username into v_host_username from public.profiles p where p.id = v_match.host_user_id;
  select p.username into v_guest_username from public.profiles p where p.id = v_user_id;
  return pg_catalog.jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,'game_state',v_match.game_state,'version',v_match.version,'host_username',v_host_username,'guest_username',v_guest_username,'viewer_role','guest');
end;
$function$;

create or replace function public.get_topoloni_goat_multiplayer_setup(p_match_id uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_deck jsonb;
  v_guest_deck jsonb;
  v_host_username text;
  v_guest_username text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Devi accedere.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id) and status = 'lobby' and guest_user_id is not null;
  if not found then raise exception 'La stanza non è pronta per iniziare.'; end if;
  select pg_catalog.to_jsonb(d) into v_host_deck from public.topoloni_goat_decks d where d.id = v_match.host_deck_id and d.owner_user_id = v_match.host_user_id;
  select pg_catalog.to_jsonb(d) into v_guest_deck from public.topoloni_goat_decks d where d.id = v_match.guest_deck_id and d.owner_user_id = v_match.guest_user_id;
  if v_host_deck is null or v_guest_deck is null then raise exception 'Uno dei mazzi non è più disponibile.'; end if;
  select p.username into v_host_username from public.profiles p where p.id = v_match.host_user_id;
  select p.username into v_guest_username from public.profiles p where p.id = v_match.guest_user_id;
  return pg_catalog.jsonb_build_object('host_deck',v_host_deck,'guest_deck',v_guest_deck,'host_username',v_host_username,'guest_username',v_guest_username);
end;
$function$;

create or replace function public.get_topoloni_goat_multiplayer_match(p_match_id uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_username text;
  v_guest_username text;
  v_viewer_player_id text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id);
  if not found then raise exception 'Stanza non trovata o non accessibile.'; end if;
  select p.username into v_host_username from public.profiles p where p.id = v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id = v_match.guest_user_id; end if;
  v_viewer_player_id := case when v_match.host_user_id = v_user_id then 'mp-host' else 'mp-guest' end;
  return pg_catalog.jsonb_build_object(
    'id', v_match.id, 'invite_code', v_match.invite_code, 'status', v_match.status,
    'host_user_id', v_match.host_user_id, 'guest_user_id', v_match.guest_user_id,
    'host_deck_id', v_match.host_deck_id, 'guest_deck_id', v_match.guest_deck_id,
    'game_state', public.topoloni_goat_multiplayer_private_view(v_match.game_state, v_viewer_player_id),
    'version', v_match.version, 'host_username', v_host_username, 'guest_username', v_guest_username,
    'viewer_role', case when v_match.host_user_id = v_user_id then 'host' else 'guest' end
  );
end;
$function$;

create or replace function public.get_my_topoloni_goat_multiplayer_match()
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_username text;
  v_guest_username text;
  v_viewer_player_id text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches
    where (host_user_id = v_user_id or guest_user_id = v_user_id)
      and status in ('lobby','active','finished')
    order by updated_at desc limit 1;
  if not found then return null; end if;
  select p.username into v_host_username from public.profiles p where p.id = v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id = v_match.guest_user_id; end if;
  v_viewer_player_id := case when v_match.host_user_id = v_user_id then 'mp-host' else 'mp-guest' end;
  return pg_catalog.jsonb_build_object(
    'id', v_match.id, 'invite_code', v_match.invite_code, 'status', v_match.status,
    'host_user_id', v_match.host_user_id, 'guest_user_id', v_match.guest_user_id,
    'host_deck_id', v_match.host_deck_id, 'guest_deck_id', v_match.guest_deck_id,
    'game_state', public.topoloni_goat_multiplayer_private_view(v_match.game_state, v_viewer_player_id),
    'version', v_match.version, 'host_username', v_host_username, 'guest_username', v_guest_username,
    'viewer_role', case when v_match.host_user_id = v_user_id then 'host' else 'guest' end
  );
end;
$function$;

create or replace function public.get_topoloni_goat_multiplayer_sync(
  p_match_id uuid,
  p_known_version integer,
  p_known_status text,
  p_known_guest_user_id uuid
)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_payload jsonb;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then
    raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501';
  end if;
  select * into v_match
  from public.topoloni_goat_multiplayer_matches
  where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id);
  if not found then raise exception 'Stanza non trovata o non accessibile.'; end if;

  if v_match.version = coalesce(p_known_version, -1)
     and v_match.status is not distinct from p_known_status
     and v_match.guest_user_id is not distinct from p_known_guest_user_id then
    return jsonb_build_object(
      'unchanged', true,
      'version', v_match.version,
      'status', v_match.status,
      'guest_user_id', v_match.guest_user_id
    );
  end if;

  v_payload := public.get_topoloni_goat_multiplayer_match(p_match_id);
  return v_payload || jsonb_build_object('unchanged', false);
end;
$function$;

create or replace function public.leave_topoloni_goat_multiplayer_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then
    raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501';
  end if;

  select *
    into v_match
    from public.topoloni_goat_multiplayer_matches
   where id = p_match_id
     and (host_user_id = v_user_id or guest_user_id = v_user_id)
   for update;

  if not found or v_match.status = 'cancelled' then
    return;
  end if;

  if v_match.status = 'lobby' then
    if v_match.host_user_id = v_user_id then
      update public.topoloni_goat_multiplayer_matches
         set status = 'cancelled',
             game_state = null,
             version = version + 1,
             updated_at = pg_catalog.now()
       where id = p_match_id;
    else
      update public.topoloni_goat_multiplayer_matches
         set guest_user_id = null,
             guest_deck_id = null,
             version = version + 1,
             updated_at = pg_catalog.now()
       where id = p_match_id;
    end if;
    return;
  end if;

  if v_match.status in ('active', 'finished') then
    update public.topoloni_goat_multiplayer_matches
       set status = 'cancelled',
           game_state = null,
           version = version + 1,
           updated_at = pg_catalog.now(),
           completed_at = coalesce(completed_at, pg_catalog.now())
     where id = p_match_id;
  end if;
end;
$function$;

create or replace function public.get_topoloni_goat_ranked_leaderboard()
returns table(
  place bigint,
  user_id uuid,
  username text,
  ranked_points integer,
  wins integer,
  losses integer,
  draws integer,
  matches_played integer,
  global_points integer,
  is_current_user boolean
)
language sql stable security definer set search_path = ''
as $function$
  select
    pg_catalog.row_number() over (
      order by rp.ranked_points desc,
               coalesce(lb.total_points, 0) desc,
               p.username asc nulls last,
               p.id asc
    ) as place,
    p.id,
    coalesce(nullif(pg_catalog.btrim(p.username), ''), 'Topolone'),
    rp.ranked_points,
    rp.wins,
    rp.losses,
    rp.draws,
    rp.matches_played,
    coalesce(lb.total_points, 0)::integer,
    p.id = auth.uid()
  from public.topoloni_goat_ranked_players rp
  join public.profiles p on p.id = rp.user_id
  left join public.leaderboard lb on lb.user_id = rp.user_id
  where auth.uid() is not null and public.can_use_topoloni_goat_testing()
  order by rp.ranked_points desc, coalesce(lb.total_points, 0) desc, p.username asc nulls last, p.id asc;
$function$;
revoke all on function public.get_topoloni_goat_ranked_leaderboard() from public, anon;
grant execute on function public.get_topoloni_goat_ranked_leaderboard() to authenticated;
