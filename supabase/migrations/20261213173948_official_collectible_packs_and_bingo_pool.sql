-- Official Before The K.O. pack opening:
-- five free packs per user/day (Europe/Rome), then paid packs at 10 Aura.
-- Every paid pack contributes its full price to the Bingo pool.
-- After every 100 paid packs sold globally, pack prices increase by 5%.

create table if not exists private.collectible_pack_economy (
  id smallint primary key default 1 check (id = 1),
  paid_packs_sold bigint not null default 0 check (paid_packs_sold >= 0),
  base_price integer not null default 10 check (base_price > 0),
  inflation_step_packs integer not null default 100 check (inflation_step_packs > 0),
  inflation_rate numeric(8,6) not null default 0.05 check (inflation_rate >= 0),
  updated_at timestamptz not null default now()
);

insert into private.collectible_pack_economy (
  id, paid_packs_sold, base_price, inflation_step_packs, inflation_rate
)
values (1, 0, 10, 100, 0.05)
on conflict (id) do nothing;

create table if not exists private.collectible_pack_daily_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  usage_date date not null,
  free_packs_used smallint not null default 0
    check (free_packs_used between 0 and 5),
  updated_at timestamptz not null default now(),
  primary key (user_id, usage_date)
);

alter table private.collectible_pack_economy enable row level security;
alter table private.collectible_pack_daily_usage enable row level security;
revoke all on table private.collectible_pack_economy
  from public, anon, authenticated;
revoke all on table private.collectible_pack_daily_usage
  from public, anon, authenticated;

alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;

alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (
    transaction_type = any (array[
      'welcome'::text,
      'wager'::text,
      'payout'::text,
      'refund'::text,
      'ability_purchase'::text,
      'dignita_refund'::text,
      'wheel_reward'::text,
      'wheel_gift'::text,
      'challenge_game'::text,
      'challenge_reward'::text,
      'card_burn'::text,
      'market_bid'::text,
      'market_bid_refund'::text,
      'market_sale'::text,
      'bingo_entry'::text,
      'bingo_prize'::text,
      'bingo_refund'::text,
      'collectible_pack_purchase'::text
    ])
  );

-- Keep the global singleton rule for Forbidden, but move its unused probability
-- mass to Non Dignitosa when the unique card has already been claimed or has no art.
-- Indegna is temporarily absent from the distribution; its full share is added
-- to Non Dignitosa until the administrator asks to restore it.
create or replace function public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
begin
  if v_roll < 0.000005 then
    if p_allow_forbidden and auth.uid() is not null then
      perform pg_catalog.pg_advisory_xact_lock(913202612, 91);

      if not exists (
        select 1 from public.collectible_forbidden_claim claim
      ) then
        select c.id
          into v_card_id
        from public.collectible_cards c
        where c.public_number = 91
          and c.rarity_key = 'forbidden'
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;

        if v_card_id is not null then
          insert into public.collectible_forbidden_claim (
            singleton, card_id, claimed_by, claimed_at
          )
          values (true, v_card_id, auth.uid(), pg_catalog.now())
          on conflict (singleton) do nothing;

          if found then
            return v_card_id;
          end if;
        end if;
      end if;
    end if;

    v_selected_rarity := 'non-dignitosa';
  elsif v_roll < 0.250005 then
    v_selected_rarity := 'omega';
  elsif v_roll < 0.750005 then
    v_selected_rarity := 'profetica';
  elsif v_roll < 6.125005 then
    v_selected_rarity := 'cmp';
  elsif v_roll < 22.750005 then
    v_selected_rarity := 'dignitosa';
  else
    v_selected_rarity := 'non-dignitosa';
  end if;

  select c.id
    into v_card_id
  from public.collectible_cards c
  where c.rarity_key = v_selected_rarity
    and c.storage_path is not null
    and pg_catalog.btrim(c.storage_path) <> ''
  order by pg_catalog.random()
  limit 1;

  if v_card_id is not null then
    return v_card_id;
  end if;

  if v_selected_rarity = 'non-dignitosa' then
    v_fallback_rarities := array['dignitosa', 'cmp', 'profetica', 'omega']::text[];
  else
    v_fallback_rarities := array['non-dignitosa', 'dignitosa', 'cmp', 'profetica', 'omega']::text[];
  end if;

  foreach v_fallback_rarity in array v_fallback_rarities loop
    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_fallback_rarity
      and c.storage_path is not null
      and pg_catalog.btrim(c.storage_path) <> ''
    order by pg_catalog.random()
    limit 1;

    if v_card_id is not null then
      return v_card_id;
    end if;
  end loop;

  raise exception 'Per aprire una bustina serve almeno una carta con illustrazione caricata.'
    using errcode = 'P0001';
