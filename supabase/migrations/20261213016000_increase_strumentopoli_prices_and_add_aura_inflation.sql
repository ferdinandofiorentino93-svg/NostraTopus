create table if not exists private.ability_store_economy (
  id smallint primary key check (id = 1),
  baseline_aura bigint not null,
  cumulative_aura_earned bigint not null,
  inflation_step_aura integer not null check (inflation_step_aura > 0),
  inflation_rate numeric(8,6) not null check (inflation_rate >= 0),
  updated_at timestamptz not null default now()
);

alter table private.ability_store_economy enable row level security;
revoke all on table private.ability_store_economy from public, anon, authenticated;

insert into private.ability_store_economy (
  id, baseline_aura, cumulative_aura_earned, inflation_step_aura, inflation_rate
)
select
  1,
  greatest(coalesce(sum(total_points), 0), 0)::bigint,
  greatest(coalesce(sum(total_points), 0), 0)::bigint,
  250,
  0.05
from public.leaderboard
on conflict (id) do nothing;

update public.ability_catalog
set price = case code
  when 'macumba' then 55
  when 'stalking' then 65
  when 'dignita' then 80
  when 'sbugbata_finale' then 250
  when 'non_e_dignitoso' then 100
  when 'dentro_il_prepuzio' then 120
  when 'smarmellata' then 60
  else price
end
where code in (
  'macumba',
  'stalking',
  'dignita',
  'sbugbata_finale',
  'non_e_dignitoso',
  'dentro_il_prepuzio',
  'smarmellata'
);

create or replace function private.track_ability_store_aura_earned()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_delta bigint := 0;
begin
  if tg_op = 'INSERT' then
    v_delta := greatest(coalesce(new.total_points, 0), 0)::bigint;
  elsif tg_op = 'UPDATE' then
    v_delta := greatest(
      coalesce(new.total_points, 0) - coalesce(old.total_points, 0),
      0
    )::bigint;
  end if;

  if v_delta > 0 then
    update private.ability_store_economy
    set cumulative_aura_earned = cumulative_aura_earned + v_delta,
        updated_at = now()
    where id = 1;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$function$;

revoke all on function private.track_ability_store_aura_earned() from public, anon, authenticated;

drop trigger if exists track_ability_store_aura_earned on public.leaderboard;
create trigger track_ability_store_aura_earned
after insert or update on public.leaderboard
for each row
execute function private.track_ability_store_aura_earned();

create or replace function private.get_ability_store()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_state private.ability_store_economy%rowtype;
  v_steps bigint;
  v_multiplier numeric;
  v_items jsonb;
  v_next_threshold bigint;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere a Strumentopoli.';
  end if;

  select * into v_state
  from private.ability_store_economy
  where id = 1;

  if not found then
    raise exception 'Configurazione dell’inflazione non disponibile.';
  end if;

  v_steps := floor(
    greatest(v_state.cumulative_aura_earned - v_state.baseline_aura, 0)::numeric
    / v_state.inflation_step_aura
  )::bigint;

  v_multiplier := power(1 + v_state.inflation_rate, v_steps);
  v_next_threshold := v_state.baseline_aura
    + ((v_steps + 1) * v_state.inflation_step_aura);

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'code', catalog.code,
        'name', catalog.name,
        'description', catalog.description,
        'base_price', catalog.price,
        'price', least(
          2147483647::numeric,
          ceil(catalog.price::numeric * v_multiplier)
        )::integer,
        'sort_order', catalog.sort_order
      )
      order by catalog.sort_order
    ),
    '[]'::jsonb
  )
  into v_items
  from public.ability_catalog catalog;

  return jsonb_build_object(
    'items', v_items,
    'community_aura_generated', v_state.cumulative_aura_earned,
    'baseline_aura', v_state.baseline_aura,
    'inflation_steps', v_steps,
    'inflation_step_aura', v_state.inflation_step_aura,
    'inflation_rate_per_step_percent', round(v_state.inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'price_multiplier', v_multiplier,
    'next_threshold_aura', v_next_threshold,
    'aura_to_next_inflation', greatest(
      v_next_threshold - v_state.cumulative_aura_earned,
      0
    )
  );
end;
$function$;

revoke all on function private.get_ability_store() from public, anon;
grant execute on function private.get_ability_store() to authenticated;

create or replace function public.get_ability_store()
returns jsonb
language sql
set search_path = ''
as $function$
  select private.get_ability_store();
$function$;

revoke all on function public.get_ability_store() from public, anon;
grant execute on function public.get_ability_store() to authenticated;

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

  v_steps := floor(
    greatest(v_economy.cumulative_aura_earned - v_economy.baseline_aura, 0)::numeric
    / v_economy.inflation_step_aura
  )::bigint;

  v_multiplier := power(1 + v_economy.inflation_rate, v_steps);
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
