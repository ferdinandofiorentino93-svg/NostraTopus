-- Complete the enemy-bot challenge flow, autonomous action cadence and inventory.
-- Bot activation is performed separately after the updated client is deployed.

alter table private.enemy_bot_challenge_configs
  add column if not exists weight integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'private.enemy_bot_challenge_configs'::regclass
      and conname = 'enemy_bot_challenge_configs_weight_check'
  ) then
    alter table private.enemy_bot_challenge_configs
      add constraint enemy_bot_challenge_configs_weight_check
      check (weight between 1 and 1000);
  end if;
end;
$$;

alter table private.enemy_bot_settings
  add column if not exists sabotage_interval interval not null default interval '24 hours',
  add column if not exists inventory_refill_interval interval not null default interval '7 days',
  add column if not exists inventory_refill_quantity integer not null default 1,
  add column if not exists inventory_cap integer not null default 3,
  add column if not exists last_inventory_refill_at timestamptz;

create table if not exists private.enemy_bot_action_runs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  bot_id uuid not null references public.enemy_bot_profiles(id) on delete cascade,
  ability_code text,
  target_user_id uuid references public.profiles(id) on delete set null,
  status text not null check (status in ('succeeded', 'blocked', 'skipped', 'failed')),
  result jsonb not null default '{}'::jsonb,
  idempotency_key text not null unique,
  created_at timestamptz not null default pg_catalog.now()
);

create index if not exists enemy_bot_action_runs_bot_created_idx
  on private.enemy_bot_action_runs(bot_id, created_at desc);

create unique index if not exists enemy_bot_challenges_game_session_uidx
  on private.enemy_bot_challenges(game_session_id)
  where game_session_id is not null;

-- Bot challenge runs use the existing 90-second Trivia engine. The configured
-- scores are anchored to the observed player distribution: median 18, p25 10,
-- p75 31 over the recent sample.
insert into private.enemy_bot_challenge_configs(
  game_code, difficulty, score_min, score_max, enabled, weight
)
values
  ('trivia', 'facile', 8, 14, true, 45),
  ('trivia', 'medio', 15, 23, true, 40),
  ('trivia', 'alto', 24, 34, true, 15)
on conflict (game_code, difficulty) do update
set score_min = excluded.score_min,
    score_max = excluded.score_max,
    enabled = excluded.enabled,
    weight = excluded.weight;

-- Provision a finite initial stock. A weekly resupply later tops each item up
-- by one unit, never exceeding three units per item and bot.
insert into private.enemy_bot_inventory(bot_id, ability_code, quantity)
select b.id, stock.ability_code, qty.quantity
from public.enemy_bot_profiles b
cross join (
  values
    ('macumba'::text, 2, 1),
    ('stalking'::text, 2, 2),
    ('smarmellata'::text, 1, 2),
    ('sbugbata_finale'::text, 1, 1),
    ('sbugbata_tecnofolle'::text, 1, 1)
) as stock(ability_code, sbu_quantity, gba_quantity)
cross join lateral (
  select case when b.bot_code = 'sergente_sbu'
    then stock.sbu_quantity else stock.gba_quantity end as quantity
) qty
where b.status = 'active'
on conflict (bot_id, ability_code) do nothing;

update private.enemy_bot_settings
set challenge_cycle = interval '72 hours',
    challenge_expiry = interval '72 hours',
    challenge_immunity = interval '7 days',
    sabotage_cooldown = interval '48 hours',
    sabotage_interval = interval '24 hours',
    inventory_refill_interval = interval '7 days',
    inventory_refill_quantity = 1,
    inventory_cap = 3,
    last_inventory_refill_at = coalesce(last_inventory_refill_at, pg_catalog.now()),
    updated_at = pg_catalog.now()
where id is true;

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
    order by (
      -pg_catalog.ln(pg_catalog.greatest(pg_catalog.random(), 0.000000000001))
      / pg_catalog.greatest(weight, 1)
    )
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
      v_bot.display_name || ' ti ha sfidato a Trivia. Difficoltà: ' || v_config.difficulty ||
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

revoke all on function private.create_enemy_bot_challenge_cycle()
  from public, anon, authenticated;

