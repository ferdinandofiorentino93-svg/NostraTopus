-- Giftable, one-use pack credits with a guaranteed CMP-or-higher card pool.
create table if not exists private.collectible_bonus_pack_credits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  pack_type text not null default 'cmp_plus'
    check (pack_type = 'cmp_plus'),
  sender_label text,
  created_at timestamptz not null default now(),
  opened_at timestamptz
);

create index if not exists collectible_bonus_pack_credits_unopened_idx
  on private.collectible_bonus_pack_credits (user_id, created_at, id)
  where opened_at is null;

revoke all on table private.collectible_bonus_pack_credits from public, anon, authenticated;

create or replace function public.get_collectible_pack_status()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_free_used integer := 0;
  v_low_balance_paid_used integer := 0;
  v_paid_packs_sold bigint := 0;
  v_recent_paid_packs bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_current_price integer := 10;
  v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;
  v_bonus_packs_remaining integer := 0;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per consultare le bustine disponibili.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  select coalesce(u.free_packs_used, 0)
    into v_free_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_free_used := coalesce(v_free_used, 0);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  select e.paid_packs_sold, e.base_price, e.inflation_step_packs, e.inflation_rate
  into v_paid_packs_sold, v_base_price, v_inflation_step_packs, v_inflation_rate
  from private.collectible_pack_economy e
  where e.id = 1;

  if not found then
    raise exception 'Configurazione economica delle bustine non disponibile.';
  end if;

  select pg_catalog.count(*) into v_recent_paid_packs
  from public.bet_transactions t
  where t.transaction_type = 'collectible_pack_purchase'
    and t.amount < 0
    and t.created_at >= pg_catalog.now() - interval '7 days';

  v_inflation_steps := pg_catalog.floor(
    v_recent_paid_packs::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);

  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_current_price := 1;
  elsif v_low_balance_bonus then
    v_current_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
    v_current_price := v_base_price;
    v_multiplier := 1;
  else
    v_current_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;

  select coalesce(w.balance, 0)
    into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;

  select pg_catalog.count(*)::integer
    into v_bonus_packs_remaining
  from private.collectible_bonus_pack_credits b
  where b.user_id = v_user_id
    and b.pack_type = 'cmp_plus'
    and b.opened_at is null;

  return pg_catalog.jsonb_build_object(
    'is_admin', v_is_admin,
    'wallet_balance', v_wallet_balance,
    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),
    'inflation_threshold_aura', 90,
    'free_pack_limit', v_free_limit,
    'free_packs_used', v_free_used,
    'free_packs_remaining', greatest(0, v_free_limit - v_free_used),
    'bonus_packs_remaining', v_bonus_packs_remaining,
    'low_balance_paid_pack_limit', 12,
    'low_balance_paid_packs_used', v_low_balance_paid_used,
    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),
    'low_balance_paid_pack_limit_active', v_low_balance_bonus,
    'base_price', v_base_price,
    'current_price', v_current_price,
    'recent_paid_packs_7d', v_recent_paid_packs,
    'demand_window_days', 7,
    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,
    'max_price', 50,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,
    'paid_packs_sold', v_paid_packs_sold,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs))
  );
end;
$function$;

