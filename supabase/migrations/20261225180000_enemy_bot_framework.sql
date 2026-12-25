-- Enemy bots foundation for NostraTopus.
-- This migration creates the server-side model only. Bot initialization and
-- scheduling remain disabled until the final launch settings are supplied.

create table if not exists public.enemy_bot_profiles (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_code text not null unique check (bot_code in ('sergente_sbu', 'tenente_gba')),
  display_name text not null,
  avatar_key text not null,
  personality text not null,
  total_points integer not null default 0 check (total_points >= 0),
  initial_points integer not null default 0 check (initial_points >= 0),
  status text not null default 'active' check (status in ('active', 'destroyed')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  destroyed_at timestamptz,
  constraint enemy_bot_profiles_state_check check (
    (status = 'active' and total_points > 0 and destroyed_at is null)
    or
    (status = 'destroyed' and total_points = 0 and destroyed_at is not null)
  )
);

alter table public.enemy_bot_profiles enable row level security;
revoke all on table public.enemy_bot_profiles from public, anon, authenticated;
grant select on table public.enemy_bot_profiles to authenticated;

drop policy if exists "Signed-in users can read enemy bot profiles" on public.enemy_bot_profiles;
create policy "Signed-in users can read enemy bot profiles"
  on public.enemy_bot_profiles
  for select
  to authenticated
  using (auth.uid() is not null);

create table if not exists private.enemy_bot_settings (
  id boolean primary key default true check (id is true),
  enabled boolean not null default false,
  challenge_cycle interval not null default interval '72 hours',
  challenge_expiry interval not null default interval '72 hours',
  challenge_immunity interval not null default interval '7 days',
  sabotage_cooldown interval not null default interval '48 hours',
  last_challenge_cycle_at timestamptz,
  initialized_at timestamptz,
  updated_at timestamptz not null default pg_catalog.now()
);

alter table private.enemy_bot_settings enable row level security;
revoke all on table private.enemy_bot_settings from public, anon, authenticated;

insert into private.enemy_bot_settings(id, enabled)
values (true, false)
on conflict (id) do nothing;

create table if not exists private.enemy_bot_challenge_configs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  game_code text not null,
  difficulty text not null check (difficulty in ('facile', 'medio', 'alto')),
  score_min integer not null,
  score_max integer not null,
  enabled boolean not null default false,
  created_at timestamptz not null default pg_catalog.now(),
  constraint enemy_bot_challenge_score_range_check check (score_min >= 0 and score_max >= score_min),
  unique (game_code, difficulty)
);

alter table private.enemy_bot_challenge_configs enable row level security;
revoke all on table private.enemy_bot_challenge_configs from public, anon, authenticated;

create table if not exists private.enemy_bot_challenges (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete restrict,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  game_code text not null,
  difficulty text not null check (difficulty in ('facile', 'medio', 'alto')),
  bot_score_snapshot integer not null check (bot_score_snapshot >= 0),
  user_score integer,
  status text not null default 'pending'
    check (status in ('pending', 'user_won', 'bot_won', 'no_participation', 'cancelled')),
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  resolved_at timestamptz,
  game_session_id uuid,
  constraint enemy_bot_challenge_resolution_check check (
    (status = 'pending' and resolved_at is null)
    or
    (status <> 'pending' and resolved_at is not null)
  )
);

create index if not exists enemy_bot_challenges_target_history_idx
  on private.enemy_bot_challenges(target_user_id, created_at desc);
create index if not exists enemy_bot_challenges_expiry_idx
  on private.enemy_bot_challenges(expires_at)
  where status = 'pending';
create unique index if not exists enemy_bot_one_pending_challenge_per_player_idx
  on private.enemy_bot_challenges(target_user_id)
  where status = 'pending';

alter table private.enemy_bot_challenges enable row level security;
revoke all on table private.enemy_bot_challenges from public, anon, authenticated;

create table if not exists private.enemy_bot_point_ledger (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete restrict,
  event_type text not null check (event_type in (
    'challenge_win',
    'challenge_loss',
    'challenge_no_participation',
    'sabotage_macumba',
    'sabotage_sbugbata',
    'sabotage_other',
    'sabotage_recovery'
  )),
  requested_delta integer not null,
  applied_delta integer not null,
  points_before integer not null check (points_before >= 0),
  points_after integer not null check (points_after >= 0),
  challenge_id uuid references private.enemy_bot_challenges(id) on delete set null,
  reference_id uuid,
  idempotency_key text not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (bot_id, idempotency_key)
);

alter table private.enemy_bot_point_ledger enable row level security;
revoke all on table private.enemy_bot_point_ledger from public, anon, authenticated;

create table if not exists private.enemy_bot_user_point_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  challenge_id uuid not null unique references private.enemy_bot_challenges(id) on delete cascade,
  points_removed integer not null check (points_removed >= 0),
  created_at timestamptz not null default pg_catalog.now()
);

alter table private.enemy_bot_user_point_events enable row level security;
revoke all on table private.enemy_bot_user_point_events from public, anon, authenticated;

create table if not exists private.enemy_bot_sabotage_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete restrict,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  ability_code text not null,
  points_removed integer not null default 0 check (points_removed >= 0),
  bot_points_awarded integer not null default 0 check (bot_points_awarded >= 0),
  ability_effect_id uuid references public.ability_effect_log(id) on delete set null,
  success boolean not null default true,
  blocked_reason text,
  idempotency_key text not null,
  created_at timestamptz not null default pg_catalog.now(),
  unique (bot_id, idempotency_key)
);

create index if not exists enemy_bot_sabotage_target_history_idx
  on private.enemy_bot_sabotage_events(target_user_id, created_at desc)
  where success;

alter table private.enemy_bot_sabotage_events enable row level security;
revoke all on table private.enemy_bot_sabotage_events from public, anon, authenticated;

