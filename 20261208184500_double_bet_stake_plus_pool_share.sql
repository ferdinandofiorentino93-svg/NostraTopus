-- Nuova regola: il vincitore riceve 2x la propria puntata
-- più la quota proporzionale del montepremi complessivo.
create or replace function private.resolve_bet_pool(
  p_bet_id uuid,
  p_winning_entry_ids uuid[],
  p_winning_option text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_bet public.betting_questions%rowtype;
  v_pool bigint;
  v_winning_stake bigint;
  v_remainder bigint;
  v_entry record;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può chiudere una scommessa.';
  end if;

  select * into v_bet from public.betting_questions where id = p_bet_id for update;
  if not found then raise exception 'Scommessa non trovata.'; end if;
  if v_bet.status <> 'open' then raise exception 'Questa scommessa è già stata chiusa.'; end if;
  if v_bet.closes_at > now() then
    raise exception 'Non puoi assegnare i vincitori prima della chiusura delle puntate.';
  end if;

  select coalesce(sum(stake), 0) into v_pool
  from public.betting_entries
  where bet_id = p_bet_id and voided = false;

  if p_winning_entry_ids is null or cardinality(p_winning_entry_ids) = 0 then
    raise exception 'Devi selezionare almeno una puntata vincente. Per restituire i punti usa Annulla e rimborsa.';
  end if;

  if exists (
    select 1
    from unnest(p_winning_entry_ids) supplied(id)
    left join public.betting_entries e
      on e.id = supplied.id and e.bet_id = p_bet_id and e.voided = false
    where e.id is null
  ) then
    raise exception 'Una o più puntate selezionate non appartengono a questa scommessa o sono state annullate.';
  end if;

  select coalesce(sum(stake), 0) into v_winning_stake
  from public.betting_entries
  where bet_id = p_bet_id and id = any(p_winning_entry_ids) and voided = false;

  if v_winning_stake = 0 then raise exception 'Non risultano puntate vincenti.'; end if;

  update public.betting_entries
  set is_winner = (id = any(p_winning_entry_ids)), payout = 0
  where bet_id = p_bet_id and voided = false;

  update public.betting_entries e
  set payout = (
    (2::bigint * e.stake::bigint)
    + floor((v_pool * e.stake)::numeric / v_winning_stake)::bigint
  )::integer
  where e.bet_id = p_bet_id and e.id = any(p_winning_entry_ids) and e.voided = false;

  select v_pool - coalesce(sum(payout::bigint - (2::bigint * stake::bigint)), 0)
  into v_remainder
  from public.betting_entries
  where bet_id = p_bet_id and id = any(p_winning_entry_ids) and voided = false;

  for v_entry in
    select id
    from public.betting_entries
    where bet_id = p_bet_id and id = any(p_winning_entry_ids) and voided = false
    order by mod((v_pool * stake)::numeric, v_winning_stake) desc, stake desc, submitted_at asc, id asc
    limit v_remainder
  loop
    update public.betting_entries set payout = payout + 1 where id = v_entry.id;
  end loop;

  for v_entry in
    select user_id, id, payout
    from public.betting_entries
    where bet_id = p_bet_id and id = any(p_winning_entry_ids) and voided = false
  loop
    update public.bet_wallets
    set balance = balance + v_entry.payout, updated_at = now()
    where user_id = v_entry.user_id;

    insert into public.bet_transactions(user_id, bet_id, amount, transaction_type, note)
    values (v_entry.user_id, p_bet_id, v_entry.payout, 'payout', 'Vincita scommessa: ' || v_bet.title);
  end loop;

  update public.betting_questions
  set status = 'resolved', winning_option = p_winning_option, resolved_at = now()
  where id = p_bet_id;
end;
$function$;
