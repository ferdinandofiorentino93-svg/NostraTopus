-- Keep five crossword starts per Italian day indefinitely.
-- Prefer puzzles never played by this user; after the full catalog is exhausted,
-- recycle puzzles from earlier days while preventing same-day duplicates.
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

  select p.id into v_puzzle_id
  from public.crossword_puzzles p
  where not exists (
    select 1
    from public.crossword_games same_day
    where same_day.user_id = v_user_id
      and same_day.puzzle_id = p.id
      and same_day.started_at >= v_today_start
      and same_day.started_at < v_tomorrow_start
  )
  order by
    case when exists (
      select 1
      from public.crossword_games previous
      where previous.user_id = v_user_id
        and previous.puzzle_id = p.id
    ) then 1 else 0 end,
    pg_catalog.random()
  limit 1;

  if v_puzzle_id is null then
    raise exception 'Non ci sono altre griglie disponibili oggi.';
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

revoke all on function public.crossword_start_game() from public, anon, authenticated;
grant execute on function public.crossword_start_game() to authenticated;
