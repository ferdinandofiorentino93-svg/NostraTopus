
-- Low-Aura benefits are determined from the current wallet balance.
-- Below 60 Aura: 10 free collectible packs/day, then 1 Aura per pack,
-- and 10 free wheel spins/day. At 60 or more: the normal rules return.

alter table private.collectible_pack_daily_usage
  drop constraint if exists collectible_pack_daily_usage_free_packs_used_check;
alter table private.collectible_pack_daily_usage
  add constraint collectible_pack_daily_usage_free_packs_used_check
  check (free_packs_used between 0 and 10);

alter table public.wheel_daily_usage
  drop constraint if exists wheel_daily_usage_free_spins_used_check;
alter table public.wheel_daily_usage
  add constraint wheel_daily_usage_free_spins_used_check
  check (free_spins_used between 0 and 10);

do $low_aura_migration$
declare
  v_def text;
begin
  -- Pack availability and live price.
  v_def := pg_catalog.pg_get_functiondef('public.get_collectible_pack_status()'::pg_catalog.regprocedure);
  v_def := replace(v_def,
    $old$v_wallet_balance integer := 0;$old$,
    $new$v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;$new$);
  v_def := replace(v_def,
    $old$v_free_used := coalesce(v_free_used, 0);$old$,
    $new$v_free_used := coalesce(v_free_used, 0);

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;$new$);
  v_def := replace(v_def,
    $old$v_current_price := greatest(
    10,
    least(
      50::numeric,
      pg_catalog.ceil(v_base_price::numeric * v_multiplier)
    )::integer
  );$old$,
    $new$if v_low_balance_bonus then
    v_current_price := 1;
  else
    v_current_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;$new$);
  v_def := replace(v_def, $old$'free_pack_limit', 5,$old$, $new$'free_pack_limit', v_free_limit,$new$);
  v_def := replace(v_def, $old$'free_packs_remaining', greatest(0, 5 - v_free_used),$old$,
                            $new$'free_packs_remaining', greatest(0, v_free_limit - v_free_used),$new$);
  v_def := replace(v_def, $old$'min_price', 10,$old$,
                            $new$'min_price', case when v_low_balance_bonus then 1 else 10 end,$new$);
  v_def := replace(v_def, $old$'wallet_balance', v_wallet_balance,$old$,
                            $new$'wallet_balance', v_wallet_balance,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,$new$);
  execute v_def;

  -- Pack opening: wallet is checked inside the same transaction that consumes
  -- the free quota or charges Aura and contributes to Bingo.
  v_def := pg_catalog.pg_get_functiondef('public.open_collectible_pack()'::pg_catalog.regprocedure);
  v_def := replace(v_def,
    $old$v_wallet_balance integer := 0;$old$,
    $new$v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;$new$);
  v_def := replace(v_def,
    $old$  ) into v_is_admin;$old$,
    $new$  ) into v_is_admin;

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;$new$);
  v_def := replace(v_def,
    $old$where private.collectible_pack_daily_usage.free_packs_used < 5$old$,
    $new$where private.collectible_pack_daily_usage.free_packs_used < v_free_limit$new$);
  v_def := replace(v_def,
    $old$    if not found then
      raise exception 'Portafoglio Aura non trovato.';
    end if;

    if v_wallet_balance < v_pack_price then$old$,
    $new$    if not found then
      raise exception 'Portafoglio Aura non trovato.';
    end if;

    v_low_balance_bonus := v_wallet_balance < 60;
    v_free_limit := case when v_low_balance_bonus then 10 else 5 end;
    if v_low_balance_bonus then v_pack_price := 1; end if;

    if v_wallet_balance < v_pack_price then$new$);
  v_def := replace(v_def,
    $old$v_free_remaining := greatest(0, 5 - v_free_used);$old$,
    $new$v_free_remaining := greatest(0, v_free_limit - v_free_used);$new$);
  v_def := replace(v_def,
    $old$  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;$old$,
    $new$  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;$new$);
  v_def := replace(v_def,
    $old$v_next_pack_price := greatest(
    10,
    least(
      50::numeric,
      pg_catalog.ceil(v_base_price::numeric * v_multiplier)
    )::integer
  );$old$,
    $new$if v_low_balance_bonus then
    v_next_pack_price := 1;
  else
    v_next_pack_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;$new$);
  v_def := replace(v_def, $old$'free_pack_limit', 5,$old$, $new$'free_pack_limit', v_free_limit,$new$);
  v_def := replace(v_def, $old$'min_price', 10,$old$,
                            $new$'min_price', case when v_low_balance_bonus then 1 else 10 end,$new$);
  v_def := replace(v_def, $old$'wallet_balance', v_wallet_balance,$old$,
                            $new$'wallet_balance', v_wallet_balance,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,$new$);
  execute v_def;

  -- Wheel status reports the exact free-spin quota currently available.
  v_def := pg_catalog.pg_get_functiondef('public.get_wheel_daily_status()'::pg_catalog.regprocedure);
  v_def := replace(v_def,
    $old$v_received integer := 0;$old$,
    $new$v_received integer := 0;
  v_free_limit integer := 5;$new$);
  v_def := replace(v_def,
    $old$  select coalesce(balance,0) into v_balance from public.bet_wallets where user_id=v_user_id;$old$,
    $new$  select coalesce(balance,0) into v_balance from public.bet_wallets where user_id=v_user_id;
  v_free_limit := case when v_balance < 60 then 10 else 5 end;$new$);
  v_def := replace(v_def,
    $old$  return jsonb_build_object('date',v_today,'free_spins_used',v_usage.free_spins_used,
    'free_spins_remaining',5-v_usage.free_spins_used,'extra_spins_available',v_usage.extra_spins_available,
    'extra_spins_used',v_usage.extra_spins_used,'total_spins_remaining',(5-v_usage.free_spins_used)+v_usage.extra_spins_available,
    'points_balance',v_balance,'points_given_today',v_given,'points_received_today',v_received,
    'can_gift_more',v_given<10);$old$,
    $new$  return jsonb_build_object('date',v_today,'free_spins_used',v_usage.free_spins_used,
    'free_spins_limit',v_free_limit,
    'free_spins_remaining',greatest(0,v_free_limit-v_usage.free_spins_used),
    'extra_spins_available',v_usage.extra_spins_available,
    'extra_spins_used',v_usage.extra_spins_used,
    'total_spins_remaining',greatest(0,v_free_limit-v_usage.free_spins_used)+v_usage.extra_spins_available,
    'points_balance',v_balance,'low_balance_bonus_active',v_balance<60,
    'low_balance_threshold',60,'points_given_today',v_given,'points_received_today',v_received,
    'can_gift_more',v_given<10);$new$);
  execute v_def;

  -- Wheel spin checks the wallet at the instant of use, not from stale UI state.
  v_def := pg_catalog.pg_get_functiondef('public.spin_wheel(uuid)'::pg_catalog.regprocedure);
  v_def := replace(v_def,
    $old$v_awarded_card_number integer;$old$,
    $new$v_awarded_card_number integer;
  v_free_limit integer := 5;$new$);
  v_def := replace(v_def,
    $old$  insert into public.wheel_daily_usage(user_id,usage_date)
  values (v_user_id,v_today)
  on conflict do nothing;$old$,
    $new$  select balance into v_wallet_balance
  from public.bet_wallets where user_id = v_user_id for update;
  if not found then raise exception 'Portafoglio non trovato.'; end if;
  v_free_limit := case when v_wallet_balance < 60 then 10 else 5 end;

  insert into public.wheel_daily_usage(user_id,usage_date)
  values (v_user_id,v_today)
  on conflict do nothing;$new$);
  v_def := replace(v_def,
    $old$  if v_usage.free_spins_used < 5 then$old$,
    $new$  if v_usage.free_spins_used < v_free_limit then$new$);
  v_def := replace(v_def,
    $old$    raise exception 'Hai esaurito i 5 giri gratuiti di oggi e non hai giri extra. Puoi riceverne altri in dono.';$old$,
    $new$    raise exception 'Hai esaurito i % giri gratuiti di oggi e non hai giri extra. Puoi riceverne altri in dono.', v_free_limit;$new$);
  v_def := replace(v_def,
    $old$    'is_free_spin',v_is_free,$old$,
    $new$    'is_free_spin',v_is_free,
    'free_spins_limit',v_free_limit,
    'low_balance_bonus_active',(v_free_limit = 10),$new$);
  execute v_def;
end
$low_aura_migration$;