create table if not exists private.enemy_bot_macumba_targets (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete restrict,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  sabotage_event_id uuid not null unique references private.enemy_bot_sabotage_events(id) on delete restrict,
  activated_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'expired', 'cancelled'))
);

create unique index if not exists enemy_bot_one_active_macumba_per_target_idx
  on private.enemy_bot_macumba_targets(target_user_id)
  where status = 'active';

alter table private.enemy_bot_macumba_targets enable row level security;
revoke all on table private.enemy_bot_macumba_targets from public, anon, authenticated;

create table if not exists private.enemy_bot_inventory (
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete cascade,
  ability_code text not null references public.ability_catalog(code) on delete restrict,
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (bot_id, ability_code)
);

alter table private.enemy_bot_inventory enable row level security;
revoke all on table private.enemy_bot_inventory from public, anon, authenticated;

alter table public.challenge_runs
  add column if not exists macumba_bot_id uuid
  references public.enemy_bot_profiles(id) on delete set null;

create or replace function private.enemy_bot_add_points(
  p_bot_id uuid,
  p_delta integer,
  p_event_type text,
  p_idempotency_key text,
  p_challenge_id uuid default null,
  p_reference_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_existing private.enemy_bot_point_ledger%rowtype;
  v_after integer;
  v_applied integer;
begin
  if p_bot_id is null or p_delta = 0 or nullif(pg_catalog.btrim(p_idempotency_key), '') is null then
    raise exception 'Parametri di accredito/punteggio del bot non validi.';
  end if;

  -- Serialize all score changes for one bot before checking the idempotency
  -- ledger. A concurrent retry therefore sees the committed first entry.
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('applied', false, 'reason', 'bot_not_active');
  end if;

  select * into v_existing
  from private.enemy_bot_point_ledger
  where bot_id = p_bot_id and idempotency_key = p_idempotency_key;

  if found then
    return pg_catalog.jsonb_build_object(
      'applied', true,
      'duplicate', true,
      'points_before', v_existing.points_before,
      'points_after', v_existing.points_after,
      'applied_delta', v_existing.applied_delta
    );
  end if;

  v_after := greatest(0, v_bot.total_points + p_delta);
  v_applied := v_after - v_bot.total_points;

  update public.enemy_bot_profiles
  set total_points = v_after,
      status = case when v_after = 0 then 'destroyed' else 'active' end,
      destroyed_at = case when v_after = 0 then pg_catalog.now() else null end,
      updated_at = pg_catalog.now()
  where id = p_bot_id;

  if v_after = 0 then
    update private.enemy_bot_challenges
    set status = 'cancelled',
        resolved_at = pg_catalog.now()
    where bot_id = p_bot_id
      and status = 'pending';

    update private.enemy_bot_macumba_targets
    set status = 'cancelled'
    where bot_id = p_bot_id
      and status = 'active';
  end if;

  insert into private.enemy_bot_point_ledger(
    bot_id, event_type, requested_delta, applied_delta,
    points_before, points_after, challenge_id, reference_id, idempotency_key
  )
  values (
    p_bot_id, p_event_type, p_delta, v_applied,
    v_bot.total_points, v_after, p_challenge_id, p_reference_id, p_idempotency_key
  );

  return pg_catalog.jsonb_build_object(
    'applied', true,
    'duplicate', false,
    'points_before', v_bot.total_points,
    'points_after', v_after,
    'applied_delta', v_applied,
    'destroyed', v_after = 0
  );
end;
$function$;

revoke all on function private.enemy_bot_add_points(uuid, integer, text, text, uuid, uuid)
  from public, anon, authenticated;

create or replace function private.initialize_enemy_bots()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_top_score integer;
  v_initial_points integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:enemy-bots:initialize', 0)
  );

  if exists (select 1 from public.enemy_bot_profiles) then
    return pg_catalog.jsonb_build_object('initialized', false, 'reason', 'already_initialized');
  end if;

  select coalesce(pg_catalog.max(total_points), 0)
  into v_top_score
  from public.leaderboard;

  if v_top_score <= 0 then
    return pg_catalog.jsonb_build_object('initialized', false, 'reason', 'leaderboard_has_no_points');
  end if;

  -- Round half-points upward so a leader with one point does not create
  -- a bot that starts at zero and is immediately destroyed.
  v_initial_points := pg_catalog.ceil(v_top_score::numeric / 2)::integer;

  insert into public.enemy_bot_profiles(
    bot_code, display_name, avatar_key, personality,
    total_points, initial_points, status, destroyed_at
  )
  values
    ('sergente_sbu', 'Sergente Sbu', 'sergente-sbu', 'Aggressivo e imprevedibile',
      v_initial_points, v_initial_points, 'active', null),
    ('tenente_gba', 'Tenente Gba', 'tenente-gba', 'Prudente e strategico',
      v_initial_points, v_initial_points, 'active', null);

  update private.enemy_bot_settings
  set initialized_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where id is true;

  return pg_catalog.jsonb_build_object(
    'initialized', true,
    'leader_points_snapshot', v_top_score,
    'initial_bot_points', v_initial_points
  );
end;
$function$;

revoke all on function private.initialize_enemy_bots() from public, anon, authenticated;

