-- Move Macumba rewards into the Aura wallet while keeping the same
-- single-point contribution to the overall leaderboard.
--
-- Historical Macumba bonus_adjustments are retained as audit rows with zero
-- points; equivalent Aura wallet transactions are created for every effect log.
-- Future Macumba penalties credit the wallet directly.

alter table public.bet_transactions
  add column if not exists ability_effect_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.bet_transactions'::regclass
      and conname = 'bet_transactions_ability_effect_id_fkey'
  ) then
    alter table public.bet_transactions
      add constraint bet_transactions_ability_effect_id_fkey
      foreign key (ability_effect_id)
      references public.ability_effect_log(id)
      on delete set null;
  end if;
end;
$$;

create unique index if not exists bet_transactions_ability_effect_id_uidx
  on public.bet_transactions(ability_effect_id)
  where ability_effect_id is not null;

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
    'macumba_reward'::text
  ]));

-- Refuse to migrate a partial or inconsistent history. Already credited
-- effect-log rows are excluded so the data step remains safe to retry.
do $$
declare
  v_bonus_points integer;
  v_uncredited_log_points integer;
begin
  select coalesce(sum(points), 0)::integer
    into v_bonus_points
  from public.bonus_adjustments
  where note like 'Macumba:%'
    and points <> 0;

  select coalesce(sum(l.points_removed), 0)::integer
    into v_uncredited_log_points
  from public.ability_effect_log l
  left join public.bet_transactions bt
    on bt.ability_effect_id = l.id
  where l.ability_code = 'macumba'
    and l.source_user_id is not null
    and l.points_removed > 0
    and bt.id is null;

  if v_bonus_points <> v_uncredited_log_points then
    raise exception
      'Storico Macumba non coerente: bonus residui %, penalità senza accredito wallet %.',
      v_bonus_points, v_uncredited_log_points;
  end if;

  if exists (
    with bonus as (
      select user_id, sum(points)::integer as amount
      from public.bonus_adjustments
      where note like 'Macumba:%'
        and points <> 0
      group by user_id
    ),
    uncredited as (
      select l.source_user_id as user_id, sum(l.points_removed)::integer as amount
      from public.ability_effect_log l
      left join public.bet_transactions bt
        on bt.ability_effect_id = l.id
      where l.ability_code = 'macumba'
        and l.source_user_id is not null
        and l.points_removed > 0
        and bt.id is null
      group by l.source_user_id
    )
    select 1
    from bonus b
    full join uncredited u using (user_id)
    where coalesce(b.amount, 0) <> coalesce(u.amount, 0)
  ) then
    raise exception 'Gli accrediti Macumba non corrispondono per utente: migrazione interrotta.';
  end if;
end;
$$;

-- Backfill one Aura transaction for every historical Macumba effect.
-- The unique reference prevents a repeated migration from crediting twice.
with inserted as (
  insert into public.bet_transactions (
    user_id,
    amount,
    transaction_type,
    note,
    ability_effect_id,
    created_at
  )
  select
    l.source_user_id,
    l.points_removed,
    'macumba_reward',
    'Macumba: accredito Aura storico per una penalità applicata a un altro Topolone.',
    l.id,
    l.created_at
  from public.ability_effect_log l
  where l.ability_code = 'macumba'
    and l.source_user_id is not null
    and l.points_removed > 0
  on conflict (ability_effect_id)
    where ability_effect_id is not null
  do nothing
  returning user_id, amount
),
credits as (
  select user_id, sum(amount)::integer as amount
  from inserted
  group by user_id
)
insert into public.bet_wallets (user_id, balance, updated_at)
select user_id, amount, pg_catalog.now()
from credits
on conflict (user_id) do update
set balance = public.bet_wallets.balance + excluded.balance,
    updated_at = pg_catalog.now();

-- Reclassify the old bonus entries after funding the wallet. This keeps the
-- leaderboard total unchanged: wallet +N, old bonus -N.
update public.bonus_adjustments
set points = 0,
    note = note || ' [accredito trasferito nel portafoglio Aura]'
where note like 'Macumba:%'
  and points <> 0;

create or replace function private.transfer_macumba_point(
  p_source_user_id uuid,
  p_target_user_id uuid,
  p_ability_id uuid,
  p_context text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_effect_id uuid;
  v_note text;
begin
  if p_source_user_id is null
     or p_target_user_id is null
     or p_ability_id is null
     or p_source_user_id = p_target_user_id then
    return false;
  end if;

  -- Ensure the sender has a leaderboard row for the wallet sync trigger.
  insert into public.leaderboard(user_id, username, total_points, graded_answers)
  select
    p.id,
    coalesce(nullif(p.username, ''), nullif(p.display_name, ''), 'Topolone'),
    0,
    0
  from public.profiles p
  where p.id = p_source_user_id
  on conflict (user_id) do nothing;

  -- Preserve the effect trail and bind the wallet transaction to it.
  insert into public.ability_effect_log(
    ability_code,
    ability_instance_id,
    source_user_id,
    target_user_id,
    points_removed
  )
  values ('macumba', p_ability_id, p_source_user_id, p_target_user_id, 1)
  returning id into v_effect_id;

  -- The wallet trigger adds the same point to the overall leaderboard.
  insert into public.bet_wallets(user_id, balance, updated_at)
  values (p_source_user_id, 1, pg_catalog.now())
  on conflict (user_id) do update
    set balance = public.bet_wallets.balance + 1,
        updated_at = pg_catalog.now();

  v_note := 'Macumba: +1 Aura trasferita per una penalità applicata a un altro Topolone (' ||
    coalesce(nullif(p_context, ''), 'Sfida') || ').';

  insert into public.bet_transactions(
    user_id,
    amount,
    transaction_type,
    note,
    ability_effect_id
  )
  values (
    p_source_user_id,
    1,
    'macumba_reward',
    v_note,
    v_effect_id
  );

  return true;
end;
$function$;

revoke all on function private.transfer_macumba_point(uuid, uuid, uuid, text)
  from public, anon, authenticated;

update public.ability_catalog
set description =
  'Maledizione anonima della durata di un mese. Sfide da 90 secondi: ogni risposta vale un punto in meno. Tokyo: una vita iniziale in meno. UNO: una carta iniziale in più. Risiko: un rinforzo in meno al primo turno. Ogni penalità effettiva accredita +1 Aura nel portafoglio di chi ha lanciato Macumba; il credito contribuisce anche alla classifica generale.'
where code = 'macumba';
