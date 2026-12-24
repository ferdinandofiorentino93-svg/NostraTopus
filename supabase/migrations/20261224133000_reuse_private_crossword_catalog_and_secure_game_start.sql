-- Riutilizza il catalogo privato già presente: 300 griglie 7x7 verificate.
-- Rimuove il duplicato pubblico introdotto nella prima iterazione e preserva
-- le RPC legacy di lettura, salvataggio e verifica della griglia.
drop function if exists public.crossword_get_game(uuid);
drop function if exists public.crossword_get_my_status();
drop function if exists public.crossword_submit_answers(uuid,jsonb);
drop table if exists public.crossword_games;
drop table if exists public.crossword_puzzles;

alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund',
    'wheel_reward','wheel_gift','challenge_game','challenge_reward','card_burn',
    'market_bid','market_bid_refund','market_sale','bingo_entry','bingo_prize',
    'bingo_refund','collectible_pack_purchase','admin_adjustment',
    'community_recommendation_reward','jumanji_reward','jumanji_penalty',
    'macumba_reward','ability_recovery','aura_reconciliation'
  ]::text[]));

create or replace function public.crossword_start_game()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_used integer;
  v_active_id uuid;
  v_game_id uuid;
  v_puzzle_id integer;
  v_balance integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per giocare alle parole crociate.'
      using errcode = '42501';
  end if;

  -- Un solo avvio concorrente per utente, anche da dispositivi diversi.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('crossword:' || v_user_id::text, 0)
  );

  select g.id into v_active_id
  from private.crossword_games g
  where g.user_id = v_user_id and g.status = 'active'
  order by g.created_at desc
  limit 1;

  -- Riprendi la partita in corso senza un secondo addebito.
  if v_active_id is not null then
    return public.crossword_get_state(v_active_id);
  end if;

  select count(*)::integer into v_used
  from private.crossword_games g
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

  -- Ogni giocatore riceve una griglia mai giocata in precedenza.
  select p.id into v_puzzle_id
  from private.crossword_puzzles p
  where p.active
    and not exists (
      select 1
      from private.crossword_games g
      where g.user_id = v_user_id and g.puzzle_id = p.id
    )
  order by pg_catalog.random()
  limit 1;

  if v_puzzle_id is null then
    raise exception 'Non ci sono altre griglie disponibili.';
  end if;

  insert into private.crossword_games(user_id,puzzle_id)
  values(v_user_id,v_puzzle_id)
  returning id into v_game_id;

  update public.bet_wallets
  set balance = balance - 5,
      updated_at = pg_catalog.now()
  where user_id = v_user_id
    and balance >= 5;

  if not found then
    raise exception 'Saldo Aura insufficiente.';
  end if;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(
    v_user_id,
    -5,
    'challenge_game',
    'Parole crociate: ingresso a una nuova griglia.'
  );

  return public.crossword_get_state(v_game_id);
end;
$function$;

revoke all on function public.crossword_start_game() from public, anon, authenticated;
grant execute on function public.crossword_start_game() to authenticated;
