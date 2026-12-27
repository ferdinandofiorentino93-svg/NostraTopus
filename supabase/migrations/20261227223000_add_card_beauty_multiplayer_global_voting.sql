-- Global, server-managed "La carta piu bella" tournament.
-- Four simultaneous duels are open at a time. A batch closes early only
-- after every duel has an absolute majority of the registered electorate;
-- otherwise it closes after six hours. At timeout the higher vote count wins,
-- and tied cards both advance to avoid arbitrary eliminations.

create table if not exists public.card_beauty_multiplayer_state (
  singleton boolean primary key default true check (singleton),
  tournament_id uuid not null unique default gen_random_uuid(),
  round_number integer not null default 1 check (round_number > 0),
  batch_number integer not null default 1 check (batch_number > 0),
  eligible_voters integer not null check (eligible_voters > 0),
  status text not null default 'active'
    check (status in ('active', 'completed')),
  opened_at timestamptz not null default now(),
  deadline_at timestamptz not null,
  champion_card_id uuid references public.collectible_cards(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.card_beauty_multiplayer_duels (
  id uuid primary key default gen_random_uuid(),
  tournament_id uuid not null,
  round_number integer not null check (round_number > 0),
  batch_number integer not null check (batch_number > 0),
  slot_number integer not null check (slot_number between 1 and 4),
  card_a_id uuid not null references public.collectible_cards(id),
  card_b_id uuid references public.collectible_cards(id),
  votes_a integer not null default 0 check (votes_a >= 0),
  votes_b integer not null default 0 check (votes_b >= 0),
  winner_card_id uuid references public.collectible_cards(id),
  is_tie boolean not null default false,
  status text not null default 'queued'
    check (status in ('queued', 'active', 'closed')),
  opened_at timestamptz,
  deadline_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tournament_id, round_number, batch_number, slot_number),
  check (card_b_id is null or card_b_id <> card_a_id),
  check (winner_card_id is null or winner_card_id = card_a_id or winner_card_id = card_b_id),
  check (
    card_b_id is not null
    or (status = 'closed' and winner_card_id = card_a_id and is_tie = false)
  )
);

create index if not exists card_beauty_duels_active_batch_idx
  on public.card_beauty_multiplayer_duels (tournament_id, round_number, batch_number, status);
create index if not exists card_beauty_duels_round_winners_idx
  on public.card_beauty_multiplayer_duels (tournament_id, round_number, status, winner_card_id);

create table if not exists private.card_beauty_multiplayer_votes (
  duel_id uuid not null references public.card_beauty_multiplayer_duels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  selected_card_id uuid not null references public.collectible_cards(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (duel_id, user_id)
);

alter table private.card_beauty_multiplayer_votes enable row level security;
revoke all on table private.card_beauty_multiplayer_votes from public, anon, authenticated;

alter table public.card_beauty_multiplayer_state enable row level security;
alter table public.card_beauty_multiplayer_duels enable row level security;

revoke all on table public.card_beauty_multiplayer_state from anon, authenticated;
revoke all on table public.card_beauty_multiplayer_duels from anon, authenticated;
grant select on table public.card_beauty_multiplayer_state to authenticated;
grant select on table public.card_beauty_multiplayer_duels to authenticated;

drop policy if exists "Authenticated users read global card beauty state"
  on public.card_beauty_multiplayer_state;
create policy "Authenticated users read global card beauty state"
  on public.card_beauty_multiplayer_state
  for select to authenticated
  using ((select auth.uid()) is not null);

drop policy if exists "Authenticated users read active card beauty duels"
  on public.card_beauty_multiplayer_duels;
create policy "Authenticated users read active card beauty duels"
  on public.card_beauty_multiplayer_duels
  for select to authenticated
  using (
    status = 'active'
    and (select auth.uid()) is not null
  );

create or replace function private.ensure_card_beauty_multiplayer()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ids uuid[];
  v_count integer;
  v_voters integer;
  v_i integer;
  v_pair integer := 0;
  v_batch integer;
  v_slot integer;
  v_card_a uuid;
  v_card_b uuid;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_tournament_id uuid := pg_catalog.gen_random_uuid();
begin
  perform pg_catalog.pg_advisory_xact_lock(620261227, 453);

  if exists (
    select 1
    from public.card_beauty_multiplayer_state s
    where s.singleton = true
  ) then
    return;
  end if;

  select pg_catalog.array_agg(c.id order by pg_catalog.random())
    into v_ids
  from public.collectible_cards c
  where pg_catalog.lower(pg_catalog.btrim(c.rarity_key)) <> 'forbidden'
    and c.storage_path is not null;

  v_count := coalesce(pg_catalog.array_length(v_ids, 1), 0);
  if v_count < 2 then
    raise exception 'Servono almeno due carte illustrate per avviare il torneo multiplayer.';
  end if;

  select pg_catalog.count(*)::integer
    into v_voters
  from public.profiles;

  v_voters := greatest(coalesce(v_voters, 0), 1);

  insert into public.card_beauty_multiplayer_state (
    singleton, tournament_id, round_number, batch_number,
    eligible_voters, status, opened_at, deadline_at
  )
  values (
    true, v_tournament_id, 1, 1,
    v_voters, 'active', v_now, v_now + interval '6 hours'
  );

  for v_i in 1..v_count loop
    if pg_catalog.mod(v_i, 2) = 1 then
      v_card_a := v_ids[v_i];
    else
      v_card_b := v_ids[v_i];
      v_pair := v_pair + 1;
      v_batch := ((v_pair - 1) / 4) + 1;
      v_slot := ((v_pair - 1) % 4) + 1;

      insert into public.card_beauty_multiplayer_duels (
        tournament_id, round_number, batch_number, slot_number,
        card_a_id, card_b_id, status, opened_at, deadline_at
      )
      values (
        v_tournament_id, 1, v_batch, v_slot,
        v_card_a, v_card_b,
        case when v_batch = 1 then 'active' else 'queued' end,
        case when v_batch = 1 then v_now else null end,
        case when v_batch = 1 then v_now + interval '6 hours' else null end
      );
    end if;
  end loop;

  if pg_catalog.mod(v_count, 2) = 1 then
    v_pair := v_pair + 1;
    v_batch := ((v_pair - 1) / 4) + 1;
    v_slot := ((v_pair - 1) % 4) + 1;
    insert into public.card_beauty_multiplayer_duels (
      tournament_id, round_number, batch_number, slot_number,
      card_a_id, card_b_id, winner_card_id, is_tie,
      status, opened_at, deadline_at, closed_at
    )
    values (
      v_tournament_id, 1, v_batch, v_slot,
      v_card_a, null, v_card_a, false,
      'closed', v_now, v_now, v_now
    );
  end if;
end;
$function$;

create or replace function private.advance_card_beauty_multiplayer()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_state public.card_beauty_multiplayer_state%rowtype;
  v_active_count integer;
  v_majority_reached boolean;
  v_next_batch integer;
  v_candidates uuid[];
  v_candidate_count integer;
  v_next_round integer;
  v_i integer;
  v_pair integer := 0;
  v_batch integer;
  v_slot integer;
  v_card_a uuid;
  v_card_b uuid;
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  select s.*
    into v_state
  from public.card_beauty_multiplayer_state s
  where s.singleton = true
  for update;

  if not found or v_state.status <> 'active' then
    return;
  end if;

  select
    pg_catalog.count(*)::integer,
    coalesce(
      pg_catalog.bool_and(
        greatest(d.votes_a, d.votes_b) >= ((v_state.eligible_voters / 2) + 1)
      ),
      false
    )
    into v_active_count, v_majority_reached
  from public.card_beauty_multiplayer_duels d
  where d.tournament_id = v_state.tournament_id
    and d.round_number = v_state.round_number
    and d.batch_number = v_state.batch_number
    and d.status = 'active'
    and d.card_b_id is not null;

  if v_active_count = 0 then
    return;
  end if;

  if not v_majority_reached and v_state.deadline_at > v_now then
    return;
  end if;

  update public.card_beauty_multiplayer_duels d
  set
    winner_card_id = case
      when d.votes_a > d.votes_b then d.card_a_id
      when d.votes_b > d.votes_a then d.card_b_id
      else null
    end,
    is_tie = d.votes_a = d.votes_b,
    status = 'closed',
    closed_at = v_now
  where d.tournament_id = v_state.tournament_id
    and d.round_number = v_state.round_number
    and d.batch_number = v_state.batch_number
    and d.status = 'active'
    and d.card_b_id is not null;

  select pg_catalog.min(d.batch_number)::integer
    into v_next_batch
  from public.card_beauty_multiplayer_duels d
  where d.tournament_id = v_state.tournament_id
    and d.round_number = v_state.round_number
    and d.status = 'queued';

  if v_next_batch is not null then
    update public.card_beauty_multiplayer_duels d
    set status = 'active',
        opened_at = v_now,
        deadline_at = v_now + interval '6 hours'
    where d.tournament_id = v_state.tournament_id
      and d.round_number = v_state.round_number
      and d.batch_number = v_next_batch
      and d.status = 'queued';

    update public.card_beauty_multiplayer_state
    set batch_number = v_next_batch,
        opened_at = v_now,
        deadline_at = v_now + interval '6 hours',
        updated_at = v_now
    where singleton = true;
    return;
  end if;

  select pg_catalog.array_agg(candidate.card_id order by pg_catalog.random())
    into v_candidates
  from (
    select d.winner_card_id as card_id
    from public.card_beauty_multiplayer_duels d
    where d.tournament_id = v_state.tournament_id
      and d.round_number = v_state.round_number
      and d.winner_card_id is not null
      and d.is_tie = false
    union all
    select d.card_a_id as card_id
    from public.card_beauty_multiplayer_duels d
    where d.tournament_id = v_state.tournament_id
      and d.round_number = v_state.round_number
      and d.is_tie = true
    union all
    select d.card_b_id as card_id
    from public.card_beauty_multiplayer_duels d
    where d.tournament_id = v_state.tournament_id
      and d.round_number = v_state.round_number
      and d.is_tie = true
      and d.card_b_id is not null
  ) candidate
  join public.collectible_cards c on c.id = candidate.card_id
  where pg_catalog.lower(pg_catalog.btrim(c.rarity_key)) <> 'forbidden';

  v_candidate_count := coalesce(pg_catalog.array_length(v_candidates, 1), 0);
  if v_candidate_count <= 1 then
    update public.card_beauty_multiplayer_state
    set status = 'completed',
        champion_card_id = case when v_candidate_count = 1 then v_candidates[1] else null end,
        updated_at = v_now
    where singleton = true;
    return;
  end if;

  v_next_round := v_state.round_number + 1;
  v_pair := 0;
  v_card_a := null;

  for v_i in 1..v_candidate_count loop
    if pg_catalog.mod(v_i, 2) = 1 then
      v_card_a := v_candidates[v_i];
    else
      v_card_b := v_candidates[v_i];
      v_pair := v_pair + 1;
      v_batch := ((v_pair - 1) / 4) + 1;
      v_slot := ((v_pair - 1) % 4) + 1;

      insert into public.card_beauty_multiplayer_duels (
        tournament_id, round_number, batch_number, slot_number,
        card_a_id, card_b_id, status, opened_at, deadline_at
      )
      values (
        v_state.tournament_id, v_next_round, v_batch, v_slot,
        v_card_a, v_card_b,
        case when v_batch = 1 then 'active' else 'queued' end,
        case when v_batch = 1 then v_now else null end,
        case when v_batch = 1 then v_now + interval '6 hours' else null end
      );
    end if;
  end loop;

  if pg_catalog.mod(v_candidate_count, 2) = 1 then
    v_pair := v_pair + 1;
    v_batch := ((v_pair - 1) / 4) + 1;
    v_slot := ((v_pair - 1) % 4) + 1;
    insert into public.card_beauty_multiplayer_duels (
      tournament_id, round_number, batch_number, slot_number,
      card_a_id, card_b_id, winner_card_id, is_tie,
      status, opened_at, deadline_at, closed_at
    )
    values (
      v_state.tournament_id, v_next_round, v_batch, v_slot,
      v_card_a, null, v_card_a, false,
      'closed', v_now, v_now, v_now
    );
  end if;

  update public.card_beauty_multiplayer_state
  set round_number = v_next_round,
      batch_number = 1,
      opened_at = v_now,
      deadline_at = v_now + interval '6 hours',
      champion_card_id = null,
      updated_at = v_now
  where singleton = true;
end;
$function$;

create or replace function private.process_card_beauty_multiplayer()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.ensure_card_beauty_multiplayer();
  perform private.advance_card_beauty_multiplayer();
end;
$function$;

create or replace function public.get_card_beauty_multiplayer_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_state public.card_beauty_multiplayer_state%rowtype;
  v_duels jsonb;
  v_champion jsonb;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per votare le carte.' using errcode = '28000';
  end if;
  if not coalesce(public.nostratopus_access_allowed(), false) then
    raise exception 'NostraTopus è in manutenzione.' using errcode = '55000';
  end if;

  perform private.ensure_card_beauty_multiplayer();
  perform private.advance_card_beauty_multiplayer();

  select s.*
    into v_state
  from public.card_beauty_multiplayer_state s
  where s.singleton = true;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', d.id,
        'slot_number', d.slot_number,
        'votes_a', d.votes_a,
        'votes_b', d.votes_b,
        'my_vote', (
          select v.selected_card_id
          from private.card_beauty_multiplayer_votes v
          where v.duel_id = d.id
            and v.user_id = auth.uid()
        ),
        'card_a', pg_catalog.jsonb_build_object(
          'id', a.id,
          'name', a.name,
          'public_number', a.public_number,
          'rarity_key', a.rarity_key,
          'storage_path', a.storage_path
        ),
        'card_b', pg_catalog.jsonb_build_object(
          'id', b.id,
          'name', b.name,
          'public_number', b.public_number,
          'rarity_key', b.rarity_key,
          'storage_path', b.storage_path
        )
      )
      order by d.slot_number
    ),
    '[]'::jsonb
  )
    into v_duels
  from public.card_beauty_multiplayer_duels d
  join public.collectible_cards a on a.id = d.card_a_id
  join public.collectible_cards b on b.id = d.card_b_id
  where d.tournament_id = v_state.tournament_id
    and d.round_number = v_state.round_number
    and d.batch_number = v_state.batch_number
    and d.status = 'active'
    and pg_catalog.lower(pg_catalog.btrim(a.rarity_key)) <> 'forbidden'
    and pg_catalog.lower(pg_catalog.btrim(b.rarity_key)) <> 'forbidden';

  if v_state.champion_card_id is not null then
    select pg_catalog.jsonb_build_object(
      'id', c.id,
      'name', c.name,
      'public_number', c.public_number,
      'rarity_key', c.rarity_key,
      'storage_path', c.storage_path
    )
      into v_champion
    from public.collectible_cards c
    where c.id = v_state.champion_card_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'status', v_state.status,
    'round_number', v_state.round_number,
    'batch_number', v_state.batch_number,
    'eligible_voters', v_state.eligible_voters,
    'majority_required', ((v_state.eligible_voters / 2) + 1),
    'deadline_at', v_state.deadline_at,
    'opened_at', v_state.opened_at,
    'duels', v_duels,
    'champion', v_champion
  );
