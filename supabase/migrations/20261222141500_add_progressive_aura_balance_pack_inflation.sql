-- Add a second, player-balance-based inflation layer to official collectible packs.
-- At 850 Aura the high-balance price floor is 80 Aura.
-- Every complete additional 50 Aura compounds that layer by 5%.
-- Existing demand pricing, low-balance benefits, Bingo contributions and JumanJi
-- modifiers remain in place; this additional layer applies only at balances >= 850.

do $migration$
declare
  v_wrapper_source text;
  v_impl_name text;
  v_impl_oid oid;
  v_definition text;
  v_old text;
  v_new text;
begin
  -- Patch the transactional RPC that actually charges the wallet.
  select p.prosrc
    into v_wrapper_source
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'open_collectible_pack'
    and p.pronargs = 0
  order by p.oid desc
  limit 1;

  if v_wrapper_source is null then
    raise exception 'Could not find the public open_collectible_pack() wrapper.';
  end if;

  v_impl_name := (pg_catalog.regexp_match(
    v_wrapper_source,
    '(nt_api_secdef_impl_[0-9]+)'
  ))[1];

  if v_impl_name is null then
    raise exception 'Could not resolve the private implementation of open_collectible_pack().';
  end if;

  select p.oid
    into v_impl_oid
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname = v_impl_name
    and p.pronargs = 0;

  if v_impl_oid is null then
    raise exception 'The private implementation of open_collectible_pack() was not found.';
  end if;

  select pg_catalog.pg_get_functiondef(v_impl_oid)
    into v_definition;

  -- Charge the additional balance tier after the existing demand and JumanJi
  -- pricing. The existing 150-Aura cap remains for the old pricing layer only.
  v_old := E'    v_pack_price := least(150::numeric,\n      pg_catalog.ceil(v_pack_price::numeric * v_jumanji_multiplier))::integer;\n\n    if v_wallet_balance < v_pack_price then';
  v_new := E'    v_pack_price := least(150::numeric,\n      pg_catalog.ceil(v_pack_price::numeric * v_jumanji_multiplier))::integer;\n\n    if v_wallet_balance >= 850 then\n      v_pack_price := least(\n        2147483647::numeric,\n        pg_catalog.ceil(\n          greatest(80::numeric, v_pack_price::numeric)\n          * pg_catalog.power(\n              1.05::numeric,\n              least(\n                500::numeric,\n                pg_catalog.floor((v_wallet_balance::numeric - 850) / 50)\n              )\n            )\n        )\n      )::integer;\n    end if;\n\n    if v_wallet_balance < v_pack_price then';

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not find the expected purchase-price calculation in open_collectible_pack().';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  -- Recalculate the price returned to the UI using the post-purchase balance
  -- (or the current balance for a free opening).
  v_old := E'  if v_is_free then\n    select coalesce(w.balance, 0)\n      into v_wallet_balance\n    from public.bet_wallets w\n    where w.user_id = v_user_id;\n  end if;\n  v_low_balance_bonus := v_wallet_balance < 60;';
  v_new := E'  if v_is_free then\n    select coalesce(w.balance, 0)\n      into v_wallet_balance\n    from public.bet_wallets w\n    where w.user_id = v_user_id;\n  end if;\n\n  if v_wallet_balance >= 850 then\n    v_next_pack_price := least(\n      2147483647::numeric,\n      pg_catalog.ceil(\n        greatest(80::numeric, v_next_pack_price::numeric)\n        * pg_catalog.power(\n            1.05::numeric,\n            least(\n              500::numeric,\n              pg_catalog.floor((v_wallet_balance::numeric - 850) / 50)\n            )\n          )\n      )\n    )::integer;\n  end if;\n\n  v_low_balance_bonus := v_wallet_balance < 60;';

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not find the post-opening price calculation in open_collectible_pack().';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  v_old := E'    ''wallet_balance'', v_wallet_balance,';
  v_new := v_old || E'\n    ''balance_inflation_active'', v_wallet_balance >= 850,\n    ''balance_inflation_threshold'', 850,\n    ''balance_inflation_step_aura'', 50,\n    ''balance_inflation_rate_percent'', 5,';

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not add balance-inflation metadata to open_collectible_pack().';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  execute v_definition;

  -- Patch the status RPC so the displayed price uses exactly the same tier.
  select p.prosrc
    into v_wrapper_source
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'get_collectible_pack_status'
    and p.pronargs = 0
  order by p.oid desc
  limit 1;

  if v_wrapper_source is null then
    raise exception 'Could not find the public get_collectible_pack_status() wrapper.';
  end if;

  v_impl_name := (pg_catalog.regexp_match(
    v_wrapper_source,
    '(nt_api_secdef_impl_[0-9]+)'
  ))[1];

  if v_impl_name is null then
    raise exception 'Could not resolve the private implementation of get_collectible_pack_status().';
  end if;

  select p.oid
    into v_impl_oid
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private'
    and p.proname = v_impl_name
    and p.pronargs = 0;

  if v_impl_oid is null then
    raise exception 'The private implementation of get_collectible_pack_status() was not found.';
  end if;

  select pg_catalog.pg_get_functiondef(v_impl_oid)
    into v_definition;

  v_old := E'  v_current_price := least(150::numeric,\n    pg_catalog.ceil(v_current_price::numeric * v_jumanji_multiplier))::integer;\n\n  select coalesce(w.balance, 0)';
  v_new := E'  v_current_price := least(150::numeric,\n    pg_catalog.ceil(v_current_price::numeric * v_jumanji_multiplier))::integer;\n\n  if v_wallet_balance >= 850 then\n    v_current_price := least(\n      2147483647::numeric,\n      pg_catalog.ceil(\n        greatest(80::numeric, v_current_price::numeric)\n        * pg_catalog.power(\n            1.05::numeric,\n            least(\n              500::numeric,\n              pg_catalog.floor((v_wallet_balance::numeric - 850) / 50)\n            )\n          )\n      )\n    )::integer;\n  end if;\n\n  select coalesce(w.balance, 0)';

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not find the expected status-price calculation in get_collectible_pack_status().';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  v_old := E'    ''wallet_balance'', v_wallet_balance,';
  v_new := v_old || E'\n    ''balance_inflation_active'', v_wallet_balance >= 850,\n    ''balance_inflation_threshold'', 850,\n    ''balance_inflation_step_aura'', 50,\n    ''balance_inflation_rate_percent'', 5,';

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not add balance-inflation metadata to get_collectible_pack_status().';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  execute v_definition;
end;
$migration$;