create or replace function private.enemy_bot_sabotage_available(p_target_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_cooldown interval;
begin
  if p_target_user_id is null then return false; end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  select sabotage_cooldown into v_cooldown
  from private.enemy_bot_settings
  where id is true;

  return not exists (
    select 1
    from private.enemy_bot_sabotage_events e
    where e.target_user_id = p_target_user_id
      and e.success
      and e.created_at > pg_catalog.now() - coalesce(v_cooldown, interval '48 hours')
  );
end;
$function$;

revoke all on function private.enemy_bot_sabotage_available(uuid) from public, anon, authenticated;

create or replace function private.enemy_bot_record_sabotage_success(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_ability_code text,
  p_points_removed integer,
  p_idempotency_key text,
  p_ability_effect_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.enemy_bot_sabotage_events%rowtype;
  v_bot public.enemy_bot_profiles%rowtype;
  v_award integer;
  v_event_type text;
  v_score_result jsonb;
begin
  if p_points_removed < 0 or nullif(pg_catalog.btrim(p_idempotency_key), '') is null then
    raise exception 'Dati sabotaggio bot non validi.';
  end if;

  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('success', false, 'reason', 'bot_not_active');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  select * into v_event
  from private.enemy_bot_sabotage_events
  where bot_id = p_bot_id and idempotency_key = p_idempotency_key;

  if found then
    return pg_catalog.jsonb_build_object(
      'success', v_event.success,
      'duplicate', true,
      'points_awarded', v_event.bot_points_awarded,
      'event_id', v_event.id
    );
  end if;

  if exists (
    select 1
    from private.enemy_bot_sabotage_events recent
    where recent.target_user_id = p_target_user_id
      and recent.success
      and recent.created_at > pg_catalog.now() - interval '48 hours'
  ) then
    return pg_catalog.jsonb_build_object(
      'success', false,
      'reason', 'target_sabotage_cooldown',
      'points_awarded', 0
    );
  end if;

  v_award := case
    when p_ability_code in ('macumba', 'sbugbata_finale', 'sbugbata_tecnofolle')
      then p_points_removed
    else 30
  end;

  v_event_type := case
    when p_ability_code = 'macumba' then 'sabotage_macumba'
    when p_ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle') then 'sabotage_sbugbata'
    else 'sabotage_other'
  end;

  insert into private.enemy_bot_sabotage_events(
    bot_id, target_user_id, ability_code, points_removed,
    bot_points_awarded, ability_effect_id, success, idempotency_key
  )
  values (
    p_bot_id, p_target_user_id, p_ability_code, p_points_removed,
    0, p_ability_effect_id, true, p_idempotency_key
  )
  returning * into v_event;

  if v_award > 0 then
    v_score_result := private.enemy_bot_add_points(
      p_bot_id,
      v_award,
      v_event_type,
      'sabotage:' || v_event.id::text,
      null,
      v_event.id
    );

    update private.enemy_bot_sabotage_events
    set bot_points_awarded = coalesce((v_score_result ->> 'applied_delta')::integer, 0)
    where id = v_event.id;
  end if;

  return pg_catalog.jsonb_build_object(
    'success', true,
    'duplicate', false,
    'points_awarded', v_award,
    'event_id', v_event.id
  );
end;
$function$;

revoke all on function private.enemy_bot_record_sabotage_success(uuid, uuid, text, integer, text, uuid)
  from public, anon, authenticated;

create or replace function private.activate_enemy_bot_macumba(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_event jsonb;
  v_event_id uuid;
begin
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('activated', false, 'reason', 'bot_not_active');
  end if;

  if p_target_user_id is null then
    raise exception 'Bersaglio Macumba non valido.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  if exists (
    select 1 from private.enemy_bot_sabotage_events e
    where e.target_user_id = p_target_user_id
      and e.success
      and e.created_at > pg_catalog.now() - interval '48 hours'
  ) then
    return pg_catalog.jsonb_build_object('activated', false, 'reason', 'target_sabotage_cooldown');
  end if;

  select username into v_target_name
  from public.profiles
  where id = p_target_user_id
  for update;

  if not found then
    raise exception 'Giocatore bersaglio non trovato.';
  end if;

  update private.enemy_bot_macumba_targets
  set status = 'expired'
  where target_user_id = p_target_user_id
    and status = 'active'
    and expires_at <= pg_catalog.now();

  if exists (
    select 1
    from public.user_abilities ua
    where ua.target_user_id = p_target_user_id
      and ua.ability_code = 'macumba'
      and ua.status = 'active'
      and ua.expires_at > pg_catalog.now()
  ) or exists (
    select 1
    from private.enemy_bot_macumba_targets mt
    where mt.target_user_id = p_target_user_id
      and mt.status = 'active'
      and mt.expires_at > pg_catalog.now()
  ) then
    return pg_catalog.jsonb_build_object('activated', false, 'reason', 'macumba_already_active');
  end if;

  if private.consume_non_e_dignitoso(p_target_user_id) then
    perform private.notify_ability_attack(p_target_user_id, 'macumba', true);
    return pg_catalog.jsonb_build_object('activated', false, 'blocked', true, 'reason', 'non_e_dignitoso');
  end if;

  v_event := private.enemy_bot_record_sabotage_success(
    p_bot_id, p_target_user_id, 'macumba', 0, p_idempotency_key, null
  );
  if coalesce((v_event ->> 'success')::boolean, false) is not true then
    return pg_catalog.jsonb_build_object('activated', false, 'reason', v_event ->> 'reason');
  end if;

  v_event_id := (v_event ->> 'event_id')::uuid;

  insert into private.enemy_bot_macumba_targets(
    bot_id, target_user_id, sabotage_event_id, activated_at, expires_at, status
  )
  values (
    p_bot_id, p_target_user_id, v_event_id,
    pg_catalog.now(), pg_catalog.now() + interval '1 month', 'active'
  );

  perform private.notify_ability_attack(p_target_user_id, 'macumba', false);

  return pg_catalog.jsonb_build_object(
    'activated', true,
    'ability', 'macumba',
    'target_username', v_target_name,
    'expires_at', pg_catalog.now() + interval '1 month'
  );
end;
$function$;

revoke all on function private.activate_enemy_bot_macumba(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.enemy_bot_credit_macumba_points(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_points_removed integer,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_target private.enemy_bot_macumba_targets%rowtype;
  v_result jsonb;
begin
  if p_points_removed <= 0 then
    return pg_catalog.jsonb_build_object('credited', false, 'reason', 'no_points_removed');
  end if;

  select * into v_target
  from private.enemy_bot_macumba_targets
  where bot_id = p_bot_id
    and target_user_id = p_target_user_id
    and status = 'active'
    and expires_at > pg_catalog.now()
  order by activated_at desc
  limit 1
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('credited', false, 'reason', 'macumba_not_active');
  end if;

  v_result := private.enemy_bot_add_points(
    p_bot_id,
    p_points_removed,
    'sabotage_macumba',
    p_idempotency_key,
    null,
    v_target.sabotage_event_id
  );

  if coalesce((v_result ->> 'duplicate')::boolean, false) is not true then
    update private.enemy_bot_sabotage_events
    set points_removed = points_removed + p_points_removed,
        bot_points_awarded = bot_points_awarded + coalesce((v_result ->> 'applied_delta')::integer, 0)
    where id = v_target.sabotage_event_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'credited', coalesce((v_result ->> 'applied')::boolean, false),
    'points_awarded', coalesce((v_result ->> 'applied_delta')::integer, 0)
  );
end;
$function$;

revoke all on function private.enemy_bot_credit_macumba_points(uuid, uuid, integer, text)
  from public, anon, authenticated;

create or replace function private.capture_challenge_run_macumba()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_human record;
  v_bot record;
  v_has_human boolean := false;
  v_has_bot boolean := false;
begin
  new.macumba_source_user_id := null;
  new.macumba_ability_id := null;
  new.macumba_bot_id := null;

  if new.user_id is null then
    new.macumba_applied := false;
    return new;
  end if;

  select ua.user_id, ua.id, ua.activated_at
  into v_human
  from public.user_abilities ua
  where ua.target_user_id = new.user_id
    and ua.ability_code = 'macumba'
    and ua.status = 'active'
    and ua.expires_at > pg_catalog.now()
  order by ua.activated_at asc nulls last, ua.purchased_at asc, ua.id asc
  limit 1;
  v_has_human := found;

  select mt.bot_id, mt.activated_at
  into v_bot
  from private.enemy_bot_macumba_targets mt
  where mt.target_user_id = new.user_id
    and mt.status = 'active'
    and mt.expires_at > pg_catalog.now()
  order by mt.activated_at asc, mt.id asc
  limit 1;
  v_has_bot := found;

  if v_has_human and v_has_bot then
    if v_bot.activated_at < v_human.activated_at then
      new.macumba_bot_id := v_bot.bot_id;
    else
      new.macumba_source_user_id := v_human.user_id;
      new.macumba_ability_id := v_human.id;
    end if;
  elsif v_has_human then
    new.macumba_source_user_id := v_human.user_id;
    new.macumba_ability_id := v_human.id;
  elsif v_has_bot then
    new.macumba_bot_id := v_bot.bot_id;
  end if;

  new.macumba_applied :=
    new.macumba_source_user_id is not null
    or new.macumba_bot_id is not null;

  return new;
end;
$function$;

revoke all on function private.capture_challenge_run_macumba() from public, anon, authenticated;

create or replace function private.transfer_macumba_challenge_answer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.challenge_runs%rowtype;
begin
  new.macumba_points_transferred := 0;

  if exists (
    select 1
    from public.challenge_run_answers a
    where a.run_id = new.run_id
      and a.question_id = new.question_id
  ) then
    return new;
  end if;

  select * into v_run
  from public.challenge_runs
  where id = new.run_id
  for update;

  if not found or not v_run.macumba_applied then
    return new;
  end if;

  if v_run.macumba_bot_id is not null then
    if coalesce((
      private.enemy_bot_credit_macumba_points(
        v_run.macumba_bot_id,
        v_run.user_id,
        1,
        'macumba-answer:' || new.run_id::text || ':' || new.question_id::text
      ) ->> 'credited'
    )::boolean, false) then
      new.macumba_points_transferred := 1;
    end if;
  elsif v_run.macumba_source_user_id is not null
    and v_run.macumba_ability_id is not null then
    if private.transfer_macumba_point(
      v_run.macumba_source_user_id,
      v_run.user_id,
      v_run.macumba_ability_id,
      'Sfida a quiz'
    ) then
      new.macumba_points_transferred := 1;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.transfer_macumba_challenge_answer() from public, anon, authenticated;

create or replace function private.execute_enemy_bot_stalking(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_answer_count integer := 0;
  v_result jsonb;
begin
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'bot_not_active');
  end if;

  if p_target_user_id is null or nullif(pg_catalog.btrim(p_idempotency_key), '') is null then
    raise exception 'Parametri Stalking non validi.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  select p.username into v_target_name
  from public.profiles p
  where p.id = p_target_user_id
  for update;

  if not found then
    raise exception 'Giocatore bersaglio non trovato.';
  end if;

  if exists (
    select 1
    from private.enemy_bot_sabotage_events e
    where e.bot_id = p_bot_id
      and e.idempotency_key = p_idempotency_key
  ) then
    return pg_catalog.jsonb_build_object('executed', true, 'duplicate', true);
  end if;

  if not private.enemy_bot_sabotage_available(p_target_user_id) then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'target_sabotage_cooldown');
  end if;

  if private.consume_non_e_dignitoso(p_target_user_id) then
    perform private.notify_ability_attack(p_target_user_id, 'stalking', true);
    return pg_catalog.jsonb_build_object('executed', false, 'blocked', true, 'reason', 'non_e_dignitoso');
  end if;

  select pg_catalog.count(*)::integer
  into v_answer_count
  from public.answers a
  where a.user_id = p_target_user_id;

  v_result := private.enemy_bot_record_sabotage_success(
    p_bot_id, p_target_user_id, 'stalking', 0, p_idempotency_key, null
  );

  if coalesce((v_result ->> 'success')::boolean, false) is not true then
    return pg_catalog.jsonb_build_object(
      'executed', false,
      'reason', coalesce(v_result ->> 'reason', 'sabotage_not_recorded')
    );
  end if;

  perform private.notify_ability_attack(p_target_user_id, 'stalking', false);

  return pg_catalog.jsonb_build_object(
    'executed', true,
    'duplicate', false,
    'target_username', v_target_name,
    'answers_scanned', v_answer_count,
    'points_awarded', v_result -> 'points_awarded'
  );
end;
$function$;

revoke all on function private.execute_enemy_bot_stalking(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.execute_enemy_bot_smarmellata(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_target record;
  v_result jsonb;
begin
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'bot_not_active');
  end if;

  if p_target_user_id is null or nullif(pg_catalog.btrim(p_idempotency_key), '') is null then
    raise exception 'Parametri Smarmellata non validi.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  perform 1
  from public.profiles p
  where p.id = p_target_user_id
  for update;

  if not found then
    raise exception 'Giocatore bersaglio non trovato.';
  end if;

  if exists (
    select 1
    from private.enemy_bot_sabotage_events e
    where e.bot_id = p_bot_id
      and e.idempotency_key = p_idempotency_key
  ) then
    return pg_catalog.jsonb_build_object('executed', true, 'duplicate', true);
  end if;

  if not private.enemy_bot_sabotage_available(p_target_user_id) then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'target_sabotage_cooldown');
  end if;

  if exists (
    select 1
    from private.smarmellata_shield_log shield
    where shield.target_user_id = p_target_user_id
      and shield.created_at > pg_catalog.now() - interval '3 days'
      and shield.shield_invalidated_at is null
  ) then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'smarmellata_shield_active');
  end if;

  select
    e.id,
    e.user_id,
    e.stake,
    b.id as bet_id,
    b.title as bet_title,
    p.username as target_username
  into v_target
  from public.betting_entries e
  join public.betting_questions b on b.id = e.bet_id
  join public.profiles p on p.id = e.user_id
  where e.user_id = p_target_user_id
    and not e.voided
    and b.status = 'open'
    and b.closes_at > pg_catalog.now()
  order by e.stake desc, e.submitted_at asc, e.id
  limit 1
  for update of e, b skip locked;

  if not found then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'no_open_bet_to_cancel');
  end if;

  if private.consume_non_e_dignitoso(p_target_user_id) then
    perform private.notify_ability_attack(p_target_user_id, 'smarmellata', true);
    return pg_catalog.jsonb_build_object('executed', false, 'blocked', true, 'reason', 'non_e_dignitoso');
  end if;

  update public.betting_entries
  set voided = true,
      voided_by = null,
      voided_at = pg_catalog.now(),
      is_winner = null,
      payout = stake
  where id = v_target.id;

  update public.bet_wallets
  set balance = balance + v_target.stake,
      updated_at = pg_catalog.now()
  where user_id = p_target_user_id;

  update public.leaderboard
  set total_points = total_points - v_target.stake
  where user_id = p_target_user_id;

  insert into public.bet_transactions(
    user_id, bet_id, amount, transaction_type, note
  )
  values (
    p_target_user_id,
    v_target.bet_id,
    v_target.stake,
    'refund',
    'Smarmellata: puntata annullata su ' || v_target.bet_title
  );

  insert into private.smarmellata_shield_log(
    ability_instance_id, source_user_id, target_user_id
  )
  values (null, null, p_target_user_id);

  v_result := private.enemy_bot_record_sabotage_success(
    p_bot_id, p_target_user_id, 'smarmellata', 0, p_idempotency_key, null
  );

  if coalesce((v_result ->> 'success')::boolean, false) is not true then
    raise exception 'Smarmellata riuscita ma impossibile registrare il sabotaggio.';
  end if;

  perform private.notify_ability_attack(p_target_user_id, 'smarmellata', false);

  return pg_catalog.jsonb_build_object(
    'executed', true,
    'duplicate', false,
    'target_username', v_target.target_username,
    'bet_title', v_target.bet_title,
    'stake_refunded', v_target.stake,
    'points_awarded', v_result -> 'points_awarded'
  );
