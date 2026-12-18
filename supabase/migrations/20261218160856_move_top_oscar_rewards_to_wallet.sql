-- Top Oscar participation rewards belong to the spendable Aura wallet, not bonus-only leaderboard adjustments.

alter table private.top_oscar_vote_rewards
  add column wallet_transaction_id uuid references public.bet_transactions(id) on delete set null;

create unique index top_oscar_vote_rewards_wallet_transaction_id_key
  on private.top_oscar_vote_rewards(wallet_transaction_id)
  where wallet_transaction_id is not null;

create or replace function private.award_top_oscar_vote_reward(
  p_question_id uuid,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_title text;
  v_claimed_user_id uuid;
  v_transaction_id uuid;
begin
  select q.title
  into v_title
  from public.questions q
  where q.id = p_question_id
    and q.is_top_oscar is true
    and q.published is true;

  if v_title is null then
    return false;
  end if;

  insert into private.top_oscar_vote_rewards (question_id, user_id, points)
  values (p_question_id, p_user_id, 20)
  on conflict (question_id, user_id) do nothing
  returning user_id into v_claimed_user_id;

  if v_claimed_user_id is null then
    return false;
  end if;

  insert into public.bet_wallets (user_id, balance, updated_at)
  values (p_user_id, 20, pg_catalog.now())
  on conflict (user_id) do update
    set balance = public.bet_wallets.balance + excluded.balance,
        updated_at = pg_catalog.now();

  insert into public.bet_transactions (user_id, amount, transaction_type, note)
  values (
    p_user_id,
    20,
    'admin_adjustment',
    'Bonus partecipazione Top Oscar — ' || v_title
  )
  returning id into v_transaction_id;

  update private.top_oscar_vote_rewards
  set wallet_transaction_id = v_transaction_id
  where question_id = p_question_id
    and user_id = p_user_id;

  return true;
end;
$function$;

revoke all on function private.award_top_oscar_vote_reward(uuid, uuid) from public, anon, authenticated;

-- Transfer all previously awarded Top Oscar points from the leaderboard bonus
-- channel into the spendable wallet. The paired triggers keep leaderboard totals
-- unchanged: -20 from bonus_adjustments, +20 from bet_wallets.
do $backfill$
declare
  v_reward record;
  v_transaction_id uuid;
begin
  for v_reward in
    select r.question_id, r.user_id, r.points, r.bonus_adjustment_id, q.title
    from private.top_oscar_vote_rewards r
    join public.questions q on q.id = r.question_id
    where r.wallet_transaction_id is null
    order by r.created_at, r.question_id, r.user_id
    for update of r
  loop
    if v_reward.bonus_adjustment_id is not null then
      update public.bonus_adjustments
      set points = 0
      where id = v_reward.bonus_adjustment_id
        and points <> 0;
    end if;

    insert into public.bet_wallets (user_id, balance, updated_at)
    values (v_reward.user_id, v_reward.points, pg_catalog.now())
    on conflict (user_id) do update
      set balance = public.bet_wallets.balance + excluded.balance,
          updated_at = pg_catalog.now();

    insert into public.bet_transactions (user_id, amount, transaction_type, note)
    values (
      v_reward.user_id,
      v_reward.points,
      'admin_adjustment',
      'Bonus partecipazione Top Oscar — ' || v_reward.title
    )
    returning id into v_transaction_id;

    update private.top_oscar_vote_rewards
    set wallet_transaction_id = v_transaction_id
    where question_id = v_reward.question_id
      and user_id = v_reward.user_id;
  end loop;
end;
$backfill$;
