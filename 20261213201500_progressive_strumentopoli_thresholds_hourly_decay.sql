-- Strumentopoli: progressive Aura thresholds and faster inactivity decay.
-- Community and personal thresholds use cumulative steps:
-- 250, then 500 more, then 750 more, then 1,000 more, etc.
-- One inflation step decays every 12 complete hours without Aura movement.

alter table private.ability_store_economy
  add column if not exists inflation_decay_hours integer not null default 12
    check (inflation_decay_hours > 0);

update private.ability_store_economy
set inflation_step_aura = 250,
    personal_inflation_step_aura = 250,
    inflation_decay_hours = 12,
    updated_at = now()
where id = 1;

create or replace function private.track_ability_store_aura_earned()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid;
  v_delta bigint := 0;
  v_has_activity boolean := false;
  v_decay_hours integer := 12;
begin
  if tg_op = 'INSERT' then
    v_user_id := new.user_id;
    v_delta := greatest(coalesce(new.total_points, 0), 0)::bigint;
    v_has_activity := coalesce(new.total_points, 0) <> 0;
  elsif tg_op = 'UPDATE' then
    v_user_id := new.user_id;
    v_delta := greatest(
      coalesce(new.total_points, 0) - coalesce(old.total_points, 0),
      0
    )::bigint;
    v_has_activity := new.total_points is distinct from old.total_points;
  else
    return old;
  end if;

  select greatest(coalesce(inflation_decay_hours, 12), 1)
    into v_decay_hours
  from private.ability_store_economy
  where id = 1;

  if v_delta > 0 then
    update private.ability_store_economy
    set cumulative_aura_earned = cumulative_aura_earned + v_delta,
        updated_at = now()
    where id = 1;
  end if;

  if v_has_activity and v_user_id is not null then
    insert into private.ability_store_user_economy(
      user_id,
      cumulative_aura_earned,
      last_activity_at,
      decayed_inflation_steps,
      updated_at
    )
    values (v_user_id, v_delta, now(), 0, now())
    on conflict (user_id) do update
    set decayed_inflation_steps =
          private.ability_store_user_economy.decayed_inflation_steps
          + floor(
              greatest(
                extract(epoch from (now() - private.ability_store_user_economy.last_activity_at)),
                0
              ) / (v_decay_hours::numeric * 3600)
            )::bigint,
        cumulative_aura_earned =
          private.ability_store_user_economy.cumulative_aura_earned
          + excluded.cumulative_aura_earned,
        last_activity_at = now(),
        updated_at = now();
  end if;

  return new;
end;
$function$;

create or replace function private.get_ability_store()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_state private.ability_store_economy%rowtype;
  v_personal private.ability_store_user_economy%rowtype;
  v_community_aura bigint;
  v_community_raw_steps bigint;
  v_personal_raw_steps bigint;
  v_pending_decay_steps bigint;
  v_total_decay_steps bigint;
  v_community_steps bigint;
  v_personal_steps bigint;
  v_idle_seconds numeric;
  v_idle_total_minutes bigint;
  v_inactivity_hours bigint;
  v_inactivity_minutes bigint;
  v_remaining_seconds numeric;
  v_remaining_total_minutes bigint;
  v_next_decay_hours bigint;
  v_next_decay_minutes bigint;
  v_multiplier numeric;
  v_community_multiplier numeric;
  v_personal_multiplier numeric;
  v_items jsonb;
  v_next_threshold bigint;
  v_personal_next_threshold bigint;
