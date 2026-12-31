-- Public authenticated launch for Topoloni Goat.
-- Testing-only virtual card access is disabled; all decks remain ownership-validated.

-- Multiplayer rooms become readable only by their participants, without a developer allowlist.
drop policy if exists "Authorized Goat developers can read their multiplayer matches" on public.topoloni_goat_multiplayer_matches;
drop policy if exists "Participants can read their multiplayer matches" on public.topoloni_goat_multiplayer_matches;
create policy "Participants can read their multiplayer matches"
  on public.topoloni_goat_multiplayer_matches
  for select to authenticated
  using (
    auth.uid() is not null
    and (host_user_id = (select auth.uid()) or guest_user_id = (select auth.uid()))
  );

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

-- The old available-cards endpoint no longer grants virtual card quantities to developer accounts.
create or replace function public.get_topoloni_goat_available_cards()
returns table(
  id uuid, name text, public_number smallint, rarity_key text, storage_path text,
  quantity integer, game_type text, aura_cost integer, omega integer, effect_id text,
  goat_effect_description text, commander_passive_effect_id text,
  commander_enter_effect_id text, character_family text, constitution integer,
  omega_variable boolean, commander_activated_effect_id text,
  commander_field_activated_effect_id text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select *
    from public.get_topoloni_goat_owned_cards() owned
   where owned.quantity > 0;
$function$;
revoke all on function public.get_topoloni_goat_available_cards() from public, anon;
grant execute on function public.get_topoloni_goat_available_cards() to authenticated;

-- Keep the existing RPC signature for old clients, but reject the removed testing flag.
create or replace function public.save_topoloni_goat_deck(
  p_name text,
  p_cards jsonb,
  p_deck_id uuid default null,
  p_commander_card_id uuid default null,
  p_testing_mode boolean default false
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_deck_id uuid;
  v_troops integer := 0;
  v_spells integer := 0;
  v_events integer := 0;
  v_total integer := 0;
  v_commander_owned integer := 0;
  v_commander_in_deck integer := 0;
begin
  if v_user_id is null then raise exception 'Devi accedere per salvare un mazzo.' using errcode='42501'; end if;
  if p_testing_mode then
    raise exception 'La Modalità Testing è stata rimossa. Puoi usare soltanto le carte effettivamente possedute.' using errcode='42501';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 then raise exception 'Il nome del mazzo deve contenere da 1 a 40 caratteri.'; end if;
  if p_cards is null or jsonb_typeof(p_cards)<>'array' then raise exception 'La composizione del mazzo non è valida.'; end if;
  if p_commander_card_id is null then raise exception 'Devi selezionare un Commander Profetica Outnumbered.'; end if;
  if exists(select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) where x.card_id is null or x.quantity is null or x.quantity<1) then raise exception 'Una carta del mazzo ha ID o quantità non validi.'; end if;
  if exists(select x.card_id from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) group by x.card_id having count(*)>1) then raise exception 'Una carta compare più volte nella composizione.'; end if;
  if exists(
    select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
    left join public.collectible_cards c on c.id=x.card_id
    left join public.user_collectible_cards u on u.card_id=x.card_id and u.user_id=v_user_id
    where c.id is null or c.rarity_key='forbidden'
      or c.game_type not in ('troop','spell','event') or c.game_type is null
      or u.quantity is null or x.quantity>u.quantity
  ) then raise exception 'Selezione non valida: carte non giocabili, Forbidden, oppure quantità oltre il limite.'; end if;
  select coalesce(sum(x.quantity) filter(where c.game_type='troop'),0)::integer,
         coalesce(sum(x.quantity) filter(where c.game_type='spell'),0)::integer,
         coalesce(sum(x.quantity) filter(where c.game_type='event'),0)::integer,
         coalesce(sum(x.quantity),0)::integer
    into v_troops,v_spells,v_events,v_total
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
  join public.collectible_cards c on c.id=x.card_id;
  if v_troops<>12 then raise exception 'Il mazzo deve contenere esattamente 12 Truppe; ne hai selezionate %.',v_troops; end if;
  if v_spells<>5 then raise exception 'Il mazzo deve contenere esattamente 5 Spell; ne hai selezionate %.',v_spells; end if;
  if v_events<>3 then raise exception 'Il mazzo deve contenere esattamente 3 carte Evento; ne hai selezionate %.',v_events; end if;
  if v_total<>20 then raise exception 'Il mazzo deve contenere esattamente 20 carte (12 Truppe, 5 Spell e 3 Eventi); ne hai selezionate %.',v_total; end if;
  select coalesce(u.quantity,0) into v_commander_owned
    from public.collectible_cards c
    left join public.user_collectible_cards u on u.card_id=c.id and u.user_id=v_user_id
    where c.id=p_commander_card_id and c.game_type='commander' and c.rarity_key='profetica';
  if not found or coalesce(v_commander_owned,0)<1 then raise exception 'Il Commander deve essere una Profetica Outnumbered ammessa.'; end if;
  select coalesce(x.quantity,0) into v_commander_in_deck
    from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
    where x.card_id=p_commander_card_id;
  v_commander_in_deck:=coalesce(v_commander_in_deck,0);
  if v_commander_in_deck+1>v_commander_owned then raise exception 'Devi riservare una copia per il Commander.'; end if;
  if p_deck_id is not null then
    update public.topoloni_goat_decks
    set name=btrim(p_name),cards=p_cards,commander_card_id=p_commander_card_id,card_count=v_total,updated_at=pg_catalog.now()
    where id=p_deck_id and owner_user_id=v_user_id returning id into v_deck_id;
    if v_deck_id is null then raise exception 'Mazzo non trovato o non appartenente al tuo account.'; end if;
  else
    insert into public.topoloni_goat_decks(owner_user_id,name,cards,commander_card_id,card_count)
    values(v_user_id,btrim(p_name),p_cards,p_commander_card_id,v_total) returning id into v_deck_id;
  end if;
  return v_deck_id;
