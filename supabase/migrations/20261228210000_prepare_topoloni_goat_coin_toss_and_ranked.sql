-- Topoloni Goat: hidden ranked infrastructure and fair pre-match coin toss.
-- All player-facing ranked entry points stay disabled until a later release.
alter table public.topoloni_goat_multiplayer_matches
  add column if not exists coin_toss_result text
    check (coin_toss_result is null or coin_toss_result in ('heads','tails')),
  add column if not exists first_player_user_id uuid references auth.users(id) on delete set null,
  add column if not exists winner_user_id uuid references auth.users(id) on delete set null,
  add column if not exists ranked_processed_at timestamptz,
  add column if not exists ranked_enabled boolean not null default false;

create table if not exists public.topoloni_goat_ranked_players (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ranked_points integer not null default 1000 check (ranked_points >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  matches_played integer not null default 0 check (matches_played >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);
create index if not exists topoloni_goat_ranked_players_order_idx
  on public.topoloni_goat_ranked_players(ranked_points desc, wins desc, matches_played asc, user_id);

-- Existing deck owners enter the ranked ladder at the initial 1000-point rating.
insert into public.topoloni_goat_ranked_players(user_id)
select distinct d.owner_user_id
from public.topoloni_goat_decks d
on conflict (user_id) do nothing;

create table if not exists private.topoloni_goat_ranked_results (
  match_id uuid primary key references public.topoloni_goat_multiplayer_matches(id) on delete restrict,
  winner_user_id uuid references auth.users(id) on delete restrict,
  loser_user_id uuid references auth.users(id) on delete restrict,
  points_transferred integer not null default 0 check (points_transferred >= 0),
  is_draw boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  constraint topoloni_goat_ranked_result_shape check (
    (is_draw and winner_user_id is null and loser_user_id is null and points_transferred = 0)
    or (not is_draw and winner_user_id is not null and loser_user_id is not null and winner_user_id <> loser_user_id)
  )
);
alter table public.topoloni_goat_ranked_players enable row level security;
alter table private.topoloni_goat_ranked_results enable row level security;
revoke all on public.topoloni_goat_ranked_players from public, anon, authenticated;
revoke all on private.topoloni_goat_ranked_results from public, anon, authenticated;

create or replace function public.topoloni_goat_ranked_enabled()
returns boolean language sql stable set search_path = ''
as $function$
  select false;
$function$;
revoke all on function public.topoloni_goat_ranked_enabled() from public, anon, authenticated;

-- The Edge Function uses the service-role client for this private accounting call.


-- Allow authenticated players to use multiplayer RPCs without granting Testing privileges.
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
  if v_user_id is null then raise exception 'Devi accedere per creare una stanza.' using errcode = '42501'; end if;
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
  if v_user_id is null then raise exception 'Devi accedere per entrare in una stanza.' using errcode = '42501'; end if;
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
  if v_user_id is null then raise exception 'Devi accedere.' using errcode = '42501'; end if;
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
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_username text;
  v_guest_username text;
  v_viewer_player_id text;
begin
  if v_user_id is null then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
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
  if v_user_id is null then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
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
  if v_user_id is null then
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
revoke all on function public.get_topoloni_goat_multiplayer_sync(uuid,integer,text,uuid) from public, anon;
grant execute on function public.get_topoloni_goat_multiplayer_sync(uuid,integer,text,uuid) to authenticated;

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
  if v_user_id is null then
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
revoke all on function public.leave_topoloni_goat_multiplayer_match(uuid) from public, anon;
grant execute on function public.leave_topoloni_goat_multiplayer_match(uuid) to authenticated;


alter table public.topoloni_goat_multiplayer_matches
  add column if not exists coin_toss_choice text
    check (coin_toss_choice is null or coin_toss_choice in ('heads','tails'));
alter table public.topoloni_goat_multiplayer_matches
  alter column ranked_enabled set default true;

create table if not exists private.topoloni_goat_ranked_results (
  match_id uuid primary key references public.topoloni_goat_multiplayer_matches(id) on delete restrict,
  winner_user_id uuid references auth.users(id) on delete restrict,
  loser_user_id uuid references auth.users(id) on delete restrict,
  points_transferred integer not null default 0 check (points_transferred >= 0),
  is_draw boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  constraint topoloni_goat_ranked_result_shape check (
    (is_draw and winner_user_id is null and loser_user_id is null and points_transferred = 0)
    or (not is_draw and winner_user_id is not null and loser_user_id is not null and winner_user_id <> loser_user_id)
  )
);
alter table private.topoloni_goat_ranked_results enable row level security;
revoke all on private.topoloni_goat_ranked_results from public, anon, authenticated;

create or replace function public.topoloni_goat_ranked_enabled()
returns boolean language sql stable set search_path = ''
as $function$
  select true;
$function$;
revoke all on function public.topoloni_goat_ranked_enabled() from public, anon;
grant execute on function public.topoloni_goat_ranked_enabled() to authenticated;

create or replace function public.record_topoloni_goat_ranked_result(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_winner uuid;
  v_loser uuid;
  v_loser_rank integer;
  v_points integer;
begin
  select * into v_match
  from public.topoloni_goat_multiplayer_matches
  where id = p_match_id
  for update;

  if not found or not v_match.ranked_enabled or v_match.status <> 'finished'
     or v_match.host_user_id is null or v_match.guest_user_id is null then
    raise exception 'La partita non ha un risultato ranked valido.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:topoloni-goat-ranked-ladder', 0)
  );

  if exists (select 1 from private.topoloni_goat_ranked_results r where r.match_id = p_match_id) then
    return jsonb_build_object('status', 'already_processed');
  end if;

  v_winner := v_match.winner_user_id;
  if v_winner is null then
    insert into private.topoloni_goat_ranked_results(match_id, is_draw)
    values (p_match_id, true);
    insert into public.topoloni_goat_ranked_players(user_id) values (v_match.host_user_id), (v_match.guest_user_id)
    on conflict do nothing;
    update public.topoloni_goat_ranked_players
      set draws = draws + 1, matches_played = matches_played + 1, updated_at = pg_catalog.now()
      where user_id in (v_match.host_user_id, v_match.guest_user_id);
  else
    if v_winner not in (v_match.host_user_id, v_match.guest_user_id) then
      raise exception 'Vincitore partita non valido.';
    end if;
    v_loser := case when v_winner = v_match.host_user_id then v_match.guest_user_id else v_match.host_user_id end;

    insert into public.topoloni_goat_ranked_players(user_id) values (v_winner), (v_loser)
    on conflict do nothing;

    perform 1 from public.topoloni_goat_ranked_players
      where user_id in (v_winner, v_loser) order by user_id for update;

    -- The player's current place uses Goat points first and the global NostraTopus score as tie-breaker.
    select ranked_place into v_loser_rank
    from (
      select rp.user_id,
        pg_catalog.row_number() over (
          order by rp.ranked_points desc,
                   coalesce(lb.total_points, 0) desc,
                   p.username asc nulls last,
                   p.id asc
        )::integer as ranked_place
      from public.topoloni_goat_ranked_players rp
      join public.profiles p on p.id = rp.user_id
      left join public.leaderboard lb on lb.user_id = rp.user_id
    ) ranked
    where ranked.user_id = v_loser;

    -- Beat rank #1: +50. Every lower place yields fewer points, with a minimum +5.
    v_points := greatest(5, least(50, 51 - coalesce(v_loser_rank, 50)));

    insert into private.topoloni_goat_ranked_results(match_id, winner_user_id, loser_user_id, points_transferred, is_draw)
    values (p_match_id, v_winner, v_loser, v_points, false);

    update public.topoloni_goat_ranked_players
      set ranked_points = ranked_points + v_points,
          wins = wins + 1,
          matches_played = matches_played + 1,
          updated_at = pg_catalog.now()
      where user_id = v_winner;

    update public.topoloni_goat_ranked_players
      set ranked_points = greatest(0, ranked_points - v_points),
          losses = losses + 1,
          matches_played = matches_played + 1,
          updated_at = pg_catalog.now()
      where user_id = v_loser;
  end if;

  update public.topoloni_goat_multiplayer_matches
    set ranked_processed_at = pg_catalog.now()
    where id = p_match_id;

  return jsonb_build_object('status', 'recorded', 'points_transferred', coalesce(v_points, 0), 'defeated_player_rank', v_loser_rank);
end;
$function$;
revoke all on function public.record_topoloni_goat_ranked_result(uuid) from public, anon, authenticated;

create or replace function private.process_topoloni_goat_ranked_result_trigger()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  if new.status = 'finished' and old.status is distinct from new.status
     and new.ranked_enabled and new.ranked_processed_at is null then
    perform public.record_topoloni_goat_ranked_result(new.id);
  end if;
  return new;
end;
$function$;
revoke all on function private.process_topoloni_goat_ranked_result_trigger() from public, anon, authenticated;

drop trigger if exists topoloni_goat_ranked_result_after_finish on public.topoloni_goat_multiplayer_matches;
create trigger topoloni_goat_ranked_result_after_finish
after update of status on public.topoloni_goat_multiplayer_matches
for each row execute function private.process_topoloni_goat_ranked_result_trigger();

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
  order by rp.ranked_points desc, coalesce(lb.total_points, 0) desc, p.username asc nulls last, p.id asc;
$function$;
revoke all on function public.get_topoloni_goat_ranked_leaderboard() from public, anon;
grant execute on function public.get_topoloni_goat_ranked_leaderboard() to authenticated;



revoke all on function public.create_topoloni_goat_multiplayer_match(uuid) from public, anon;
revoke all on function public.join_topoloni_goat_multiplayer_match(text,uuid) from public, anon;
revoke all on function public.get_topoloni_goat_multiplayer_setup(uuid) from public, anon;
revoke all on function public.get_topoloni_goat_multiplayer_match(uuid) from public, anon;
revoke all on function public.get_my_topoloni_goat_multiplayer_match() from public, anon;
grant execute on function public.create_topoloni_goat_multiplayer_match(uuid) to authenticated;
grant execute on function public.join_topoloni_goat_multiplayer_match(text,uuid) to authenticated;
grant execute on function public.get_topoloni_goat_multiplayer_setup(uuid) to authenticated;
grant execute on function public.get_topoloni_goat_multiplayer_match(uuid) to authenticated;
grant execute on function public.get_my_topoloni_goat_multiplayer_match() to authenticated;
