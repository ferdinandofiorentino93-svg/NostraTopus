alter table public.betting_entries
  add column if not exists reward_wait_days integer not null default 0,
  add column if not exists reward_multiplier numeric(3,2) not null default 2.00;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'betting_entries_reward_multiplier_range'
      and conrelid = 'public.betting_entries'::regclass
  ) then
    alter table public.betting_entries
      add constraint betting_entries_reward_multiplier_range
      check (reward_multiplier between 2.00 and 3.00);
  end if;
end;
$$;

comment on column public.betting_entries.reward_wait_days is
  'Giorni effettivi tra la puntata e la risoluzione della scommessa.';
comment on column public.betting_entries.reward_multiplier is
  'Coefficiente applicato alla quota personale della vincita: 2.00 base, +0.10 ogni 30 giorni completi, massimo 3.00.';

create or replace function private.resolve_bet_pool(
  p_bet_id uuid,
  p_winning_entry_ids uuid[],
  p_winning_option text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bet public.betting_questions%rowtype;
  v_pool bigint;
  v_winning_stake bigint;
  v_remainder bigint;
  v_resolution_time timestamptz := now();
  v_entry record;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può chiudere una scommessa.';
  end if;

  select * into v_bet
  from public.betting_questions
  where id = p_bet_id
  for update;

  if not found then
    raise exception 'Scommessa non trovata.';
  end if;
  if v_bet.status <> 'open' then
    raise exception 'Questa scommessa è già stata chiusa.';
  end if;
  if v_bet.closes_at > v_resolution_time then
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
  where bet_id = p_bet_id
    and id = any(p_winning_entry_ids)
    and voided = false;

  if v_winning_stake = 0 then
    raise exception 'Non risultano puntate vincenti.';
  end if;

  update public.betting_entries e
  set is_winner = (e.id = any(p_winning_entry_ids)),
      payout = 0,
      reward_wait_days = greatest(
        0,
        floor(extract(epoch from (v_resolution_time - e.submitted_at)) / 86400)::integer
      ),
      reward_multiplier = (
        2.00 + (
          least(
            10,
            greatest(
              0,
              floor(extract(epoch from (v_resolution_time - e.submitted_at)) / 2592000)::integer
            )
          ) * 0.10
        )
      )::numeric(3,2)
  where e.bet_id = p_bet_id and e.voided = false;

  update public.betting_entries e
  set payout = (
    round(e.stake::numeric * e.reward_multiplier)::bigint
    + floor((v_pool * e.stake)::numeric / v_winning_stake)::bigint
  )::integer
  where e.bet_id = p_bet_id
    and e.id = any(p_winning_entry_ids)
    and e.voided = false;

  select v_pool - coalesce(
    sum(
      payout::bigint - round(stake::numeric * reward_multiplier)::bigint
    ),
    0
  )
  into v_remainder
  from public.betting_entries
  where bet_id = p_bet_id
    and id = any(p_winning_entry_ids)
    and voided = false;

  for v_entry in
    select id
    from public.betting_entries
    where bet_id = p_bet_id
      and id = any(p_winning_entry_ids)
      and voided = false
    order by
      mod((v_pool * stake)::numeric, v_winning_stake::numeric) desc,
      stake desc,
      submitted_at asc,
      id asc
    limit v_remainder
  loop
    update public.betting_entries
    set payout = payout + 1
    where id = v_entry.id;
  end loop;

  for v_entry in
    select user_id, id, payout, reward_multiplier, reward_wait_days
    from public.betting_entries
    where bet_id = p_bet_id
      and id = any(p_winning_entry_ids)
      and voided = false
  loop
    update public.bet_wallets
    set balance = balance + v_entry.payout,
        updated_at = v_resolution_time
    where user_id = v_entry.user_id;

    insert into public.bet_transactions(
      user_id, bet_id, amount, transaction_type, note
    )
    values (
      v_entry.user_id,
      p_bet_id,
      v_entry.payout,
      'payout',
      'Vincita scommessa: ' || v_bet.title
        || ' (coefficiente tempo x' || to_char(v_entry.reward_multiplier, 'FM9.0')
        || ', attesa ' || v_entry.reward_wait_days || ' giorni)'
    );
  end loop;

  update public.betting_questions
  set status = 'resolved',
      winning_option = p_winning_option,
      resolved_at = v_resolution_time
  where id = p_bet_id;
end;
$function$;
