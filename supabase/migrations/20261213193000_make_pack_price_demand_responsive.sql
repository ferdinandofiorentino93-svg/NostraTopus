-- Responsive Before The K.O. pricing.
-- Demand is measured over a rolling 7-day window of paid pack purchases.
-- Price rises 5% for every 100 packs in that window, and falls as older sales expire.
-- The per-pack price is always kept between 10 and 50 Aura.
 
create index if not exists bet_transactions_collectible_pack_recent_idx
  on public.bet_transactions (created_at desc)
  where transaction_type = 'collectible_pack_purchase' and amount < 0;

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  -- Refresh the pack status RPC.
  select pg_catalog.pg_get_functiondef(
    'public.get_collectible_pack_status()'::pg_catalog.regprocedure
  ) into v_def;

  v_old := 'v_paid_packs_sold bigint := 0;';
  v_new := v_old || E'\n  v_recent_paid_packs bigint := 0;';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status sales counter declaration.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'  where e.id = 1;\n\n  if not found then';
  v_new := v_old;
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status economy lookup.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'  v_inflation_steps := pg_catalog.floor(\n    v_paid_packs_sold::numeric / v_inflation_step_packs\n  )::bigint;';
  v_new := E'  select pg_catalog.count(*) into v_recent_paid_packs\n  from public.bet_transactions t\n  where t.transaction_type = ''collectible_pack_purchase''\n    and t.amount < 0\n    and t.created_at >= pg_catalog.now() - interval ''7 days'';\n\n  v_inflation_steps := pg_catalog.floor(\n    v_recent_paid_packs::numeric / v_inflation_step_packs\n  )::bigint;';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status inflation formula.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'  v_current_price := least(\n    2147483647::numeric,\n    pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n  )::integer;';
  v_new := E'  v_current_price := greatest(\n    10,\n    least(\n      50::numeric,\n      pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n    )::integer\n  );';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status price calculation.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'    ''current_price'', v_current_price,';
  v_new := v_old || E'\n    ''recent_paid_packs_7d'', v_recent_paid_packs,\n    ''demand_window_days'', 7,\n    ''min_price'', 10,\n    ''max_price'', 50,';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status JSON price field.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := 'v_inflation_step_packs - (v_paid_packs_sold % v_inflation_step_packs)';
  v_new := 'v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs)';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack status next-price threshold.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  execute v_def;

  -- Refresh the transactional pack-opening RPC.
  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_def;

  v_old := 'v_paid_packs_sold bigint := 0;';
  v_new := v_old || E'\n  v_recent_paid_packs bigint := 0;';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack-opening sales counter declaration.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'    v_inflation_steps := pg_catalog.floor(\n      v_paid_packs_sold::numeric / v_inflation_step_packs\n    )::bigint;';
  v_new := E'    select pg_catalog.count(*) into v_recent_paid_packs\n    from public.bet_transactions t\n    where t.transaction_type = ''collectible_pack_purchase''\n      and t.amount < 0\n      and t.created_at >= pg_catalog.now() - interval ''7 days'';\n\n    v_inflation_steps := pg_catalog.floor(\n      v_recent_paid_packs::numeric / v_inflation_step_packs\n    )::bigint;';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find paid-opening inflation formula.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'    v_pack_price := least(\n      2147483647::numeric,\n      pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n    )::integer;';
  v_new := E'    v_pack_price := greatest(\n      10,\n      least(\n        50::numeric,\n        pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n      )::integer\n    );';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find charged pack price calculation.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'  v_inflation_steps := pg_catalog.floor(\n    v_paid_packs_sold::numeric / v_inflation_step_packs\n  )::bigint;';
  v_new := E'  select pg_catalog.count(*) into v_recent_paid_packs\n  from public.bet_transactions t\n  where t.transaction_type = ''collectible_pack_purchase''\n    and t.amount < 0\n    and t.created_at >= pg_catalog.now() - interval ''7 days'';\n\n  v_inflation_steps := pg_catalog.floor(\n    v_recent_paid_packs::numeric / v_inflation_step_packs\n  )::bigint;';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find post-opening inflation formula.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'  v_next_pack_price := least(\n    2147483647::numeric,\n    pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n  )::integer;';
  v_new := E'  v_next_pack_price := greatest(\n    10,\n    least(\n      50::numeric,\n      pg_catalog.ceil(v_base_price::numeric * v_multiplier)\n    )::integer\n  );';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find next pack price calculation.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := E'    ''current_price'', v_next_pack_price,';
  v_new := v_old || E'\n    ''recent_paid_packs_7d'', v_recent_paid_packs,\n    ''demand_window_days'', 7,\n    ''min_price'', 10,\n    ''max_price'', 50,';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack-opening JSON price field.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := 'v_inflation_step_packs - (v_paid_packs_sold % v_inflation_step_packs)';
  v_new := 'v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs)';
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find pack-opening next-price threshold.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  execute v_def;
end;
$migration$;

comment on index public.bet_transactions_collectible_pack_recent_idx is
  'Speeds up rolling seven-day demand calculation for paid collectible packs.';
