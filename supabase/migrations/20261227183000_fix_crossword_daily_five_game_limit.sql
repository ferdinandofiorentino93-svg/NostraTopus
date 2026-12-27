-- Limit crossword starts to five per Italian calendar day, not five for the user's lifetime.
-- Compute local-midnight bounds as timestamptz so daylight-saving transitions are handled correctly.

create or replace function public.crossword_get_my_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_used integer;
  v_active_id uuid;
  v_games jsonb;
  v_today_local timestamp without time zone;
  v_today_start timestamptz;
  v_tomorrow_start timestamptz;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per giocare alle parole crociate.'
      using errcode = '42501';
  end if;

  v_today_local := pg_catalog.date_trunc(
    'day',
    pg_catalog.now() at time zone 'Europe/Rome'
  );
  v_today_start := v_today_local at time zone 'Europe/Rome';
  v_tomorrow_start := (v_today_local + interval '1 day') at time zone 'Europe/Rome';

  select pg_catalog.count(*)::integer into v_used
  from public.crossword_games g
  where g.user_id = v_user_id
    and g.started_at >= v_today_start
    and g.started_at < v_tomorrow_start;

  select g.id into v_active_id
  from public.crossword_games g
  where g.user_id = v_user_id and g.status = 'active'
  order by g.started_at desc
  limit 1;

  select coalesce(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', recent.id,
        'status', recent.status,
        'puzzle_number', recent.puzzle_id,
        'started_at', recent.started_at,
        'completed_at', recent.completed_at,
        'reward_amount', recent.reward_amount
      ) order by recent.started_at desc
    ),
    '[]'::jsonb
  )
  into v_games
  from (
    select g.id,g.status,g.puzzle_id,g.started_at,g.completed_at,g.reward_amount
    from public.crossword_games g
    where g.user_id = v_user_id
    order by g.started_at desc
    limit 5
  ) recent;

  return pg_catalog.jsonb_build_object(
    'games_used', coalesce(v_used, 0),
    'games_limit', 5,
    'games_remaining', greatest(0, 5 - coalesce(v_used, 0)),
    'active_game_id', v_active_id,
    'recent_games', v_games
  );
end;
$function$;

create or replace function public.crossword_start_game()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_used integer;
  v_game_id uuid;
  v_puzzle_id integer;
  v_balance integer;
  v_today_local timestamp without time zone;
  v_today_start timestamptz;
  v_tomorrow_start timestamptz;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per iniziare una partita.'
      using errcode = '42501';
  end if;

  -- Serialize starts for this user: the daily cap and wallet debit
  -- remain correct even if two devices press "Nuova partita" together.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('crossword:' || v_user_id::text, 0)
  );

  if exists (
    select 1 from public.crossword_games g
    where g.user_id = v_user_id and g.status = 'active'
  ) then
    raise exception 'Hai già una partita in corso: riprendila prima di iniziarne un''altra.';
  end if;

  v_today_local := pg_catalog.date_trunc(
    'day',
    pg_catalog.now() at time zone 'Europe/Rome'
  );
  v_today_start := v_today_local at time zone 'Europe/Rome';
  v_tomorrow_start := (v_today_local + interval '1 day') at time zone 'Europe/Rome';

  select pg_catalog.count(*)::integer into v_used
  from public.crossword_games g
  where g.user_id = v_user_id
    and g.started_at >= v_today_start
    and g.started_at < v_tomorrow_start;

  if v_used >= 5 then
    raise exception 'Hai già utilizzato tutte e 5 le partite di oggi. Torna domani dopo la mezzanotte (ora italiana).';
  end if;

  select w.balance into v_balance
  from public.bet_wallets w
  where w.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Portafoglio Aura non trovato.';
  end if;
  if v_balance < 5 then
    raise exception 'Non hai abbastanza Aura: servono 5 punti per iniziare.';
  end if;

  -- Keep the existing no-repeat rule: a player never receives an old grid again.
  select p.id into v_puzzle_id
  from public.crossword_puzzles p
  where not exists (
    select 1 from public.crossword_games g
    where g.user_id = v_user_id and g.puzzle_id = p.id
  )
  order by pg_catalog.random()
  limit 1;

  if v_puzzle_id is null then
    raise exception 'Non ci sono altre griglie disponibili.';
  end if;

  insert into public.crossword_games(user_id,puzzle_id)
  values(v_user_id,v_puzzle_id)
  returning id into v_game_id;

  update public.bet_wallets
  set balance = balance - 5, updated_at = pg_catalog.now()
  where user_id = v_user_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(v_user_id,-5,'crossword_entry','Parole crociate: ingresso a una nuova partita.');

  return public.crossword_get_game(v_game_id);
end;
$function$;

revoke all on function public.crossword_get_my_status() from public, anon, authenticated;
revoke all on function public.crossword_start_game() from public, anon, authenticated;
grant execute on function public.crossword_get_my_status() to authenticated;
grant execute on function public.crossword_start_game() to authenticated;