begin
  if v_user_id is null then
    raise exception 'Devi accedere a Strumentopoli.';
  end if;

  select * into v_state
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
  where user_id = v_user_id;

  v_community_aura := greatest(
    v_state.cumulative_aura_earned - v_state.baseline_aura,
    0
  );

  v_community_raw_steps := floor(
    (sqrt(
      1::numeric
      + (8::numeric * v_community_aura / v_state.inflation_step_aura)
    ) - 1) / 2
  )::bigint;

  v_personal_raw_steps := floor(
    (sqrt(
      1::numeric
      + (8::numeric * greatest(v_personal.cumulative_aura_earned, 0)
        / v_state.personal_inflation_step_aura)
    ) - 1) / 2
  )::bigint;

  v_idle_seconds := greatest(
    extract(epoch from (now() - v_personal.last_activity_at)),
    0
  );
  v_idle_total_minutes := floor(v_idle_seconds / 60)::bigint;
  v_inactivity_hours := floor(v_idle_total_minutes / 60)::bigint;
  v_inactivity_minutes := mod(v_idle_total_minutes, 60)::bigint;

  v_pending_decay_steps := floor(
    v_idle_seconds / (v_state.inflation_decay_hours::numeric * 3600)
  )::bigint;
  v_total_decay_steps :=
    greatest(coalesce(v_personal.decayed_inflation_steps, 0), 0)
    + v_pending_decay_steps;

  v_community_steps := greatest(v_community_raw_steps - v_total_decay_steps, 0);
  v_personal_steps := greatest(v_personal_raw_steps - v_total_decay_steps, 0);

  v_community_multiplier := power(1 + v_state.inflation_rate, v_community_steps);
  v_personal_multiplier := power(1 + v_state.personal_inflation_rate, v_personal_steps);
  v_multiplier := v_community_multiplier * v_personal_multiplier;

  v_next_threshold := v_state.baseline_aura
    + (
      v_state.inflation_step_aura::bigint
      * (v_community_raw_steps + 1)
      * (v_community_raw_steps + 2) / 2
    );
  v_personal_next_threshold :=
    v_state.personal_inflation_step_aura::bigint
    * (v_personal_raw_steps + 1)
    * (v_personal_raw_steps + 2) / 2;

  v_remaining_seconds :=
    (v_state.inflation_decay_hours::numeric * 3600)
    - mod(v_idle_seconds, v_state.inflation_decay_hours::numeric * 3600);
  v_remaining_total_minutes := ceil(v_remaining_seconds / 60)::bigint;
  v_next_decay_hours := floor(v_remaining_total_minutes / 60)::bigint;
  v_next_decay_minutes := mod(v_remaining_total_minutes, 60)::bigint;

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
    'inflation_steps', v_community_steps + v_personal_steps,
    'inflation_step_aura', v_state.inflation_step_aura,
    'inflation_rate_per_step_percent', round(v_state.inflation_rate * 100, 2),
    'community_inflation_steps', v_community_steps,
    'community_inflation_raw_steps', v_community_raw_steps,
    'community_inflation_percent', round((v_community_multiplier - 1) * 100, 2),
    'community_next_step_aura', v_state.inflation_step_aura
      * (v_community_raw_steps + 1),
    'personal_aura_generated', v_personal.cumulative_aura_earned,
    'personal_inflation_step_aura', v_state.personal_inflation_step_aura,
    'personal_inflation_rate_per_step_percent', round(v_state.personal_inflation_rate * 100, 2),
    'personal_inflation_steps', v_personal_steps,
    'personal_inflation_raw_steps', v_personal_raw_steps,
    'personal_inflation_percent', round((v_personal_multiplier - 1) * 100, 2),
    'personal_next_step_aura', v_state.personal_inflation_step_aura
      * (v_personal_raw_steps + 1),
    'inflation_decay_hours', v_state.inflation_decay_hours,
    'inactivity_hours', v_inactivity_hours,
    'inactivity_minutes', v_inactivity_minutes,
    'inactivity_total_minutes', v_idle_total_minutes,
    'inflation_decay_steps', v_total_decay_steps,
    'persisted_inflation_decay_steps', coalesce(v_personal.decayed_inflation_steps, 0),
    'pending_inflation_decay_steps', v_pending_decay_steps,
    'hours_until_next_decay', v_next_decay_hours,
    'minutes_until_next_decay', v_next_decay_minutes,
    'minutes_until_next_decay_total', v_remaining_total_minutes,
    'inflation_decay_days', v_state.inflation_decay_days,
    'inactivity_days', floor(v_idle_seconds / 86400)::bigint,
    'days_until_next_decay', ceil(v_remaining_seconds / 86400)::bigint,
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'price_multiplier', v_multiplier,
    'next_threshold_aura', v_next_threshold,
    'aura_to_next_inflation', greatest(
      v_next_threshold - v_state.cumulative_aura_earned,
      0
    ),
    'personal_next_threshold_aura', v_personal_next_threshold,
    'personal_aura_to_next_inflation', greatest(
      v_personal_next_threshold - v_personal.cumulative_aura_earned,
      0
    )
  );
end;
$function$;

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

  update private.ability_store_user_economy
  set decayed_inflation_steps =
        decayed_inflation_steps + v_pending_decay_steps,
      last_activity_at = now(),
      updated_at = now()
  where user_id = v_user_id;

  return v_inventory_id;
end;
$function$;

revoke all on function private.track_ability_store_aura_earned() from public, anon, authenticated;
revoke all on function private.get_ability_store() from public, anon;
grant execute on function private.get_ability_store() to authenticated;
revoke all on function private.buy_ability(text) from public, anon;
grant execute on function private.buy_ability(text) to authenticated;
