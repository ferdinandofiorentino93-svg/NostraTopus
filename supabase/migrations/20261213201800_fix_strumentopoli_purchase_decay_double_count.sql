-- The wallet sync trigger updates leaderboard points, which already
-- records the purchase as activity. Keep the purchase function from banking
-- the same inactivity period a second time.

create or replace function private.buy_ability(p_ability_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_item public.ability_catalog%rowtype;
  v_economy private.ability_store_economy%rowtype;
  v_personal private.ability_store_user_economy%rowtype;
  v_balance integer;
  v_inventory_id uuid;
  v_community_aura bigint;
  v_community_raw_steps bigint;
  v_personal_raw_steps bigint;
  v_pending_decay_steps bigint;
  v_total_decay_steps bigint;
  v_community_steps bigint;
  v_personal_steps bigint;
  v_idle_seconds numeric;
  v_community_multiplier numeric;
  v_personal_multiplier numeric;
  v_multiplier numeric;
  v_price integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per acquistare uno strumento.'
      using errcode = '42501';
  end if;

  select * into v_item
  from public.ability_catalog
  where code = p_ability_code;
  if not found then
    raise exception 'Strumento non trovato.';
  end if;

  select * into v_economy
  from private.ability_store_economy
  where id = 1;
  if not found then
    raise exception 'Configurazione dell’inflazione non disponibile.';
  end if;

  insert into private.ability_store_user_economy(
    user_id, cumulative_aura_earned, last_activity_at
  )
  values (v_user_id, 0, now())
  on conflict (user_id) do nothing;

  select * into v_personal
  from private.ability_store_user_economy
  where user_id = v_user_id
  for update;

  v_community_aura := greatest(
    v_economy.cumulative_aura_earned - v_economy.baseline_aura,
    0
  );

  v_community_raw_steps := floor(
    (sqrt(
      1::numeric
      + (8::numeric * v_community_aura / v_economy.inflation_step_aura)
    ) - 1) / 2
  )::bigint;

  v_personal_raw_steps := floor(
    (sqrt(
      1::numeric
      + (8::numeric * greatest(v_personal.cumulative_aura_earned, 0)
        / v_economy.personal_inflation_step_aura)
    ) - 1) / 2
  )::bigint;

  v_idle_seconds := greatest(
    extract(epoch from (now() - v_personal.last_activity_at)),
    0
  );
  v_pending_decay_steps := floor(
    v_idle_seconds / (v_economy.inflation_decay_hours::numeric * 3600)
  )::bigint;
  v_total_decay_steps :=
    greatest(coalesce(v_personal.decayed_inflation_steps, 0), 0)
    + v_pending_decay_steps;

  v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
  v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);

  v_community_multiplier := power(1 + v_economy.inflation_rate, v_community_steps);
  v_personal_multiplier := power(1 + v_economy.personal_inflation_rate, v_personal_steps);
  v_multiplier := v_community_multiplier * v_personal_multiplier;

  v_price := least(
    2147483647::numeric,
    ceil(v_item.price::numeric * v_multiplier)
  )::integer;

  select balance into v_balance
  from public.bet_wallets
  where user_id = v_user_id
  for update;
  if not found then
    raise exception 'Portafoglio non trovato.';
  end if;
  if v_balance < v_price then
    raise exception 'Aura insufficiente: servono % Aura e ne hai %.', v_price, v_balance;
  end if;

  update public.bet_wallets
  set balance = balance - v_price,
      updated_at = now()
  where user_id = v_user_id;

  insert into public.user_abilities(user_id, ability_code, status, remaining_uses)
  values (v_user_id, v_item.code, 'purchased', 1)
  returning id into v_inventory_id;

  insert into public.bet_transactions(user_id, amount, transaction_type, note)
  values (
    v_user_id,
    -v_price,
    'ability_purchase',
    'Acquisto strumento: ' || v_item.name || ' (' || v_price || ' Aura, inflazione inclusa).'
  );

  return v_inventory_id;
end;
$function$;

revoke all on function private.buy_ability(text) from public, anon;
grant execute on function private.buy_ability(text) to authenticated;