end;
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate(boolean)
  from public, anon, authenticated;

create or replace function public.draw_collectible_card_by_pull_rate()
returns uuid
language sql
security definer
set search_path = ''
as $function$
  select public.draw_collectible_card_by_pull_rate(true);
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate()
  from public, anon, authenticated;

-- Assignment is now official even while the 90 standard illustrations are
-- incomplete. The separate collectible_catalog_is_complete() gate remains
-- in place for features that still require the complete standard set.
create or replace function public.guard_collectible_assignment_until_full_set()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  return new;
end;
$function$;

revoke all on function public.guard_collectible_assignment_until_full_set()
  from public, anon, authenticated;

-- Mary Holmes' introductory scene is the first official opening for every user,
-- regardless of how many standard card images have been uploaded.
create or replace function public.claim_collectible_first_opening_intro()
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_claimed_user_id uuid;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per visualizzare il messaggio iniziale.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  insert into public.collectible_first_opening_intros (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing
  returning user_id into v_claimed_user_id;

  return v_claimed_user_id is not null;
end;
$function$;

revoke all on function public.claim_collectible_first_opening_intro()
  from public, anon;
grant execute on function public.claim_collectible_first_opening_intro()
  to authenticated;

create or replace function public.get_collectible_pack_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_free_used integer := 0;
  v_paid_packs_sold bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_current_price integer := 10;
  v_wallet_balance integer := 0;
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

  select
    e.paid_packs_sold,
    e.base_price,
    e.inflation_step_packs,
    e.inflation_rate
  into
    v_paid_packs_sold,
    v_base_price,
    v_inflation_step_packs,
    v_inflation_rate
  from private.collectible_pack_economy e
  where e.id = 1;

  if not found then
    raise exception 'Configurazione economica delle bustine non disponibile.';
  end if;

  v_inflation_steps := pg_catalog.floor(
    v_paid_packs_sold::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
  v_current_price := least(
    2147483647::numeric,
    pg_catalog.ceil(v_base_price::numeric * v_multiplier)
  )::integer;

  select coalesce(w.balance, 0)
    into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'is_admin', v_is_admin,
    'free_pack_limit', 5,
    'free_packs_used', v_free_used,
    'free_packs_remaining', greatest(0, 5 - v_free_used),
    'base_price', v_base_price,
    'current_price', v_current_price,
    'wallet_balance', v_wallet_balance,
    'paid_packs_sold', v_paid_packs_sold,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_paid_packs_sold % v_inflation_step_packs))
  );
end;
$function$;

revoke all on function public.get_collectible_pack_status()
  from public, anon;
grant execute on function public.get_collectible_pack_status()
  to authenticated;

