-- Developer-only Topoloni Goat multiplayer rooms.
-- Access follows the existing Topoloni Goat Testing allowlist (the current admin account and Vullex).
create table if not exists public.topoloni_goat_multiplayer_matches (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  invite_code text not null unique check (invite_code ~ '^[A-F0-9]{8}$'),
  host_user_id uuid not null references auth.users(id) on delete cascade,
  guest_user_id uuid references auth.users(id) on delete set null,
  host_deck_id uuid not null references public.topoloni_goat_decks(id) on delete restrict,
  guest_deck_id uuid references public.topoloni_goat_decks(id) on delete restrict,
  status text not null default 'lobby' check (status in ('lobby','active','finished','cancelled')),
  game_state jsonb,
  version integer not null default 0 check (version >= 0),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  started_at timestamptz,
  completed_at timestamptz,
  constraint topoloni_goat_mp_distinct_players check (guest_user_id is null or guest_user_id <> host_user_id),
  constraint topoloni_goat_mp_guest_deck_pair check ((guest_user_id is null) = (guest_deck_id is null)),
  constraint topoloni_goat_mp_state_status check (
    (status in ('lobby','cancelled') and game_state is null)
    or (status in ('active','finished') and jsonb_typeof(game_state) = 'object')
  )
);
create index if not exists topoloni_goat_mp_host_updated_idx on public.topoloni_goat_multiplayer_matches(host_user_id, updated_at desc);
create index if not exists topoloni_goat_mp_guest_updated_idx on public.topoloni_goat_multiplayer_matches(guest_user_id, updated_at desc);
create index if not exists topoloni_goat_mp_lobby_code_idx on public.topoloni_goat_multiplayer_matches(invite_code) where status = 'lobby';

alter table public.topoloni_goat_multiplayer_matches enable row level security;
drop policy if exists "Authorized Goat developers can read their multiplayer matches" on public.topoloni_goat_multiplayer_matches;
create policy "Authorized Goat developers can read their multiplayer matches"
  on public.topoloni_goat_multiplayer_matches for select to authenticated
  using (public.can_use_topoloni_goat_testing() and (host_user_id = (select auth.uid()) or guest_user_id = (select auth.uid())));
revoke all on table public.topoloni_goat_multiplayer_matches from anon, authenticated;
grant select on table public.topoloni_goat_multiplayer_matches to authenticated;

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
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Il multiplayer Topoloni Goat è riservato agli sviluppatori autorizzati.' using errcode = '42501'; end if;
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
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Il multiplayer Topoloni Goat è riservato agli sviluppatori autorizzati.' using errcode = '42501'; end if;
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

create or replace function public.get_topoloni_goat_multiplayer_match(p_match_id uuid)
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_username text;
  v_guest_username text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id);
  if not found then raise exception 'Stanza non trovata o non accessibile.'; end if;
  select p.username into v_host_username from public.profiles p where p.id = v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id = v_match.guest_user_id; end if;
  return pg_catalog.jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,'game_state',v_match.game_state,'version',v_match.version,'host_username',v_host_username,'guest_username',v_guest_username,'viewer_role',case when v_match.host_user_id = v_user_id then 'host' else 'guest' end);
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
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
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

create or replace function public.start_topoloni_goat_multiplayer_match(p_match_id uuid,p_game_state jsonb)
returns integer language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid := auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id = p_match_id for update;
  if not found or v_match.host_user_id <> v_user_id then raise exception 'Solo chi ha creato la stanza può avviare la partita.' using errcode = '42501'; end if;
  if v_match.status <> 'lobby' or v_match.guest_user_id is null or v_match.guest_deck_id is null then raise exception 'Attendi che il secondo sviluppatore scelga il proprio mazzo.'; end if;
  if jsonb_typeof(p_game_state) <> 'object' or jsonb_typeof(p_game_state->'players') <> 'array' or jsonb_array_length(p_game_state->'players') <> 2
    or p_game_state#>>'{players,0,id}' <> 'mp-host' or p_game_state#>>'{players,1,id}' <> 'mp-guest'
    or p_game_state->>'activePlayerId' not in ('mp-host','mp-guest') or p_game_state->>'status' <> 'active' then
    raise exception 'Stato iniziale della partita non valido.';
  end if;
  update public.topoloni_goat_multiplayer_matches set status='active',game_state=p_game_state,version=version+1,started_at=pg_catalog.now(),updated_at=pg_catalog.now() where id=p_match_id returning version into v_match.version;
  return v_match.version;
end;
$function$;

