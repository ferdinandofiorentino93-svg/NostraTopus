-- Fix the weighted random difficulty selector's numeric type mismatch.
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
      -pg_catalog.ln(pg_catalog.greatest(pg_catalog.random(), 0.000000000001::double precision))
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