end;
$function$;

create or replace function public.cast_card_beauty_multiplayer_vote(
  p_duel_id uuid,
  p_card_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_state public.card_beauty_multiplayer_state%rowtype;
  v_duel public.card_beauty_multiplayer_duels%rowtype;
  v_votes_a integer;
  v_votes_b integer;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per votare.' using errcode = '28000';
  end if;
  if not coalesce(public.nostratopus_access_allowed(), false) then
    raise exception 'NostraTopus è in manutenzione.' using errcode = '55000';
  end if;

  select s.*
    into v_state
  from public.card_beauty_multiplayer_state s
  where s.singleton = true
  for update;

  if not found or v_state.status <> 'active' then
    raise exception 'Il torneo multiplayer è concluso.' using errcode = '55000';
  end if;

  select d.*
    into v_duel
  from public.card_beauty_multiplayer_duels d
  where d.id = p_duel_id
    and d.tournament_id = v_state.tournament_id
    and d.round_number = v_state.round_number
    and d.batch_number = v_state.batch_number
    and d.status = 'active'
    and d.card_b_id is not null
  for update;

  if not found then
    raise exception 'Questa sfida è già stata chiusa. Aggiorna la pagina per vedere le nuove sfide.' using errcode = '55000';
  end if;

  if p_card_id is distinct from v_duel.card_a_id
     and p_card_id is distinct from v_duel.card_b_id then
    raise exception 'La carta selezionata non appartiene a questa sfida.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.collectible_cards c
    where c.id = p_card_id
      and pg_catalog.lower(pg_catalog.btrim(c.rarity_key)) = 'forbidden'
  ) then
    raise exception 'La carta Forbidden non può essere votata.' using errcode = '22023';
  end if;

  insert into private.card_beauty_multiplayer_votes (
    duel_id, user_id, selected_card_id, created_at, updated_at
  )
  values (p_duel_id, auth.uid(), p_card_id, pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp())
  on conflict (duel_id, user_id) do update
    set selected_card_id = excluded.selected_card_id,
        updated_at = pg_catalog.clock_timestamp();

  select
    pg_catalog.count(*) filter (where v.selected_card_id = v_duel.card_a_id)::integer,
    pg_catalog.count(*) filter (where v.selected_card_id = v_duel.card_b_id)::integer
    into v_votes_a, v_votes_b
  from private.card_beauty_multiplayer_votes v
  where v.duel_id = p_duel_id;

  update public.card_beauty_multiplayer_duels d
  set votes_a = coalesce(v_votes_a, 0),
      votes_b = coalesce(v_votes_b, 0)
  where d.id = p_duel_id;

  perform private.advance_card_beauty_multiplayer();

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'state', public.get_card_beauty_multiplayer_state()
  );
