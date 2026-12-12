update public.ability_catalog
set price = case code
  when 'macumba' then 60
  when 'stalking' then 80
  when 'dignita' then 100
  when 'sbugbata_finale' then 250
  when 'non_e_dignitoso' then 150
  when 'dentro_il_prepuzio' then 180
  when 'smarmellata' then 60
  else price
end
where code in (
  'macumba','stalking','dignita','sbugbata_finale',
  'non_e_dignitoso','dentro_il_prepuzio','smarmellata'
);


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
  v_balance integer;
  v_inventory_id uuid;
  v_steps bigint;
  v_multiplier numeric;
  v_price integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per acquistare uno strumento.';
  end if;

  select * into v_item
  from public.ability_catalog
  where code=p_ability_code;
  if not found then
    raise exception 'Strumento non trovato.';
  end if;

  select * into v_economy
  from private.ability_store_economy
  where id=1;
  if not found then
    raise exception 'Configurazione dell’inflazione non disponibile.';
  end if;

  v_steps := floor(
    greatest(v_economy.cumulative_aura_earned-v_economy.baseline_aura,0)::numeric
    / v_economy.inflation_step_aura
  )::bigint;
  v_multiplier := power(1+v_economy.inflation_rate,v_steps);
  v_price := least(
    2147483647::numeric,
    ceil(v_item.price::numeric*v_multiplier)
  )::integer;

  select balance into v_balance
  from public.bet_wallets
  where user_id=v_user_id
  for update;
  if not found then
    raise exception 'Portafoglio non trovato.';
  end if;
  if v_balance<v_price then
    raise exception 'Aura insufficiente: servono % Aura e ne hai %.',v_price,v_balance;
  end if;

  update public.bet_wallets
  set balance=balance-v_price,updated_at=now()
  where user_id=v_user_id;

  insert into public.user_abilities(user_id,ability_code,status,remaining_uses)
  values (v_user_id,v_item.code,'purchased',1)
  returning id into v_inventory_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (
    v_user_id,-v_price,'ability_purchase',
    'Acquisto strumento: '||v_item.name||' ('||v_price||' Aura, inflazione inclusa).'
  );

  return v_inventory_id;
end;
$function$;

revoke all on function private.buy_ability(text) from public, anon;
grant execute on function private.buy_ability(text) to authenticated;

drop function if exists public.get_ability_shop();
drop function if exists private.get_ability_shop();
drop function if exists private.get_ability_economy_snapshot();
drop table if exists private.ability_economy_settings;