-- One RPC handles the free quota, the Aura debit, card assignment and Bingo
-- contribution atomically. A pack always contains five cards.
create or replace function public.open_collectible_pack()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_usage_date date := (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_free_used integer := 0;
  v_free_remaining integer := 0;
  v_is_free boolean := false;
  v_pack_price integer := 0;
  v_paid_packs_sold bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_next_pack_price integer := 10;
  v_wallet_balance integer := 0;
  v_bingo_round_id uuid;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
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

  -- The upsert is atomic: concurrent requests cannot exceed five free packs
  -- for the same player and Rome-local calendar day.
  insert into private.collectible_pack_daily_usage (
    user_id, usage_date, free_packs_used, updated_at
  )
  values (v_user_id, v_usage_date, 1, pg_catalog.now())
  on conflict (user_id, usage_date) do update
    set free_packs_used = private.collectible_pack_daily_usage.free_packs_used + 1,
        updated_at = pg_catalog.now()
    where private.collectible_pack_daily_usage.free_packs_used < 5
  returning free_packs_used into v_free_used;

  if found then
    v_is_free := true;
  else
    select coalesce(u.free_packs_used, 0)
      into v_free_used
    from private.collectible_pack_daily_usage u
    where u.user_id = v_user_id
      and u.usage_date = v_usage_date;
    v_free_used := coalesce(v_free_used, 0);
  end if;

  if not v_is_free then
    -- Keep the lock order compatible with Bingo entry/cancellation: active
    -- round first, then the player's wallet. The admin round creator shares
    -- this advisory lock so a purchase cannot land between carryover reads.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('nostratopus:bingo:active-round', 0)
    );

    select r.id
      into v_bingo_round_id
    from public.bingo_rounds r
    where r.status = 'open'
    order by r.created_at desc
    limit 1
    for update;

    select
      e.paid_packs_sold,
      e.base_price,
      e.inflation_step_packs,
      e.inflation_rate
    into
      v_paid_packs_sold,
      v_base_price,
      v_inflation_step_packs,
      v_inflation_rate
    from private.collectible_pack_economy e
    where e.id = 1
    for update;

    if not found then
      raise exception 'Configurazione economica delle bustine non disponibile.';
    end if;

    v_inflation_steps := pg_catalog.floor(
      v_paid_packs_sold::numeric / v_inflation_step_packs
    )::bigint;
    v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
    v_pack_price := least(
      2147483647::numeric,
      pg_catalog.ceil(v_base_price::numeric * v_multiplier)
    )::integer;

    select w.balance
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio Aura non trovato.';
    end if;

    if v_wallet_balance < v_pack_price then
      raise exception 'Aura insufficiente: la bustina costa % Aura e il tuo saldo è %.',
        v_pack_price, v_wallet_balance;
    end if;

    update public.bet_wallets
    set balance = balance - v_pack_price,
        updated_at = pg_catalog.now()
    where user_id = v_user_id
    returning balance into v_wallet_balance;

    insert into public.bet_transactions(
      user_id, amount, transaction_type, note
    )
    values (
      v_user_id,
      -v_pack_price,
      'collectible_pack_purchase',
      'Acquisto bustina Before The K.O. · ' || v_pack_price || ' Aura'
    );

    update private.collectible_pack_economy
    set paid_packs_sold = paid_packs_sold + 1,
        updated_at = pg_catalog.now()
    where id = 1
    returning paid_packs_sold into v_paid_packs_sold;

    -- All paid Aura go to Bingo. If a round is open, its pool grows now;
    -- the carryover mirror keeps the same funds safe if the round is cancelled.
    if v_bingo_round_id is not null then
      update public.bingo_rounds
      set carryover_in = carryover_in + v_pack_price
      where id = v_bingo_round_id;
    end if;

    update public.bingo_settings
    set carryover_balance = carryover_balance + v_pack_price,
        updated_at = pg_catalog.now()
    where singleton = true;

    if not found then
      raise exception 'Il montepremi del Bingo non è configurato.';
    end if;

    v_free_used := greatest(v_free_used, 5);
  else
    select
      e.paid_packs_sold,
      e.base_price,
      e.inflation_step_packs,
      e.inflation_rate
    into
      v_paid_packs_sold,
      v_base_price,
      v_inflation_step_packs,
      v_inflation_rate
    from private.collectible_pack_economy e
    where e.id = 1;

    if not found then
      raise exception 'Configurazione economica delle bustine non disponibile.';
    end if;
  end if;

  -- The five-card draw is part of the same transaction. If a draw fails,
  -- the free counter, Aura debit, sales counter and Bingo credit all roll back.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(true);
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  insert into public.user_collectible_cards (
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  select
    v_user_id,
    d.card_id,
    count(*)::integer,
    pg_catalog.now(),
    pg_catalog.now()
  from unnest(v_drawn_ids) as d(card_id)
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
  from unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
  join public.collectible_cards c on c.id = d.card_id;

  if v_is_free then
    v_pack_price := 0;
  end if;
  v_free_remaining := greatest(0, 5 - v_free_used);

  v_inflation_steps := pg_catalog.floor(
    v_paid_packs_sold::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
  v_next_pack_price := least(
    2147483647::numeric,
    pg_catalog.ceil(v_base_price::numeric * v_multiplier)
  )::integer;

  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;

  return pg_catalog.jsonb_build_object(
    'cards', v_pack,
    'is_admin', v_is_admin,
    'is_free', v_is_free,
    'pack_cost', v_pack_price,
    'bingo_contribution', v_pack_price,
    'free_pack_limit', 5,
    'free_packs_used', v_free_used,
    'free_packs_remaining', v_free_remaining,
    'wallet_balance', v_wallet_balance,
    'paid_packs_sold', v_paid_packs_sold,
    'base_price', v_base_price,
    'current_price', v_next_pack_price,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_paid_packs_sold % v_inflation_step_packs))
  );