end;
$function$;

revoke all on function private.ensure_card_beauty_multiplayer() from public, anon, authenticated;
revoke all on function private.advance_card_beauty_multiplayer() from public, anon, authenticated;
revoke all on function private.process_card_beauty_multiplayer() from public, anon, authenticated;
revoke all on function public.get_card_beauty_multiplayer_state() from public, anon, authenticated;
revoke all on function public.cast_card_beauty_multiplayer_vote(uuid, uuid) from public, anon, authenticated;

grant execute on function public.get_card_beauty_multiplayer_state() to authenticated;
grant execute on function public.cast_card_beauty_multiplayer_vote(uuid, uuid) to authenticated;

do $publication$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'card_beauty_multiplayer_state'
  ) then
    execute 'alter publication supabase_realtime add table public.card_beauty_multiplayer_state';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'card_beauty_multiplayer_duels'
  ) then
    execute 'alter publication supabase_realtime add table public.card_beauty_multiplayer_duels';
  end if;
end;
$publication$;

do $cron$
begin
  if exists (select 1 from cron.job where jobname = 'card-beauty-multiplayer-autoadvance') then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'card-beauty-multiplayer-autoadvance';
  end if;

  perform cron.schedule(
    'card-beauty-multiplayer-autoadvance',
    '* * * * *',
    'select private.process_card_beauty_multiplayer();'
  );
end;
$cron$;

select private.ensure_card_beauty_multiplayer();