create or replace function public.update_topoloni_goat_multiplayer_state(p_match_id uuid,p_expected_version integer,p_game_state jsonb)
returns integer language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_actor_player_id text;
  v_actor_user_id uuid;
  v_next_version integer;
  v_next_status text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id) for update;
  if not found or v_match.status <> 'active' then raise exception 'La partita non è attiva.'; end if;
  if v_match.version <> p_expected_version then raise exception 'La partita è stata aggiornata dall’avversario. Sincronizzo lo stato più recente.' using errcode = '40001'; end if;
  v_actor_player_id := coalesce(
    v_match.game_state#>>'{pendingRuleResolution,playerId}',
    v_match.game_state#>>'{battle,priorityPlayerId}',
    case when v_match.game_state->>'phase'='mulligan' then v_match.game_state#>>'{mulligan,playerId}' else v_match.game_state->>'activePlayerId' end
  );
  v_actor_user_id := case when v_actor_player_id='mp-host' then v_match.host_user_id when v_actor_player_id='mp-guest' then v_match.guest_user_id else null end;
  if v_actor_user_id is distinct from v_user_id then raise exception 'Non è il tuo turno o non hai la priorità per agire.' using errcode = '42501'; end if;
  if jsonb_typeof(p_game_state) <> 'object' or jsonb_typeof(p_game_state->'players') <> 'array' or jsonb_array_length(p_game_state->'players') <> 2
    or p_game_state#>>'{players,0,id}' <> 'mp-host' or p_game_state#>>'{players,1,id}' <> 'mp-guest'
    or p_game_state->>'activePlayerId' not in ('mp-host','mp-guest') or p_game_state->>'status' not in ('active','finished') then
    raise exception 'Stato aggiornato della partita non valido.';
  end if;
  v_next_status := case when p_game_state->>'status'='finished' then 'finished' else 'active' end;
  v_next_version := v_match.version+1;
  update public.topoloni_goat_multiplayer_matches set game_state=p_game_state,status=v_next_status,version=v_next_version,updated_at=pg_catalog.now(),
    completed_at=case when v_next_status='finished' then pg_catalog.now() else null end
    where id=p_match_id;
  return v_next_version;
end;
$function$;

create or replace function public.leave_topoloni_goat_multiplayer_match(p_match_id uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
declare v_user_id uuid := auth.uid(); v_match public.topoloni_goat_multiplayer_matches%rowtype;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches where id=p_match_id and (host_user_id=v_user_id or guest_user_id=v_user_id) for update;
  if not found then return; end if;
  if v_match.status='lobby' then
    if v_match.host_user_id=v_user_id then
      update public.topoloni_goat_multiplayer_matches set status='cancelled',updated_at=pg_catalog.now() where id=p_match_id;
    else
      update public.topoloni_goat_multiplayer_matches set guest_user_id=null,guest_deck_id=null,updated_at=pg_catalog.now() where id=p_match_id;
    end if;
  elsif v_match.status in ('active','finished') then
    raise exception 'Non puoi abbandonare una partita in corso da questa schermata. Usa la resa sulla plancia.';
  end if;
end;
$function$;

revoke all on function public.create_topoloni_goat_multiplayer_match(uuid) from public, anon;
revoke all on function public.join_topoloni_goat_multiplayer_match(text,uuid) from public, anon;
revoke all on function public.get_topoloni_goat_multiplayer_match(uuid) from public, anon;
revoke all on function public.get_topoloni_goat_multiplayer_setup(uuid) from public, anon;
revoke all on function public.start_topoloni_goat_multiplayer_match(uuid,jsonb) from public, anon;
revoke all on function public.update_topoloni_goat_multiplayer_state(uuid,integer,jsonb) from public, anon;
revoke all on function public.leave_topoloni_goat_multiplayer_match(uuid) from public, anon;
grant execute on function public.create_topoloni_goat_multiplayer_match(uuid) to authenticated;
grant execute on function public.join_topoloni_goat_multiplayer_match(text,uuid) to authenticated;
grant execute on function public.get_topoloni_goat_multiplayer_match(uuid) to authenticated;
grant execute on function public.get_topoloni_goat_multiplayer_setup(uuid) to authenticated;
grant execute on function public.start_topoloni_goat_multiplayer_match(uuid,jsonb) to authenticated;
grant execute on function public.update_topoloni_goat_multiplayer_state(uuid,integer,jsonb) to authenticated;
grant execute on function public.leave_topoloni_goat_multiplayer_match(uuid) to authenticated;

alter table public.topoloni_goat_multiplayer_matches replica identity full;
do $publication$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname='supabase_realtime')
    and not exists (select 1 from pg_catalog.pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='topoloni_goat_multiplayer_matches') then
    alter publication supabase_realtime add table public.topoloni_goat_multiplayer_matches;
  end if;
end;
$publication$;