end;
$function$;
revoke all on function public.save_topoloni_goat_deck(text,jsonb,uuid,uuid,boolean) from public, anon;
grant execute on function public.save_topoloni_goat_deck(text,jsonb,uuid,uuid,boolean) to authenticated;

-- Daily quota counters use the Europe/Rome calendar day and are private to the database.
create table if not exists private.topoloni_goat_daily_match_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_day date not null,
  singleplayer_used integer not null default 0 check (singleplayer_used between 0 and 5),
  multiplayer_used integer not null default 0 check (multiplayer_used between 0 and 5),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, usage_day)
);

create table if not exists private.topoloni_goat_match_reservations (
  user_id uuid not null references auth.users(id) on delete cascade,
  usage_day date not null,
  mode text not null check (mode in ('singleplayer','multiplayer')),
  reservation_key uuid not null,
  match_id uuid,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, mode, reservation_key)
);

alter table private.topoloni_goat_daily_match_usage enable row level security;
alter table private.topoloni_goat_match_reservations enable row level security;
revoke all on table private.topoloni_goat_daily_match_usage from public, anon, authenticated, service_role;
revoke all on table private.topoloni_goat_match_reservations from public, anon, authenticated, service_role;

create or replace function public.get_topoloni_goat_daily_match_usage()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_day date := (pg_catalog.clock_timestamp() at time zone 'Europe/Rome')::date;
  v_singleplayer integer := 0;
  v_multiplayer integer := 0;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per consultare i tuoi limiti giornalieri.' using errcode = '42501';
  end if;

  select u.singleplayer_used, u.multiplayer_used
    into v_singleplayer, v_multiplayer
    from private.topoloni_goat_daily_match_usage u
   where u.user_id = v_user_id and u.usage_day = v_day;

  v_singleplayer := coalesce(v_singleplayer, 0);
  v_multiplayer := coalesce(v_multiplayer, 0);

  return pg_catalog.jsonb_build_object(
    'usage_day', v_day,
    'singleplayer_used', v_singleplayer,
    'singleplayer_remaining', greatest(0, 5 - v_singleplayer),
    'multiplayer_used', v_multiplayer,
    'multiplayer_remaining', greatest(0, 5 - v_multiplayer),
    'daily_limit', 5,
    'timezone', 'Europe/Rome'
  );
