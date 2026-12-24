-- Paid crossword sessions.
-- The 300 full-size puzzles and their private answer keys already exist in
-- public.crossword_puzzles. RLS is enabled and no client table grants are
-- issued; only the SECURITY DEFINER RPCs can read the solution key.
--
-- Remove an earlier isolated prototype so there is only one game ledger.
drop function if exists public.crossword_get_state(uuid);
drop function if exists public.crossword_get_status();
drop function if exists public.crossword_save_progress(uuid,jsonb);
drop function if exists public.crossword_submit_game(uuid,jsonb);
drop table if exists private.crossword_games;
drop table if exists private.crossword_puzzles;

alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;

alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome'::text,
    'wager'::text,
    'payout'::text,
    'refund'::text,
    'ability_purchase'::text,
    'dignita_refund'::text,
    'wheel_reward'::text,
    'wheel_gift'::text,
    'challenge_game'::text,
    'challenge_reward'::text,
    'card_burn'::text,
    'market_bid'::text,
    'market_bid_refund'::text,
    'market_sale'::text,
    'bingo_entry'::text,
    'bingo_prize'::text,
    'bingo_refund'::text,
    'collectible_pack_purchase'::text,
    'admin_adjustment'::text,
    'community_recommendation_reward'::text,
    'jumanji_reward'::text,
    'jumanji_penalty'::text,
    'macumba_reward'::text,
    'ability_recovery'::text,
    'aura_reconciliation'::text,
    'crossword_entry'::text,
    'crossword_reward'::text
  ]));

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
begin
  if v_user_id is null then
    raise exception 'Devi accedere per iniziare una partita.'
      using errcode = '42501';
  end if;

  -- Serialize starts for this user so simultaneous taps cannot pass the cap.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('crossword:' || v_user_id::text, 0)
  );

  if exists (
    select 1 from public.crossword_games g
    where g.user_id = v_user_id and g.status = 'active'
  ) then
    raise exception 'Hai già una partita in corso: riprendila prima di iniziarne un''altra.';
  end if;

  select count(*)::integer into v_used
  from public.crossword_games g
  where g.user_id = v_user_id;

  if v_used >= 5 then
    raise exception 'Hai già utilizzato tutte e 5 le partite disponibili.';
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

  -- A user never receives the same puzzle twice.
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
  v_balance integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per giocare alle parole crociate.'
      using errcode = '42501';
  end if;

  select count(*)::integer into v_used
  from public.crossword_games g where g.user_id = v_user_id;

  select g.id into v_active_id
  from public.crossword_games g
  where g.user_id = v_user_id and g.status = 'active'
  order by g.started_at desc limit 1;

  select coalesce(w.balance,0) into v_balance
  from public.bet_wallets w where w.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'games_used',coalesce(v_used,0),
    'games_limit',5,
    'games_remaining',greatest(0,5-coalesce(v_used,0)),
    'active_game_id',v_active_id,
    'balance',coalesce(v_balance,0),
    'recent_games',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id',g.id,'puzzle_number',g.puzzle_id,'status',g.status,
        'started_at',g.started_at,'completed_at',g.completed_at,
        'reward_amount',g.reward_amount
      ) order by g.started_at desc)
      from public.crossword_games g where g.user_id=v_user_id
    ),'[]'::jsonb)
  );
end;
$function$;

revoke all on function public.crossword_start_game() from public,anon,authenticated;
revoke all on function public.crossword_get_my_status() from public,anon,authenticated;
grant execute on function public.crossword_start_game() to authenticated;
grant execute on function public.crossword_get_my_status() to authenticated;


-- Keep underscore placeholders so partially completed entries round-trip
-- without shifting letters when a player saves and resumes a grid.
do $patch$
declare
  v_def text;
begin
  v_def := pg_catalog.pg_get_functiondef(
    'public.crossword_submit_answers(uuid,jsonb)'::regprocedure
  );
  if pg_catalog.strpos(v_def, $$'[^A-Z]'$$) > 0 then
    v_def := pg_catalog.replace(v_def, $$'[^A-Z]'$$, $$'[^A-Z_]'$$);
    execute v_def;
  elsif pg_catalog.strpos(v_def, $$'[^A-Z_]'$$) = 0 then
    raise exception 'La funzione crossword_submit_answers non corrisponde alla versione attesa.';
  end if;
end
$patch$;
