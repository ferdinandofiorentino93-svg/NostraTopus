-- Suspend package and Strumentopoli inflation for players with <=90 Aura.
-- Inflation resumes only when the current wallet balance is at least 91 Aura.
-- Existing low-balance (<60 Aura) free/discounted pack benefits are preserved.

-- PACK STATUS: show base price and zero displayed inflation at <=90 Aura.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.get_collectible_pack_status()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'inflation_threshold_aura') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  if v_low_balance_bonus then
    v_current_price := 1;
  else
    v_current_price := greatest(',
      '  if v_low_balance_bonus then
    v_current_price := 1;
  elsif v_wallet_balance <= 90 then
    v_current_price := v_base_price;
    v_multiplier := 1;
  else
    v_current_price := greatest('
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  return pg_catalog.jsonb_build_object(
    ''is_admin'', v_is_admin,',
      '  return pg_catalog.jsonb_build_object(
    ''is_admin'', v_is_admin,
    ''wallet_balance'', v_wallet_balance,
    ''inflation_active'', v_wallet_balance > 90,
    ''inflation_threshold_aura'', 90,'
    );

    if pg_catalog.strpos(v_definition, '''inflation_threshold_aura''') = 0 then
      raise exception 'Impossibile aggiornare il riepilogo prezzi delle bustine: struttura RPC inattesa.';
    end if;
    execute v_definition;
  end if;
end;
$migration$;

-- OFFICIAL PACK: determine the package price from the buyer's locked balance.
-- <=90 Aura means base price; <60 Aura keeps its special 1-Aura price.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_definition;

  v_definition := pg_catalog.replace(
    v_definition,
    '    if v_low_balance_bonus then v_pack_price := 1; end if;',
    '    if v_low_balance_bonus then
      v_pack_price := 1;
    elsif v_wallet_balance <= 90 then
      v_pack_price := v_base_price;
    end if;'
  );

  v_definition := pg_catalog.replace(
    v_definition,
    '  if v_low_balance_bonus then
    v_next_pack_price := 1;
  else
    v_next_pack_price := greatest(',
    '  if v_low_balance_bonus then
    v_next_pack_price := 1;
  elsif v_wallet_balance <= 90 then
    v_next_pack_price := v_base_price;
  else
    v_next_pack_price := greatest('
  );

  if pg_catalog.strpos(v_definition, 'elsif v_wallet_balance <= 90') = 0 then
    raise exception 'Impossibile aggiornare il prezzo della bustina ufficiale: struttura RPC inattesa.';
  end if;

  v_definition := pg_catalog.replace(
    v_definition,
    '    ''low_balance_threshold'', 60,',
    '    ''low_balance_threshold'', 60,
    ''inflation_active'', v_wallet_balance > 90,
    ''inflation_threshold_aura'', 90,'
  );

  execute v_definition;
end;
$migration$;

-- STRUMENTOPOLI READ: retain community/personal inflation history, but apply
-- neither component while the current wallet balance is 90 Aura or lower.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.get_ability_store()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'inflation_threshold_aura') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_user_id uuid := auth.uid();',
      '  v_user_id uuid := auth.uid();
  v_wallet_balance integer := 0;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  select * into v_state
  from private.ability_store_economy',
      '  select w.balance into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;
  if not found then
    raise exception ''Portafoglio Aura non trovato.'';
  end if;

  select * into v_state
  from private.ability_store_economy'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
  v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);',
      '  if v_wallet_balance <= 90 then
    v_community_steps := 0;
    v_personal_steps := 0;
  else
    v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
    v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);
  end if;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  return jsonb_build_object(
    ''items'', v_items,',
      '  return jsonb_build_object(
    ''wallet_balance'', v_wallet_balance,
    ''inflation_active'', v_wallet_balance > 90,
    ''inflation_threshold_aura'', 90,
    ''items'', v_items,'
    );

    if pg_catalog.strpos(v_definition, 'v_wallet_balance') = 0
       or pg_catalog.strpos(v_definition, '''inflation_threshold_aura''') = 0
       or pg_catalog.strpos(v_definition, 'v_community_steps := 0') = 0 then
      raise exception 'Impossibile aggiornare il listino Strumentopoli: struttura RPC inattesa.';
    end if;

    execute v_definition;
  end if;
end;
$migration$;

-- STRUMENTOPOLI PURCHASE: lock the wallet before pricing and use the exact
-- same threshold as the store display, so a client cannot bypass the rule.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.buy_ability(text)'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'if v_balance <= 90 then') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  select * into v_personal
  from private.ability_store_user_economy
  where user_id = v_user_id
  for update;',
      '  select * into v_personal
  from private.ability_store_user_economy
  where user_id = v_user_id
  for update;

  select w.balance into v_balance
  from public.bet_wallets w
  where w.user_id = v_user_id
  for update;
  if not found then
    raise exception ''Portafoglio non trovato.'';
  end if;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
  v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);',
      '  if v_balance <= 90 then
    v_community_steps := 0;
    v_personal_steps := 0;
  else
    v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
    v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);
  end if;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  select balance into v_balance
  from public.bet_wallets
  where user_id = v_user_id
  for update;
  if not found then
    raise exception ''Portafoglio non trovato.'';
  end if;
  if v_balance < v_price then',
      '  if v_balance < v_price then'
    );

    if pg_catalog.strpos(v_definition, 'if v_balance <= 90 then') = 0
       or pg_catalog.strpos(v_definition, 'for update;') = 0 then
      raise exception 'Impossibile aggiornare il prezzo di acquisto degli strumenti: struttura RPC inattesa.';
    end if;

    execute v_definition;
  end if;
end;
$migration$;