end;
$function$;

revoke all on function public.open_collectible_pack()
  from public, anon;
grant execute on function public.open_collectible_pack()
  to authenticated;

-- With an open round, its updated carryover_in is already included in the
-- projected pool. Hide the same amount from the separate rollover indicator.
create or replace function public.get_bingo_state()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_wallet_balance integer := 0;
  v_carryover integer := 0;
  v_current_round jsonb := null;
  v_history jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per visualizzare il Bingo.'
      using errcode = '42501';
  end if;

  select coalesce(p.role = 'admin', false)
    into v_is_admin
  from public.profiles p
  where p.id = v_user_id;

  select coalesce(w.balance, 0)
    into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;

  select coalesce(s.carryover_balance, 0)
    into v_carryover
  from public.bingo_settings s
  where s.singleton = true;

  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'title', r.title,
    'status', r.status,
    'draw_at', r.draw_at,
    'ticket_cost', r.ticket_cost,
    'number_pool', r.number_pool,
    'prize_distribution', r.prize_distribution,
    'carryover_in', r.carryover_in,
    'pool_total_estimate',
      r.carryover_in + coalesce((select sum(e.ticket_cost) from public.bingo_entries e where e.round_id = r.id), 0),
    'entry_count',
      (select count(*) from public.bingo_entries e where e.round_id = r.id),
    'my_entry',
      (select pg_catalog.jsonb_build_object(
        'id', e.id,
        'selected_numbers', e.selected_numbers,
        'ticket_cost', e.ticket_cost,
        'created_at', e.created_at,
        'updated_at', e.updated_at
      ) from public.bingo_entries e where e.round_id = r.id and e.user_id = v_user_id),
    'admin_entries',
      case when v_is_admin then (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'user_id', e.user_id,
          'username', coalesce(nullif(p.username, ''), p.display_name, 'Topolone'),
          'selected_numbers', e.selected_numbers,
          'ticket_cost', e.ticket_cost,
          'created_at', e.created_at
        ) order by e.created_at), '[]'::jsonb)
        from public.bingo_entries e
        join public.profiles p on p.id = e.user_id
        where e.round_id = r.id
      ) else null end
  )
  into v_current_round
  from public.bingo_rounds r
  where r.status = 'open'
  order by r.created_at desc
  limit 1;

  if v_current_round is not null then
    v_carryover := 0;
  end if;

  select coalesce(pg_catalog.jsonb_agg(round_json order by drawn_at desc), '[]'::jsonb)
    into v_history
  from (
    select
      r.drawn_at,
      pg_catalog.jsonb_build_object(
        'id', r.id,
        'title', r.title,
        'status', r.status,
        'draw_at', r.draw_at,
        'drawn_at', r.drawn_at,
        'drawn_numbers', r.drawn_numbers,
        'pool_total', r.pool_total,
        'distributed_points', r.distributed_points,
        'rollover_out', r.rollover_out,
        'awards', (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'username', coalesce(nullif(p.username, ''), p.display_name, 'Topolone'),
            'match_count', a.match_count,
            'prize_tier', a.prize_tier,
            'prize_points', a.prize_points
          ) order by a.match_count desc, a.prize_points desc), '[]'::jsonb)
          from public.bingo_awards a
          join public.profiles p on p.id = a.user_id
          where a.round_id = r.id
        )
      ) as round_json
    from public.bingo_rounds r
    where r.status in ('drawn','cancelled')
    order by r.drawn_at desc nulls last, r.created_at desc
    limit 10
  ) as history_rows;

  return pg_catalog.jsonb_build_object(
    'is_admin', v_is_admin,
    'wallet_balance', v_wallet_balance,
    'carryover_balance', v_carryover,
    'current_round', v_current_round,
    'history', v_history
  );
end;
$function$;

revoke all on function public.get_bingo_state()
  from public, anon;
grant execute on function public.get_bingo_state()
  to authenticated;