end;
$function$;
revoke all on function public.get_topoloni_goat_daily_match_usage() from public, anon;
grant execute on function public.get_topoloni_goat_daily_match_usage() to authenticated;

create or replace function public.reserve_topoloni_goat_daily_match(
  p_mode text,
  p_match_id uuid default null,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_day date := (pg_catalog.clock_timestamp() at time zone 'Europe/Rome')::date;
  v_players uuid[];
  v_player_id uuid;
  v_host_user_id uuid;
  v_guest_user_id uuid;
  v_match_status text;
  v_reservation_key uuid;
  v_used integer;
  v_existing_day date;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per avviare una partita.' using errcode = '42501';
  end if;

  if p_mode is null or p_mode not in ('singleplayer','multiplayer') then
    raise exception 'Modalità di gioco non valida.';
  end if;

  if p_mode = 'singleplayer' then
    if p_match_id is not null or p_request_id is null then
      raise exception 'Identificativo della partita Single Player non valido.';
    end if;
    v_players := array[v_user_id];
    -- A unique request ID makes retries idempotent without allowing a reused key to count as a new match.
    v_reservation_key := p_request_id;
  else
    if p_match_id is null or p_request_id is not null then
      raise exception 'Identificativo della partita Multiplayer non valido.';
    end if;

    select m.host_user_id, m.guest_user_id, m.status
      into v_host_user_id, v_guest_user_id, v_match_status
      from public.topoloni_goat_multiplayer_matches m
     where m.id = p_match_id
     for update;

    if not found or v_host_user_id <> v_user_id
       or v_guest_user_id is null or v_match_status <> 'lobby' then
      raise exception 'La stanza non è pronta o non sei autorizzato ad avviare questa partita.' using errcode = '42501';
    end if;

    select pg_catalog.array_agg(distinct users.user_id order by users.user_id)
      into v_players
      from pg_catalog.unnest(array[v_host_user_id, v_guest_user_id]) as users(user_id);
    v_reservation_key := p_match_id;
  end if;

  -- Serialize reservations per account, day and mode to prevent race-condition bypasses.
  foreach v_player_id in array v_players loop
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_player_id::text || ':' || v_day::text || ':' || p_mode, 0)
    );
    insert into private.topoloni_goat_daily_match_usage(user_id, usage_day)
    values (v_player_id, v_day)
    on conflict (user_id, usage_day) do nothing;
  end loop;

  foreach v_player_id in array v_players loop
    v_existing_day := null;
    select r.usage_day
      into v_existing_day
      from private.topoloni_goat_match_reservations r
     where r.user_id = v_player_id
       and r.mode = p_mode
       and r.reservation_key = v_reservation_key;

    if v_existing_day is not null and v_existing_day <> v_day then
      raise exception 'Questa partita è già stata prenotata in un altro giorno.';
    end if;

    if v_existing_day is null then
      select case when p_mode = 'singleplayer' then u.singleplayer_used else u.multiplayer_used end
        into v_used
        from private.topoloni_goat_daily_match_usage u
       where u.user_id = v_player_id and u.usage_day = v_day
       for update;

      if coalesce(v_used, 0) >= 5 then
        if p_mode = 'singleplayer' then
          raise exception 'Hai raggiunto il limite giornaliero di 5 partite Single Player. Il limite si azzera a mezzanotte (ora italiana).';
        else
          raise exception 'Uno dei due giocatori ha già raggiunto il limite giornaliero di 5 partite Multiplayer. Il limite si azzera a mezzanotte (ora italiana).';
        end if;
      end if;

      insert into private.topoloni_goat_match_reservations(
        user_id, usage_day, mode, reservation_key, match_id
      )
      values (v_player_id, v_day, p_mode, v_reservation_key, p_match_id);

      if p_mode = 'singleplayer' then
        update private.topoloni_goat_daily_match_usage
           set singleplayer_used = singleplayer_used + 1,
               updated_at = pg_catalog.now()
         where user_id = v_player_id and usage_day = v_day;
      else
        update private.topoloni_goat_daily_match_usage
           set multiplayer_used = multiplayer_used + 1,
               updated_at = pg_catalog.now()
         where user_id = v_player_id and usage_day = v_day;
      end if;
    end if;
  end loop;

  return public.get_topoloni_goat_daily_match_usage();