end;
$function$;

revoke all on function private.execute_enemy_bot_smarmellata(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.execute_enemy_bot_sbugbata(
  p_bot_id uuid,
  p_attack_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_user record;
  v_points_to_remove integer;
  v_affected integer := 0;
  v_shields_used integer := 0;
  v_total_lost integer := 0;
  v_effect_id uuid;
  v_result jsonb;
begin
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'bot_not_active');
  end if;

  if nullif(pg_catalog.btrim(p_attack_key), '') is null then
    raise exception 'Chiave attacco Sbugbata non valida.';
  end if;

  if exists (
    select 1
    from private.enemy_bot_sabotage_events e
    where e.bot_id = p_bot_id
      and pg_catalog.left(e.idempotency_key, pg_catalog.length(p_attack_key) + 1) = p_attack_key || ':'
  ) then
    return pg_catalog.jsonb_build_object('executed', true, 'duplicate', true);
  end if;

  for v_user in
    select lb.user_id, lb.total_points
    from public.leaderboard lb
    where lb.total_points > 0
    order by lb.user_id
    for update
  loop
    if not private.enemy_bot_sabotage_available(v_user.user_id) then
      continue;
    end if;

    if exists (
      select 1
      from public.ability_effect_log previous_hit
      where previous_hit.target_user_id = v_user.user_id
        and previous_hit.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
        and previous_hit.created_at > pg_catalog.now() - interval '3 days'
        and previous_hit.shield_invalidated_at is null
    ) then
      v_shields_used := v_shields_used + 1;
      insert into public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      values (
        v_user.user_id,
        'ability_attack',
        'SCUDO ATTIVO: SBUGBATA FINALE RESPINTA',
        'Hai subito una Sbugbata finale negli ultimi tre giorni. Il tuo scudo automatico è ancora attivo: i tuoi punti restano intatti.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );
      continue;
    end if;

    if private.consume_non_e_dignitoso(v_user.user_id) then
      v_shields_used := v_shields_used + 1;
      perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', true);
      continue;
    end if;

    v_points_to_remove := pg_catalog.ceil(
      greatest(v_user.total_points, 0)::numeric / 2
    )::integer;

    if v_points_to_remove <= 0 then
      continue;
    end if;

    update public.leaderboard
    set total_points = greatest(0, total_points - v_points_to_remove)
    where user_id = v_user.user_id;

    insert into public.ability_effect_log(
      ability_code, ability_instance_id, source_user_id,
      target_user_id, points_removed
    )
    values (
      'sbugbata_finale', null, null,
      v_user.user_id, v_points_to_remove
    )
    returning id into v_effect_id;

    perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', false);

    v_result := private.enemy_bot_record_sabotage_success(
      p_bot_id,
      v_user.user_id,
      'sbugbata_finale',
      v_points_to_remove,
      p_attack_key || ':' || v_user.user_id::text,
      v_effect_id
    );

    if coalesce((v_result ->> 'success')::boolean, false) then
      v_affected := v_affected + 1;
      v_total_lost := v_total_lost + v_points_to_remove;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object(
    'executed', true,
    'affected_users', v_affected,
    'shields_used', v_shields_used,
    'points_removed', v_total_lost
  );
end;
$function$;

revoke all on function private.execute_enemy_bot_sbugbata(uuid, text)
  from public, anon, authenticated;

create or replace function private.reverse_enemy_bot_sbugbata_on_recovery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_event private.enemy_bot_sabotage_events%rowtype;
  v_result jsonb;
  v_recovered integer;
begin
  if old.recovered_at is not null or new.recovered_at is null then
    return new;
  end if;

  select * into v_event
  from private.enemy_bot_sabotage_events
  where ability_effect_id = new.id
    and success
    and ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
  limit 1;

  if not found or v_event.bot_points_awarded <= 0 then
    return new;
  end if;

  v_recovered := least(new.points_removed, v_event.bot_points_awarded);

  v_result := private.enemy_bot_add_points(
    v_event.bot_id,
    -v_recovered,
    'sabotage_recovery',
    'sbugbata-recovery:' || v_event.id::text,
    null,
    v_event.id
  );

  update private.enemy_bot_sabotage_events
  set bot_points_awarded = greatest(
    0, bot_points_awarded - greatest(
      0, -coalesce((v_result ->> 'applied_delta')::integer, 0)
    )
  )
  where id = v_event.id;

  return new;
end;
$function$;

revoke all on function private.reverse_enemy_bot_sbugbata_on_recovery()
  from public, anon, authenticated;

drop trigger if exists reverse_enemy_bot_sbugbata_on_recovery on public.ability_effect_log;
create trigger reverse_enemy_bot_sbugbata_on_recovery
after update of recovered_at on public.ability_effect_log
for each row
when (old.recovered_at is null and new.recovered_at is not null)
execute function private.reverse_enemy_bot_sbugbata_on_recovery();

create or replace function private.execute_enemy_bot_sbugbata_tecnofolle(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_attack_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_target_points integer;
  v_points_to_remove integer;
  v_effect_id uuid;
  v_result jsonb;
begin
  select * into v_bot
  from public.enemy_bot_profiles
  where id = p_bot_id
  for update;

  if not found or v_bot.status <> 'active' then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'bot_not_active');
  end if;

  if p_target_user_id is null or nullif(pg_catalog.btrim(p_attack_key), '') is null then
    raise exception 'Parametri Sbugbata Tecnofolle non validi.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  select p.username into v_target_name
  from public.profiles p
  where p.id = p_target_user_id
  for update;

  if not found then
    raise exception 'Giocatore bersaglio non trovato.';
  end if;

  if exists (
    select 1
    from private.enemy_bot_sabotage_events e
    where e.bot_id = p_bot_id
      and e.idempotency_key = p_attack_key
  ) then
    return pg_catalog.jsonb_build_object('executed', true, 'duplicate', true);
  end if;

  if not private.enemy_bot_sabotage_available(p_target_user_id) then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'target_sabotage_cooldown');
  end if;

  select greatest(coalesce(lb.total_points, 0), 0)
  into v_target_points
  from public.leaderboard lb
  where lb.user_id = p_target_user_id
  for update;

  if not found or v_target_points <= 0 then
    return pg_catalog.jsonb_build_object('executed', false, 'reason', 'target_has_no_points');
  end if;

  if exists (
    select 1
    from public.ability_effect_log previous_hit
    where previous_hit.target_user_id = p_target_user_id
      and previous_hit.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
      and previous_hit.created_at > pg_catalog.now() - interval '3 days'
      and previous_hit.shield_invalidated_at is null
  ) then
    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    )
    values (
      p_target_user_id,
      'ability_attack',
      'SCUDO ATTIVO: SBUGBATA TECNOFOLLE RESPINTA',
      'Hai subito una Sbugbata Finale o una Sbugbata Tecnofolle negli ultimi tre giorni. Il tuo scudo automatico Sbugbata è ancora attivo: la tua Aura resta intatta.',
      'ability_attack',
      pg_catalog.gen_random_uuid()
    );

    return pg_catalog.jsonb_build_object('executed', false, 'blocked', true, 'reason', 'sbugbata_shield_active');
  end if;

  if private.consume_non_e_dignitoso(p_target_user_id) then
    perform private.notify_ability_attack(p_target_user_id, 'sbugbata_tecnofolle', true);
    return pg_catalog.jsonb_build_object('executed', false, 'blocked', true, 'reason', 'non_e_dignitoso');
  end if;

  -- Three standard Sbugbate represent 3 x 50% of current Aura, capped at the
  -- entire available balance so the user can never be taken below zero.
  v_points_to_remove := least(
    greatest(v_target_points, 0)::bigint,
    ceil(greatest(v_target_points, 0)::numeric / 2)::bigint * 3
  )::integer;

  update public.leaderboard
  set total_points = greatest(0, total_points - v_points_to_remove)
  where user_id = p_target_user_id;

  insert into public.ability_effect_log(
    ability_code, ability_instance_id, source_user_id,
    target_user_id, points_removed
  )
  values (
    'sbugbata_tecnofolle', null, null,
    p_target_user_id, v_points_to_remove
  )
  returning id into v_effect_id;

  v_result := private.enemy_bot_record_sabotage_success(
    p_bot_id,
    p_target_user_id,
    'sbugbata_tecnofolle',
    v_points_to_remove,
    p_attack_key,
    v_effect_id
  );

  if coalesce((v_result ->> 'success')::boolean, false) is not true then
    raise exception 'Sbugbata Tecnofolle riuscita ma impossibile registrare il sabotaggio.';
  end if;

  perform private.notify_ability_attack(p_target_user_id, 'sbugbata_tecnofolle', false);

  return pg_catalog.jsonb_build_object(
    'executed', true,
    'duplicate', false,
    'target_username', v_target_name,
    'points_removed', v_points_to_remove,
    'points_awarded', v_result -> 'points_awarded'
  );