create or replace function public.open_collectible_pack_with_intro()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public', 'private'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_show_intro boolean;
  v_owned_card_ids uuid[] := array[]::uuid[];
  v_new_card_ids uuid[] := array[]::uuid[];
  v_pack_result jsonb;
  v_pack jsonb;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_card_rarity text;
  v_rarity_roll numeric;
  v_bonus_credit_id uuid;
  v_iteration integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  v_show_intro := public.claim_collectible_first_opening_intro();
  if v_show_intro then
    return jsonb_build_object('show_intro', true);
  end if;

  if exists (
    select 1 from private.collectible_pack_action_blocks b
    where b.user_id = v_user_id
      and b.action_key = 'collectible_pack_open'
      and b.blocked_until > pg_catalog.now()
  ) then
    raise exception 'Al momento non puoi aprire bustine. Riprova più tardi.'
      using errcode = 'P0001';
  end if;

  select coalesce(array_agg(owned.card_id), array[]::uuid[])
    into v_owned_card_ids
  from public.user_collectible_cards as owned
  where owned.user_id = v_user_id;

  -- Claim one bonus credit atomically. Bonus packs take priority over daily
  -- free and paid packs, and never debit Aura or increment daily pack usage.
  select b.id
    into v_bonus_credit_id
  from private.collectible_bonus_pack_credits b
  where b.user_id = v_user_id
    and b.pack_type = 'cmp_plus'
    and b.opened_at is null
  order by b.created_at, b.id
  limit 1
  for update skip locked;

  if v_bonus_credit_id is not null then
    update private.collectible_bonus_pack_credits
    set opened_at = pg_catalog.now()
    where id = v_bonus_credit_id;

    -- The configured weights preserve the relative CMP / Profetica / Omega
    -- pull-rate proportions, normalized over those three rarities only.
    for v_iteration in 1..5 loop
      v_rarity_roll := pg_catalog.random() * 5.925;
      if v_rarity_roll < 4.375 then
        v_card_rarity := 'cmp';
      elsif v_rarity_roll < 5.875 then
        v_card_rarity := 'profetica';
      else
        v_card_rarity := 'omega';
      end if;

      select c.id
        into v_card_id
      from public.collectible_cards c
      where c.rarity_key = v_card_rarity
        and c.storage_path is not null
        and pg_catalog.btrim(c.storage_path) <> ''
      order by pg_catalog.random()
      limit 1;

      -- A temporarily empty sub-pool may fall back only to another allowed
      -- rarity, never to a lower tier or Forbidden.
      if v_card_id is null then
        select c.id, c.rarity_key
          into v_card_id, v_card_rarity
        from public.collectible_cards c
        where c.rarity_key in ('cmp', 'profetica', 'omega')
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;
      end if;

      if v_card_id is null then
        raise exception 'Pool delle carte CMP o superiori non disponibile.'
          using errcode = 'P0001';
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
    end loop;

    insert into public.user_collectible_cards (
      user_id, card_id, quantity, first_obtained_at, last_obtained_at
    )
    select
      v_user_id, d.card_id, pg_catalog.count(*)::integer,
      pg_catalog.now(), pg_catalog.now()
    from pg_catalog.unnest(v_drawn_ids) as d(card_id)
    group by d.card_id
    on conflict (user_id, card_id)
    do update set
      quantity = public.user_collectible_cards.quantity + excluded.quantity,
      last_obtained_at = pg_catalog.now();

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', c.id,
          'name', c.name,
          'public_number', c.public_number,
          'rarity_key', c.rarity_key,
          'storage_path', c.storage_path
        )
        order by d.ordinality
      ),
      '[]'::jsonb
    )
    into v_pack
    from pg_catalog.unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
    join public.collectible_cards c on c.id = d.card_id;

    v_pack_result := public.get_collectible_pack_status()
      || pg_catalog.jsonb_build_object(
        'cards', v_pack,
        'is_free', false,
        'is_bonus_pack', true,
        'bonus_pack_type', 'cmp_plus',
        'pack_cost', 0,
        'bingo_contribution', 0
      );
  else
    v_pack_result := public.open_collectible_pack();
  end if;

  select coalesce(array_agg(distinct drawn.id), array[]::uuid[])
    into v_new_card_ids
  from pg_catalog.jsonb_to_recordset(
    coalesce(v_pack_result -> 'cards', '[]'::jsonb)
  ) as drawn(id uuid)
  where not (drawn.id = any(v_owned_card_ids));

  return v_pack_result || pg_catalog.jsonb_build_object(
    'show_intro', false,
    'new_card_ids', pg_catalog.to_jsonb(v_new_card_ids)
  );
end;
$function$;

grant execute on function public.get_collectible_pack_status() to authenticated;
grant execute on function public.open_collectible_pack_with_intro() to authenticated;