-- The ordinary Trivia challenge is unlimited; this adapter therefore creates
-- a real playable 90-second run without consuming the three daily topic runs.
create or replace function public.start_enemy_bot_challenge(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_challenge private.enemy_bot_challenges%rowtype;
  v_bot public.enemy_bot_profiles%rowtype;
  v_topic public.challenge_topics%rowtype;
  v_run jsonb;
  v_run_id uuid;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per accettare la sfida.';
  end if;

  if not private.nostratopus_access_allowed() then
    raise exception 'La modalità Sfida è temporaneamente non disponibile.';
  end if;

  select * into v_challenge
  from private.enemy_bot_challenges
  where id = p_challenge_id
    and target_user_id = v_user_id
  for update;

  if not found then
    raise exception 'Questa sfida non esiste o non è assegnata al tuo account.';
  end if;
  if v_challenge.status <> 'pending' then
    raise exception 'Questa sfida è già stata conclusa.';
  end if;
  if v_challenge.expires_at <= pg_catalog.now() then
    raise exception 'Il tempo per accettare questa sfida è scaduto.';
  end if;
  if v_challenge.game_session_id is not null then
    raise exception 'Hai già avviato questa sfida. Riapri la partita in corso.';
  end if;

  select * into v_bot
  from public.enemy_bot_profiles
  where id = v_challenge.bot_id and status = 'active';
  if not found then
    raise exception 'Il bot avversario non è più attivo.';
  end if;

  select * into v_topic
  from public.challenge_topics
  where slug = v_challenge.game_code and active = true;
  if not found then
    raise exception 'L’argomento della sfida non è disponibile.';
  end if;

  v_run := public.start_challenge_run(v_topic.id, 'solo', null);
  v_run_id := (v_run ->> 'run_id')::uuid;

  update private.enemy_bot_challenges
  set game_session_id = v_run_id
  where id = v_challenge.id;

  return v_run || pg_catalog.jsonb_build_object(
    'enemy_bot_challenge_id', v_challenge.id,
    'enemy_bot_name', v_bot.display_name,
    'enemy_bot_score', v_challenge.bot_score_snapshot,
    'enemy_bot_difficulty', v_challenge.difficulty,
    'enemy_bot_expires_at', v_challenge.expires_at
  );
end;
$function$;

revoke all on function public.start_enemy_bot_challenge(uuid) from public, anon;
grant execute on function public.start_enemy_bot_challenge(uuid) to authenticated;

create or replace function private.resolve_enemy_bot_challenge_on_run_finish()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_challenge_id uuid;
begin
  if new.status <> 'finished'
     or old.status = 'finished'
     or new.user_id is null then
    return new;
  end if;

  select id into v_challenge_id
  from private.enemy_bot_challenges
  where game_session_id = new.id
    and target_user_id = new.user_id
    and status = 'pending'
  for update;

  if v_challenge_id is not null then
    perform private.resolve_enemy_bot_challenge(v_challenge_id, new.score);
  end if;

  return new;
end;
$function$;

revoke all on function private.resolve_enemy_bot_challenge_on_run_finish()
  from public, anon, authenticated;

drop trigger if exists resolve_enemy_bot_challenge_after_run_finish
  on public.challenge_runs;

create trigger resolve_enemy_bot_challenge_after_run_finish
after update of status on public.challenge_runs
for each row
when (new.status = 'finished' and old.status is distinct from new.status)
execute function private.resolve_enemy_bot_challenge_on_run_finish();

-- Return the virtual bot challenge and its linked quiz run only to its target.
create or replace function public.get_enemy_bot_challenges_for_me()
returns table(
  id uuid,
  bot_name text,
  bot_code text,
  game_code text,
  difficulty text,
  bot_score integer,
  status text,
  created_at timestamptz,
  expires_at timestamptz,
  user_score integer,
  game_session_id uuid,
  topic_title text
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
    c.user_score,
    c.game_session_id,
    coalesce(t.title, 'Trivia')
  from private.enemy_bot_challenges c
  join public.enemy_bot_profiles b on b.id = c.bot_id
  left join public.challenge_topics t on t.slug = c.game_code
  where auth.uid() is not null
    and c.target_user_id = auth.uid()
  order by c.created_at desc
  limit 30;
$function$;

revoke all on function public.get_enemy_bot_challenges_for_me() from public, anon;
grant execute on function public.get_enemy_bot_challenges_for_me() to authenticated;

-- Allow negative quiz scores: the normal engine can produce them, and they
-- simply mean that the player did not beat a non-negative bot score.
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
    return pg_catalog.jsonb_build_object(
      'resolved', true, 'duplicate', true, 'status', v_challenge.status
    );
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
    'user_score', p_user_score,
    'bot_score', v_challenge.bot_score_snapshot,
    'bot_delta', v_bot_delta,
    'bot_points_after', v_points_result -> 'points_after'
  );
end;
$function$;

revoke all on function private.resolve_enemy_bot_challenge(uuid, integer)
  from public, anon, authenticated;

create or replace function public.submit_enemy_bot_challenge_score(p_challenge_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_challenge private.enemy_bot_challenges%rowtype;
  v_run public.challenge_runs%rowtype;
  v_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per inviare il risultato.';
  end if;

  select * into v_challenge
  from private.enemy_bot_challenges
  where id = p_challenge_id
    and target_user_id = v_user_id
  for update;

  if not found or v_challenge.game_session_id is null then
    raise exception 'Sfida della fazione nemica non trovata.';
  end if;

  select * into v_run
  from public.challenge_runs
  where id = v_challenge.game_session_id
    and user_id = v_user_id
    and status = 'finished';

  if not found then
    raise exception 'Concludi prima la partita per inviare il punteggio.';
  end if;

  if v_challenge.status = 'pending' then
    v_result := private.resolve_enemy_bot_challenge(v_challenge.id, v_run.score);
  else
    v_result := pg_catalog.jsonb_build_object(
      'resolved', true,
      'duplicate', true,
      'status', v_challenge.status,
      'user_score', v_challenge.user_score,
      'bot_score', v_challenge.bot_score_snapshot
    );
  end if;

  select * into v_challenge
  from private.enemy_bot_challenges
  where id = p_challenge_id;

  return v_result || pg_catalog.jsonb_build_object(
    'status', v_challenge.status,
    'user_score', v_challenge.user_score,
    'bot_score', v_challenge.bot_score_snapshot
  );
end;
$function$;

revoke all on function public.submit_enemy_bot_challenge_score(uuid) from public, anon;
grant execute on function public.submit_enemy_bot_challenge_score(uuid) to authenticated;

create or replace function private.refill_enemy_bot_inventory()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings private.enemy_bot_settings%rowtype;
  v_count integer := 0;
begin
  select * into v_settings
  from private.enemy_bot_settings
  where id is true
  for update;

  if not found or not v_settings.enabled then
    return 0;
  end if;

  if v_settings.last_inventory_refill_at is not null
     and v_settings.last_inventory_refill_at > pg_catalog.now() - v_settings.inventory_refill_interval then
    return 0;
  end if;

  insert into private.enemy_bot_inventory(bot_id, ability_code, quantity, updated_at)
  select b.id, stock.ability_code, v_settings.inventory_refill_quantity, pg_catalog.now()
  from public.enemy_bot_profiles b
  cross join (
    values
      ('macumba'::text),
      ('stalking'::text),
      ('smarmellata'::text),
      ('sbugbata_finale'::text),
      ('sbugbata_tecnofolle'::text)
  ) as stock(ability_code)
  where b.status = 'active'
  on conflict (bot_id, ability_code) do update
  set quantity = least(
        private.enemy_bot_inventory.quantity + excluded.quantity,
        v_settings.inventory_cap
      ),
      updated_at = pg_catalog.now();

  get diagnostics v_count = row_count;

  update private.enemy_bot_settings
  set last_inventory_refill_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
  where id is true;

  return v_count;
end;
$function$;

revoke all on function private.refill_enemy_bot_inventory()
  from public, anon, authenticated;

create or replace function private.run_enemy_bot_sabotage_cycle()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings private.enemy_bot_settings%rowtype;
  v_bot record;
  v_target_user_id uuid;
  v_ability text;
  v_result jsonb;
  v_success boolean;
  v_key text;
  v_attempted integer := 0;
  v_succeeded integer := 0;
  v_skipped integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:enemy-bots:sabotage-cycle', 0)
  );

  select * into v_settings
  from private.enemy_bot_settings
  where id is true;

  if not found or not v_settings.enabled then
    return pg_catalog.jsonb_build_object('attempted', 0, 'succeeded', 0, 'reason', 'disabled');
  end if;

  for v_bot in
    select id, bot_code, display_name
    from public.enemy_bot_profiles
    where status = 'active'
    order by bot_code
  loop
    if exists (
      select 1
      from private.enemy_bot_action_runs a
      where a.bot_id = v_bot.id
        and a.created_at > pg_catalog.now() - v_settings.sabotage_interval
    ) then
      continue;
    end if;

    if v_bot.bot_code = 'tenente_gba' then
      select lb.user_id into v_target_user_id
      from public.leaderboard lb
      join public.profiles p on p.id = lb.user_id
      where lb.total_points > 0
        and private.enemy_bot_sabotage_available(lb.user_id)
      order by lb.total_points desc, pg_catalog.lower(lb.username), lb.user_id
      limit 1;
    else
      select lb.user_id into v_target_user_id
      from public.leaderboard lb
      join public.profiles p on p.id = lb.user_id
      where lb.total_points > 0
        and private.enemy_bot_sabotage_available(lb.user_id)
      order by pg_catalog.random()
      limit 1;
    end if;

    v_ability := null;
    if v_target_user_id is not null then
      select i.ability_code into v_ability
      from private.enemy_bot_inventory i
      where i.bot_id = v_bot.id
        and i.quantity > 0
        and (
          i.ability_code = 'sbugbata_finale'
          or (
            i.ability_code = 'macumba'
            and not exists (
              select 1 from public.user_abilities ua
              where ua.target_user_id = v_target_user_id
                and ua.ability_code = 'macumba'
                and ua.status = 'active'
                and ua.expires_at > pg_catalog.now()
            )
            and not exists (
              select 1 from private.enemy_bot_macumba_targets mt
              where mt.target_user_id = v_target_user_id
                and mt.status = 'active'
                and mt.expires_at > pg_catalog.now()
            )
          )
          or (
            i.ability_code = 'stalking'
            and exists (select 1 from public.answers a where a.user_id = v_target_user_id)
          )
          or (
            i.ability_code = 'sbugbata_tecnofolle'
            and not exists (
              select 1 from public.ability_effect_log hit
              where hit.target_user_id = v_target_user_id
                and hit.ability_code in ('sbugbata_finale','sbugbata_tecnofolle')
                and hit.created_at > pg_catalog.now() - interval '3 days'
                and hit.shield_invalidated_at is null
            )
          )
          or (
            i.ability_code = 'smarmellata'
            and exists (
              select 1
              from public.betting_entries e
              join public.betting_questions q on q.id = e.bet_id
              where e.user_id = v_target_user_id
                and not e.voided
                and q.status = 'open'
                and q.closes_at > pg_catalog.now()
            )
            and not exists (
              select 1 from private.smarmellata_shield_log shield
              where shield.target_user_id = v_target_user_id
                and shield.created_at > pg_catalog.now() - interval '3 days'
                and shield.shield_invalidated_at is null
            )
          )
        )
      order by
        case when v_bot.bot_code = 'sergente_sbu' then pg_catalog.random() end,
        case when v_bot.bot_code = 'tenente_gba' then
          case i.ability_code
            when 'smarmellata' then 1
            when 'sbugbata_tecnofolle' then 2
            when 'macumba' then 3
            when 'sbugbata_finale' then 4
            when 'stalking' then 5
            else 9
          end
        end,
        pg_catalog.random()
      limit 1;
    end if;

    v_key := 'enemy-bot-action:' || v_bot.id::text || ':' || pg_catalog.gen_random_uuid()::text;
    v_result := '{}'::jsonb;
    v_success := false;

    if v_ability is null then
      v_result := pg_catalog.jsonb_build_object('reason', 'no_eligible_target_or_inventory');
      v_skipped := v_skipped + 1;
    else
      begin
        if v_ability = 'macumba' then
          v_result := private.activate_enemy_bot_macumba(v_bot.id, v_target_user_id, v_key);
          v_success := coalesce((v_result ->> 'activated')::boolean, false);
        elsif v_ability = 'sbugbata_finale' then
          v_result := private.execute_enemy_bot_sbugbata(v_bot.id, v_key);
          v_success := coalesce((v_result ->> 'executed')::boolean, false)
            and coalesce((v_result ->> 'affected_users')::integer, 0) > 0;
        elsif v_ability = 'sbugbata_tecnofolle' then
          v_result := private.execute_enemy_bot_sbugbata_tecnofolle(v_bot.id, v_target_user_id, v_key);
          v_success := coalesce((v_result ->> 'executed')::boolean, false);
        elsif v_ability = 'smarmellata' then
          v_result := private.execute_enemy_bot_smarmellata(v_bot.id, v_target_user_id, v_key);
          v_success := coalesce((v_result ->> 'executed')::boolean, false);
        elsif v_ability = 'stalking' then
          v_result := private.execute_enemy_bot_stalking(v_bot.id, v_target_user_id, v_key);
          v_success := coalesce((v_result ->> 'executed')::boolean, false);
        end if;
      exception when others then
        v_result := pg_catalog.jsonb_build_object('error', sqlerrm);
        v_success := false;
      end;

      if v_success then
        update private.enemy_bot_inventory
        set quantity = greatest(0, quantity - 1),
            updated_at = pg_catalog.now()
        where bot_id = v_bot.id
          and ability_code = v_ability
          and quantity > 0;
        v_succeeded := v_succeeded + 1;
      else
        v_skipped := v_skipped + 1;
      end if;
    end if;

    insert into private.enemy_bot_action_runs(
      bot_id, ability_code, target_user_id, status, result, idempotency_key
    )
    values (
      v_bot.id,
      v_ability,
      v_target_user_id,
      case when v_success then 'succeeded'
           when v_ability is null then 'skipped'
           else 'blocked' end,
      coalesce(v_result, '{}'::jsonb),
      v_key
    );

    v_attempted := v_attempted + 1;
    v_target_user_id := null;
  end loop;

  return pg_catalog.jsonb_build_object(
    'attempted', v_attempted,
    'succeeded', v_succeeded,
    'skipped_or_blocked', v_skipped
  );
end;
$function$;

revoke all on function private.run_enemy_bot_sabotage_cycle()
  from public, anon, authenticated;

-- A player who started before the 72-hour deadline gets to finish the
-- existing 90-second round. If they leave, the scheduler closes the expired
-- run and resolves using its recorded score rather than treating it as no-show.
create or replace function private.expire_enemy_bot_challenges()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_challenge record;
  v_run record;
  v_count integer := 0;
begin
  for v_challenge in
    select id, game_session_id
    from private.enemy_bot_challenges
    where status = 'pending'
      and expires_at <= pg_catalog.now()
    order by expires_at
    for update skip locked
  loop
    if v_challenge.game_session_id is not null then
      update public.challenge_runs
      set status = 'finished',
          finished_at = coalesce(finished_at, pg_catalog.now())
      where id = v_challenge.game_session_id
        and status = 'active'
        and ends_at <= pg_catalog.now();

      select status, score, ends_at
      into v_run
      from public.challenge_runs
      where id = v_challenge.game_session_id;

      if found and v_run.status = 'active' then
        -- A valid run is still inside its 90-second play window.
        continue;
      elsif found and v_run.status = 'finished' then
        perform private.resolve_enemy_bot_challenge(v_challenge.id, v_run.score);
      else
        perform private.resolve_enemy_bot_challenge(v_challenge.id, null);
      end if;
    else
      perform private.resolve_enemy_bot_challenge(v_challenge.id, null);
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$function$;

revoke all on function private.expire_enemy_bot_challenges()
  from public, anon, authenticated;

create or replace function private.run_enemy_bot_maintenance()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_expired integer;
  v_refilled integer;
  v_cycle jsonb;
  v_sabotage jsonb;
begin
  v_expired := private.expire_enemy_bot_challenges();
  v_refilled := private.refill_enemy_bot_inventory();
  v_cycle := private.create_enemy_bot_challenge_cycle();
  v_sabotage := private.run_enemy_bot_sabotage_cycle();

  return pg_catalog.jsonb_build_object(
    'expired', v_expired,
    'inventory_rows_refilled', v_refilled,
    'cycle', v_cycle,
    'sabotage', v_sabotage
  );
end;
$function$;

revoke all on function private.run_enemy_bot_maintenance()
  from public, anon, authenticated;

-- One scheduled maintenance entrypoint is sufficient: the functions enforce
-- their own 24h / 48h / 72h / 7d cadences and are idempotent.
do $cron$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job
    where jobname = 'nostratopus-enemy-bot-maintenance'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'nostratopus-enemy-bot-maintenance',
    '*/15 * * * *',
    'select private.run_enemy_bot_maintenance();'
  );
end;
$cron$;

-- Do not flip enabled here. The public client must be deployed first.