end;
$function$;

revoke all on function private.execute_enemy_bot_sbugbata_tecnofolle(uuid, uuid, text)
  from public, anon, authenticated;

create or replace function private.resolve_enemy_bot_challenge(
  p_challenge_id uuid,
  p_user_score integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_challenge private.enemy_bot_challenges%rowtype;
  v_bot_delta integer;
  v_event_type text;
  v_status text;
  v_points_result jsonb;
begin
  select * into v_challenge
  from private.enemy_bot_challenges
  where id = p_challenge_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('resolved', false, 'reason', 'challenge_not_found');
  end if;

  if v_challenge.status <> 'pending' then
    return pg_catalog.jsonb_build_object('resolved', true, 'duplicate', true, 'status', v_challenge.status);
  end if;

  if p_user_score < 0 then
    raise exception 'Il punteggio della sfida non può essere negativo.';
  end if;

  if p_user_score is null then
    if v_challenge.expires_at > pg_catalog.now() then
      return pg_catalog.jsonb_build_object('resolved', false, 'reason', 'challenge_not_expired');
    end if;

    v_status := 'no_participation';
    v_bot_delta := 150;
    v_event_type := 'challenge_no_participation';

    insert into private.enemy_bot_user_point_events(
      target_user_id, challenge_id, points_removed
    )
    values (v_challenge.target_user_id, v_challenge.id, 50)
    on conflict (challenge_id) do nothing;

    if found then
      update public.leaderboard
      set total_points = greatest(0, total_points - 50)
      where user_id = v_challenge.target_user_id;
    end if;
  elsif p_user_score > v_challenge.bot_score_snapshot then
    v_status := 'user_won';
    v_bot_delta := -50;
    v_event_type := 'challenge_loss';
  else
    v_status := 'bot_won';
    v_bot_delta := 150;
    v_event_type := 'challenge_win';
  end if;

  v_points_result := private.enemy_bot_add_points(
    v_challenge.bot_id,
    v_bot_delta,
    v_event_type,
    'challenge:' || v_challenge.id::text || ':resolved',
    v_challenge.id,
    null
  );

  update private.enemy_bot_challenges
  set status = v_status,
      user_score = p_user_score,
      resolved_at = pg_catalog.now()
  where id = v_challenge.id;

  insert into public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id
  )
  values (
    v_challenge.target_user_id,
    'challenge',
    case v_status
      when 'user_won' then 'HAI SCONFITTO ' || (select display_name from public.enemy_bot_profiles where id = v_challenge.bot_id)
      when 'no_participation' then 'SFIDA PERSA PER INATTIVITÀ'
      else 'LA SFIDA È STATA VINTA DAL BOT'
    end,
    case v_status
      when 'user_won' then 'Hai superato il punteggio del bot. Il bot perde 50 punti.'
      when 'no_participation' then 'Non hai completato la sfida entro 72 ore: hai perso 50 punti e il bot ne guadagna 150.'
      else 'Il tuo punteggio non ha superato quello del bot. Il bot guadagna 150 punti.'
    end,
    'challenge',
    v_challenge.id
  );

  return pg_catalog.jsonb_build_object(
    'resolved', true,
    'status', v_status,
    'bot_delta', v_bot_delta,
    'bot_score', v_points_result -> 'points_after'
  );