end;
$function$;
revoke all on function public.reserve_topoloni_goat_daily_match(text,uuid,uuid) from public, anon;
grant execute on function public.reserve_topoloni_goat_daily_match(text,uuid,uuid) to authenticated;

-- Bug reports can be submitted by any authenticated player, but only admins can review other players' reports.
create table if not exists public.topoloni_goat_bug_reports (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('gameplay','card_effect','multiplayer','interface','performance','other')),
  title text not null check (char_length(title) between 4 and 100),
  description text not null check (char_length(description) between 10 and 4000),
  game_mode text not null default 'menu' check (game_mode in ('singleplayer','multiplayer','deck_builder','menu')),
  game_phase text not null default 'menu' check (char_length(game_phase) between 1 and 60),
  status text not null default 'open' check (status in ('open','in_review','resolved','closed')),
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists topoloni_goat_bug_reports_created_idx
  on public.topoloni_goat_bug_reports(created_at desc);
create index if not exists topoloni_goat_bug_reports_status_created_idx
  on public.topoloni_goat_bug_reports(status, created_at desc);

alter table public.topoloni_goat_bug_reports enable row level security;
drop policy if exists "Players can read their own Goat bug reports" on public.topoloni_goat_bug_reports;
create policy "Players can read their own Goat bug reports"
  on public.topoloni_goat_bug_reports
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles p
       where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );
revoke all on table public.topoloni_goat_bug_reports from public, anon, authenticated;
grant select on table public.topoloni_goat_bug_reports to authenticated;

create or replace function public.submit_topoloni_goat_bug_report(
  p_category text,
  p_title text,
  p_description text,
  p_game_mode text default 'menu',
  p_game_phase text default 'menu'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_report_id uuid;
  v_category text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_category, '')));
  v_title text := pg_catalog.btrim(coalesce(p_title, ''));
  v_description text := pg_catalog.btrim(coalesce(p_description, ''));
  v_game_mode text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_game_mode, 'menu')));
  v_game_phase text := left(pg_catalog.btrim(coalesce(p_game_phase, 'menu')), 60);
begin
  if v_user_id is null then
    raise exception 'Devi accedere per inviare una segnalazione.' using errcode = '42501';
  end if;
  if v_category not in ('gameplay','card_effect','multiplayer','interface','performance','other') then
    raise exception 'Seleziona una categoria valida.';
  end if;
  if char_length(v_title) not between 4 and 100 then
    raise exception 'Il titolo deve contenere da 4 a 100 caratteri.';
  end if;
  if char_length(v_description) not between 10 and 4000 then
    raise exception 'La descrizione deve contenere da 10 a 4000 caratteri.';
  end if;
  if v_game_mode not in ('singleplayer','multiplayer','deck_builder','menu') then
    v_game_mode := 'menu';
  end if;

  insert into public.topoloni_goat_bug_reports(
    user_id, category, title, description, game_mode, game_phase
  )
  values (
    v_user_id, v_category, v_title, v_description, v_game_mode, coalesce(nullif(v_game_phase, ''), 'menu')
  )
  returning id into v_report_id;

  return v_report_id;
end;
$function$;
revoke all on function public.submit_topoloni_goat_bug_report(text,text,text,text,text) from public, anon;
grant execute on function public.submit_topoloni_goat_bug_report(text,text,text,text,text) to authenticated;
