-- Weekly reward for the first entry in the standard NostraTopus leaderboard.
-- The scheduler runs at 22:00 and 23:00 UTC on Sunday; the function checks
-- Europe/Rome local time so the award happens at Monday 00:00 across DST.

create table if not exists private.weekly_leaderboard_rewards (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  week_start date not null,
  week_end date not null,
  winner_user_id uuid not null references public.profiles(id) on delete restrict,
  winner_username text not null,
  winner_total_points integer not null,
  pack_credit_id uuid not null references private.collectible_bonus_pack_credits(id) on delete restrict,
  notified_profiles integer not null default 0,
  created_at timestamptz not null default pg_catalog.now(),
  constraint weekly_leaderboard_rewards_week_start_key unique (week_start),
  constraint weekly_leaderboard_rewards_week_range_check
    check (week_end = week_start + 6 and extract(isodow from week_start) = 1)
);

alter table private.weekly_leaderboard_rewards enable row level security;
revoke all on table private.weekly_leaderboard_rewards from public, anon, authenticated;

alter table public.user_notifications
  drop constraint if exists user_notifications_notification_type_check;
alter table public.user_notifications
  add constraint user_notifications_notification_type_check
  check (notification_type = any (array[
    'new_bet',
    'new_prediction',
    'ability_attack',
    'wheel_reward',
    'challenge',
    'bingo_result',
    'account_notice',
    'profetica_outnumbered_find',
    'weekly_leaderboard_reward'
  ]::text[]));

alter table public.user_notifications
  drop constraint if exists user_notifications_reference_type_check;
alter table public.user_notifications
  add constraint user_notifications_reference_type_check
  check (reference_type = any (array[
    'bet',
    'prediction',
    'ability_attack',
    'wheel',
    'challenge',
    'bingo',
    'account_notice',
    'profetica_outnumbered_find',
    'weekly_leaderboard_reward'
  ]::text[]));

create or replace function private.process_weekly_leaderboard_soffocotto()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_local_now timestamp without time zone := pg_catalog.timezone('Europe/Rome', pg_catalog.now());
  v_week_start date;
  v_week_end date;
  v_winner_user_id uuid;
  v_winner_username text;
  v_winner_total_points integer;
  v_credit_id uuid;
  v_reward_id uuid;
  v_notified_profiles integer := 0;
begin
  -- Run at the end of Sunday: Monday at 00:00 Rome time.
  -- The 01:00 fallback allows a retry if the exact midnight invocation fails.
  if extract(isodow from v_local_now)::integer <> 1
     or extract(hour from v_local_now)::integer not in (0, 1) then
    return pg_catalog.jsonb_build_object('status', 'outside_scheduled_window');
  end if;

  v_week_end := v_local_now::date - 1;
  v_week_start := v_week_end - 6;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:weekly-leaderboard-soffocotto', 0)
  );

  if exists (
    select 1
    from private.weekly_leaderboard_rewards r
    where r.week_start = v_week_start
  ) then
    return pg_catalog.jsonb_build_object(
      'status', 'already_awarded',
      'week_start', v_week_start,
      'week_end', v_week_end
    );
  end if;

  -- Match the standard leaderboard order; ties are broken alphabetically
  -- by username, then by user UUID, identically in the app query.
  select l.user_id, coalesce(nullif(pg_catalog.btrim(l.username), ''), 'Topolone'),
         l.total_points
    into v_winner_user_id, v_winner_username, v_winner_total_points
  from public.leaderboard l
  order by l.total_points desc, l.username asc nulls last, l.user_id asc
  limit 1;

  if v_winner_user_id is null then
    return pg_catalog.jsonb_build_object('status', 'leaderboard_empty');
  end if;

  -- This credit is the existing Soffocotto premium pack:
  -- five cards drawn only from CMP and Profetica, never Omega.
  insert into private.collectible_bonus_pack_credits (
    user_id, pack_type, sender_label
  )
  values (
    v_winner_user_id, 'soffocotto', 'Premio classifica settimanale NostraTopus'
  )
  returning id into v_credit_id;

  insert into private.weekly_leaderboard_rewards (
    week_start, week_end, winner_user_id, winner_username,
    winner_total_points, pack_credit_id
  )
  values (
    v_week_start, v_week_end, v_winner_user_id, v_winner_username,
    v_winner_total_points, v_credit_id
  )
  returning id into v_reward_id;

  -- In-app notification for every profile; the existing insert trigger
  -- dispatches a web push to each enabled subscription automatically.
  insert into public.user_notifications (
    user_id, notification_type, title, body, reference_type, reference_id
  )
  select
    p.id,
    'weekly_leaderboard_reward',
    case when p.id = v_winner_user_id
      then 'Hai vinto il SOFFOCOTTO settimanale!'
      else 'Classifica settimanale conclusa'
    end,
    case when p.id = v_winner_user_id then
      'Complimenti! Hai chiuso al primo posto la classifica generale dal '
      || pg_catalog.to_char(v_week_start, 'DD/MM/YYYY')
      || ' al ' || pg_catalog.to_char(v_week_end, 'DD/MM/YYYY')
      || '. Hai ricevuto una bustina premium SOFFOCOTTO da 5 carte CMP/Profetiche, senza Omega. La trovi tra i tuoi crediti bustina.'
    else
      'La classifica generale dal ' || pg_catalog.to_char(v_week_start, 'DD/MM/YYYY')
      || ' al ' || pg_catalog.to_char(v_week_end, 'DD/MM/YYYY')
      || ' è stata vinta da ' || v_winner_username || ' con '
      || v_winner_total_points::text || ' punti. Il vincitore riceve una bustina premium SOFFOCOTTO.'
    end,
    'weekly_leaderboard_reward',
    v_reward_id
  from public.profiles p;

  get diagnostics v_notified_profiles = row_count;

  update private.weekly_leaderboard_rewards
  set notified_profiles = v_notified_profiles
  where id = v_reward_id;

  return pg_catalog.jsonb_build_object(
    'status', 'awarded',
    'week_start', v_week_start,
    'week_end', v_week_end,
    'winner_user_id', v_winner_user_id,
    'winner_username', v_winner_username,
    'winner_total_points', v_winner_total_points,
    'pack_credit_id', v_credit_id,
    'notified_profiles', v_notified_profiles
  );
end;
$function$;

revoke all on function private.process_weekly_leaderboard_soffocotto() from public, anon, authenticated;

do $schedule$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid
    from cron.job
    where jobname = 'nostratopus-weekly-leaderboard-soffocotto'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'nostratopus-weekly-leaderboard-soffocotto',
    '0 22,23 * * 0',
    'select private.process_weekly_leaderboard_soffocotto();'
  );
end
$schedule$;