end;
$function$;

revoke all on function private.resolve_enemy_bot_challenge(uuid, integer)
  from public, anon, authenticated;

create or replace function private.expire_enemy_bot_challenges()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_challenge record;
  v_count integer := 0;
begin
  for v_challenge in
    select id
    from private.enemy_bot_challenges
    where status = 'pending'
      and expires_at <= pg_catalog.now()
    order by expires_at
    for update skip locked
  loop
    perform private.resolve_enemy_bot_challenge(v_challenge.id, null);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$;

revoke all on function private.expire_enemy_bot_challenges() from public, anon, authenticated;

create or replace function private.create_enemy_bot_challenge_cycle()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings private.enemy_bot_settings%rowtype;
  v_bot record;
  v_target record;
  v_config record;
  v_score integer;
  v_challenge_id uuid;
  v_created integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:enemy-bots:challenge-cycle', 0)
  );

  select * into v_settings
  from private.enemy_bot_settings
  where id is true
  for update;

  if not found or not v_settings.enabled then
    return pg_catalog.jsonb_build_object('created', 0, 'reason', 'disabled');
  end if;

  if v_settings.initialized_at is null then
    perform private.initialize_enemy_bots();
    select * into v_settings
    from private.enemy_bot_settings
    where id is true
    for update;
  end if;

  if v_settings.initialized_at is null then
    return pg_catalog.jsonb_build_object('created', 0, 'reason', 'not_initialized');
  end if;

  if v_settings.last_challenge_cycle_at is not null
     and v_settings.last_challenge_cycle_at > pg_catalog.now() - v_settings.challenge_cycle then
    return pg_catalog.jsonb_build_object('created', 0, 'reason', 'cycle_not_due');
  end if;

  for v_bot in
    select id, bot_code, display_name
    from public.enemy_bot_profiles
    where status = 'active'
    order by bot_code
  loop
    select *
    into v_config
    from private.enemy_bot_challenge_configs
    where enabled
    order by pg_catalog.random()
    limit 1;

    if not found then
      return pg_catalog.jsonb_build_object(
        'created', v_created,
        'reason', 'challenge_score_profiles_not_configured'
      );
    end if;

    if v_bot.bot_code = 'tenente_gba' then
      select lb.user_id, lb.total_points, lb.username
      into v_target
      from public.leaderboard lb
      join public.profiles p on p.id = lb.user_id
      where lb.total_points >= 0
        and not exists (
          select 1
          from private.enemy_bot_challenges previous
          where previous.target_user_id = lb.user_id
            and previous.created_at > pg_catalog.now() - v_settings.challenge_immunity
        )
      order by lb.total_points desc, pg_catalog.lower(lb.username), lb.user_id
      limit 1;
    else
      select lb.user_id, lb.total_points, lb.username
      into v_target
      from public.leaderboard lb
      join public.profiles p on p.id = lb.user_id
      where lb.total_points >= 0
        and not exists (
          select 1
          from private.enemy_bot_challenges previous
          where previous.target_user_id = lb.user_id
            and previous.created_at > pg_catalog.now() - v_settings.challenge_immunity
        )
      order by pg_catalog.random()
      limit 1;
    end if;

    if not found then
      continue;
    end if;

    v_score := v_config.score_min
      + pg_catalog.floor(
          pg_catalog.random() * (v_config.score_max - v_config.score_min + 1)
        )::integer;

    insert into private.enemy_bot_challenges(
      bot_id, target_user_id, game_code, difficulty,
      bot_score_snapshot, status, created_at, expires_at
    )
    values (
      v_bot.id, v_target.user_id, v_config.game_code, v_config.difficulty,
      v_score, 'pending', pg_catalog.now(), pg_catalog.now() + v_settings.challenge_expiry
    )
    returning id into v_challenge_id;

    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    )
    values (
      v_target.user_id,
      'challenge',
      'NUOVA SFIDA: ' || v_bot.display_name,
      v_bot.display_name || ' ti ha sfidato a ' || v_config.game_code ||
        '. Difficoltà: ' || v_config.difficulty ||
        '. Punteggio da battere: ' || v_score ||
        '. Hai 72 ore per completare la sfida.',
      'challenge',
      v_challenge_id
    );

    v_created := v_created + 1;
  end loop;

  update private.enemy_bot_settings
  set last_challenge_cycle_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where id is true;

  return pg_catalog.jsonb_build_object('created', v_created);
end;
$function$;

revoke all on function private.create_enemy_bot_challenge_cycle() from public, anon, authenticated;

create or replace function public.get_my_enemy_bot_challenges()
returns table (
  id uuid,
  bot_name text,
  bot_code text,
  game_code text,
  difficulty text,
  bot_score integer,
  status text,
  created_at timestamptz,
  expires_at timestamptz,
  user_score integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    c.id,
    b.display_name,
    b.bot_code,
    c.game_code,
    c.difficulty,
    c.bot_score_snapshot,
    c.status,
    c.created_at,
    c.expires_at,
    c.user_score
  from private.enemy_bot_challenges c
  join public.enemy_bot_profiles b on b.id = c.bot_id
  where auth.uid() is not null
    and c.target_user_id = auth.uid()
  order by c.created_at desc
  limit 30;
$function$;

revoke all on function public.get_my_enemy_bot_challenges() from public, anon;
grant execute on function public.get_my_enemy_bot_challenges() to authenticated;

create or replace function private.run_enemy_bot_maintenance()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expired integer;
  v_cycle jsonb;
begin
  v_expired := private.expire_enemy_bot_challenges();
  v_cycle := private.create_enemy_bot_challenge_cycle();
  return pg_catalog.jsonb_build_object('expired', v_expired, 'cycle', v_cycle);
end;
$function$;

revoke all on function private.run_enemy_bot_maintenance() from public, anon, authenticated;

comment on table public.enemy_bot_profiles is
  'Profili virtuali dei bot nemici; non sono account Auth né profili umani.';
comment on table private.enemy_bot_point_ledger is
  'Registro idempotente e server-side delle variazioni di punteggio dei bot.';
comment on table private.enemy_bot_challenges is
  'Sfide tra giocatori reali e bot, con punteggio del bot fissato alla creazione.';
comment on table private.enemy_bot_sabotage_events is
  'Registro dei sabotaggi riusciti dei bot e del relativo limite condiviso di 48 ore.';
comment on table private.enemy_bot_macumba_targets is
  'Macumbe dei bot attive per un mese; ogni punto perso in una Sfida a quiz è trasferito al bot.';
