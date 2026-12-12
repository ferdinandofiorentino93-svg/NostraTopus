-- NostraTopus Bingo / tombola: scheduled weighted draw with pooled entry points.
-- One ticket per account, six distinct numbers, one-time entry fee.
-- Eligible rarity weights (category mass): Omega 50, Profetica 25, CMP 15, Dignitosa 10.
-- Non Dignitosa, Indegna and Forbidden are never included in the number pool.

create table if not exists public.bingo_settings (
  singleton boolean primary key default true check (singleton),
  carryover_balance integer not null default 0 check (carryover_balance >= 0),
  updated_at timestamptz not null default now()
);

insert into public.bingo_settings(singleton, carryover_balance)
values (true, 0)
on conflict (singleton) do nothing;

create table if not exists public.bingo_rounds (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  status text not null default 'open' check (status in ('open','drawn','cancelled')),
  draw_at timestamptz not null,
  ticket_cost integer not null check (ticket_cost > 0),
  number_pool jsonb not null check (jsonb_typeof(number_pool) = 'array'),
  prize_distribution jsonb not null default '{"2":5,"3":10,"4":15,"5":20,"6":50}'::jsonb,
  carryover_in integer not null default 0 check (carryover_in >= 0),
  pool_total integer not null default 0 check (pool_total >= 0),
  distributed_points integer not null default 0 check (distributed_points >= 0),
  rollover_out integer not null default 0 check (rollover_out >= 0),
  drawn_numbers smallint[],
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  drawn_at timestamptz,
  cancelled_at timestamptz
);

create unique index if not exists bingo_one_open_round_idx
  on public.bingo_rounds(status)
  where status = 'open';

create index if not exists bingo_rounds_history_idx
  on public.bingo_rounds(status, drawn_at desc);

create table if not exists public.bingo_entries (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.bingo_rounds(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  selected_numbers smallint[] not null,
  ticket_cost integer not null check (ticket_cost > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (round_id, user_id),
  check (cardinality(selected_numbers) = 6)
);

create index if not exists bingo_entries_round_idx
  on public.bingo_entries(round_id, created_at);

create table if not exists public.bingo_awards (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null references public.bingo_rounds(id) on delete cascade,
  entry_id uuid not null references public.bingo_entries(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  match_count smallint not null check (match_count between 2 and 6),
  prize_tier text not null check (prize_tier in ('ambo','terna','quaterna','cinquina','tombola')),
  prize_points integer not null default 0 check (prize_points >= 0),
  created_at timestamptz not null default now(),
  unique (round_id, entry_id)
);

create index if not exists bingo_awards_round_idx
  on public.bingo_awards(round_id, match_count desc);

alter table public.bingo_settings enable row level security;
alter table public.bingo_rounds enable row level security;
alter table public.bingo_entries enable row level security;
alter table public.bingo_awards enable row level security;

drop policy if exists "Signed-in players can view bingo rounds" on public.bingo_rounds;
create policy "Signed-in players can view bingo rounds"
  on public.bingo_rounds for select to authenticated using (true);

drop policy if exists "Players can view own bingo entries and admins all" on public.bingo_entries;
create policy "Players can view own bingo entries and admins all"
  on public.bingo_entries for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

drop policy if exists "Signed-in players can view bingo awards" on public.bingo_awards;
create policy "Signed-in players can view bingo awards"
  on public.bingo_awards for select to authenticated using (true);

revoke all on table public.bingo_settings from public, anon, authenticated;
revoke all on table public.bingo_rounds from public, anon, authenticated;
revoke all on table public.bingo_entries from public, anon, authenticated;
revoke all on table public.bingo_awards from public, anon, authenticated;
grant select on table public.bingo_rounds, public.bingo_entries, public.bingo_awards to authenticated;

-- Add explicit ledger categories for Bingo entry fees, prizes and refunds.
alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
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
    'bingo_refund'::text
  ]));

create or replace function private.build_bingo_number_pool()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with rarity_weights(rarity_key, category_weight) as (
    values
      ('omega'::text, 50.0::numeric),
      ('profetica'::text, 25.0::numeric),
      ('cmp'::text, 15.0::numeric),
      ('dignitosa'::text, 10.0::numeric)
  ),
  eligible as (
    select
      c.public_number,
      c.rarity_key,
      w.category_weight,
      count(*) over (partition by c.rarity_key) as rarity_count
    from public.collectible_cards c
    join rarity_weights w on w.rarity_key = c.rarity_key
    where c.public_number between 1 and 90
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'number', public_number,
        'rarity_key', rarity_key,
        'weight', category_weight / rarity_count
      )
      order by public_number
    ),
    '[]'::jsonb
  )
  from eligible;
$function$;

create or replace function private.draw_bingo_numbers(p_number_pool jsonb)
returns smallint[]
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_remaining jsonb := p_number_pool;
  v_drawn smallint[] := array[]::smallint[];
  v_total_weight numeric;
  v_roll numeric;
  v_running numeric;
  v_selected jsonb;
  v_item record;
  v_number smallint;
  v_index integer;
begin
  if jsonb_typeof(v_remaining) <> 'array' or jsonb_array_length(v_remaining) < 6 then
    raise exception 'Il catalogo non contiene almeno sei numeri validi per il Bingo.';
  end if;

  for v_index in 1..6 loop
    select coalesce(sum((value->>'weight')::numeric), 0)
      into v_total_weight
    from jsonb_array_elements(v_remaining) as pool(value);

    if v_total_weight <= 0 then
      raise exception 'I pesi di estrazione del Bingo non sono validi.';
    end if;

    v_roll := pg_catalog.random() * v_total_weight;
    v_running := 0;
    v_selected := null;

    for v_item in
      select value
      from jsonb_array_elements(v_remaining) as pool(value)
      order by (value->>'number')::integer
    loop
      v_running := v_running + (v_item.value->>'weight')::numeric;
      if v_roll < v_running then
        v_selected := v_item.value;
        exit;
      end if;
    end loop;

    if v_selected is null then
      raise exception 'Il sistema non è riuscito a completare l’estrazione del Bingo.';
    end if;

    v_number := (v_selected->>'number')::smallint;
    v_drawn := array_append(v_drawn, v_number);

    select coalesce(jsonb_agg(value), '[]'::jsonb)
      into v_remaining
    from jsonb_array_elements(v_remaining) as pool(value)
    where (value->>'number')::integer <> v_number;
  end loop;

  return v_drawn;
end;
$function$;

revoke all on function private.build_bingo_number_pool() from public, anon, authenticated;
revoke all on function private.draw_bingo_numbers(jsonb) from public, anon, authenticated;

create or replace function public.admin_create_bingo_round(
  p_title text,
  p_draw_at timestamptz,
  p_ticket_cost integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_user_id uuid := auth.uid();
  v_number_pool jsonb;
  v_carryover integer;
  v_round public.bingo_rounds%rowtype;
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles p where p.id = v_user_id and p.role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può programmare un Bingo.'
      using errcode = '42501';
  end if;

  if p_draw_at is null or p_draw_at < now() + interval '2 minutes' then
    raise exception 'Imposta una data e un orario almeno due minuti nel futuro.';
  end if;

  if p_ticket_cost is null or p_ticket_cost < 1 or p_ticket_cost > 10000 then
    raise exception 'La quota di partecipazione deve essere compresa tra 1 e 10.000 punti.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('nostratopus:bingo:active-round', 0));

  if exists (select 1 from public.bingo_rounds r where r.status = 'open') then
    raise exception 'Esiste già un Bingo con iscrizioni aperte. Chiudilo o annullalo prima di crearne un altro.';
  end if;

  v_number_pool := private.build_bingo_number_pool();
  if jsonb_array_length(v_number_pool) < 6 then
    raise exception 'Servono almeno sei carte numerate tra Omega, Profetica, CMP e Dignitosa.';
  end if;

  select s.carryover_balance into v_carryover
  from public.bingo_settings s
  where s.singleton = true
  for update;

  insert into public.bingo_rounds(
    title, status, draw_at, ticket_cost, number_pool,
    prize_distribution, carryover_in, created_by
  )
  values (
    coalesce(nullif(pg_catalog.btrim(p_title), ''), 'Bingo NostraTopus'),
    'open',
    p_draw_at,
    p_ticket_cost,
    v_number_pool,
    '{"2":5,"3":10,"4":15,"5":20,"6":50}'::jsonb,
    coalesce(v_carryover, 0),
    v_user_id
  )
  returning * into v_round;

  return jsonb_build_object(
    'id', v_round.id,
    'title', v_round.title,
    'status', v_round.status,
    'draw_at', v_round.draw_at,
    'ticket_cost', v_round.ticket_cost,
    'carryover_in', v_round.carryover_in,
    'number_pool', v_round.number_pool,
    'prize_distribution', v_round.prize_distribution
  );
end;
$function$;

create or replace function public.join_bingo_round(
  p_round_id uuid,
  p_numbers smallint[]
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_round public.bingo_rounds%rowtype;
  v_existing public.bingo_entries%rowtype;
  v_valid_count integer;
  v_balance integer;
  v_entry public.bingo_entries%rowtype;
  v_is_update boolean := false;
  v_pool_total integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per partecipare al Bingo.'
      using errcode = '42501';
  end if;

  if p_numbers is null or cardinality(p_numbers) <> 6
     or (select count(distinct n) from unnest(p_numbers) as selected(n)) <> 6 then
    raise exception 'Scegli esattamente sei numeri diversi.';
  end if;

  if exists (select 1 from unnest(p_numbers) as selected(n) where n < 1 or n > 90) then
    raise exception 'Il Bingo usa soltanto numeri da 1 a 90.';
  end if;

  select * into v_round
  from public.bingo_rounds r
  where r.id = p_round_id
  for update;

  if not found or v_round.status <> 'open' then
    raise exception 'Questo Bingo non accetta più partecipazioni.';
  end if;

  if now() >= v_round.draw_at then
    raise exception 'Il tempo per scegliere i numeri è terminato.';
  end if;

  select count(*) into v_valid_count
  from jsonb_array_elements(v_round.number_pool) as pool(value)
  where (pool.value->>'number')::smallint = any(p_numbers);

  if v_valid_count <> 6 then
    raise exception 'Uno o più numeri scelti non appartengono al catalogo ammesso per questa estrazione.';
  end if;

  select * into v_existing
  from public.bingo_entries e
  where e.round_id = p_round_id and e.user_id = v_user_id
  for update;

  if found then
    update public.bingo_entries
    set selected_numbers = p_numbers,
        updated_at = now()
    where id = v_existing.id
    returning * into v_entry;
    v_is_update := true;
  else
    select w.balance into v_balance
    from public.bet_wallets w
    where w.user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio punti non trovato.';
    end if;
    if v_balance < v_round.ticket_cost then
      raise exception 'Non hai punti sufficienti per partecipare al Bingo.';
    end if;

    update public.bet_wallets
    set balance = balance - v_round.ticket_cost,
        updated_at = now()
    where user_id = v_user_id;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (
      v_user_id,
      -v_round.ticket_cost,
      'bingo_entry',
      'Quota di partecipazione: ' || v_round.title
    );

    insert into public.bingo_entries(round_id, user_id, selected_numbers, ticket_cost)
    values (p_round_id, v_user_id, p_numbers, v_round.ticket_cost)
    returning * into v_entry;
  end if;

  select coalesce(sum(e.ticket_cost), 0) + v_round.carryover_in
    into v_pool_total
  from public.bingo_entries e
  where e.round_id = p_round_id;

  select balance into v_balance from public.bet_wallets where user_id = v_user_id;

  return jsonb_build_object(
    'entry_id', v_entry.id,
    'selected_numbers', v_entry.selected_numbers,
    'ticket_cost', v_entry.ticket_cost,
    'updated_selection', v_is_update,
    'wallet_balance', v_balance,
    'pool_total', v_pool_total
  );
end;
$function$;

create or replace function public.admin_cancel_bingo_round(p_round_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_round public.bingo_rounds%rowtype;
  v_entry record;
  v_refunded integer := 0;
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles p where p.id = v_user_id and p.role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può annullare il Bingo.'
      using errcode = '42501';
  end if;

  select * into v_round
  from public.bingo_rounds r
  where r.id = p_round_id
  for update;

  if not found or v_round.status <> 'open' then
    raise exception 'Questo Bingo non è più aperto.';
  end if;

  for v_entry in
    select e.user_id, e.ticket_cost
    from public.bingo_entries e
    where e.round_id = p_round_id
    order by e.created_at
    for update
  loop
    update public.bet_wallets
    set balance = balance + v_entry.ticket_cost,
        updated_at = now()
    where user_id = v_entry.user_id;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (
      v_entry.user_id,
      v_entry.ticket_cost,
      'bingo_refund',
      'Rimborso quota Bingo annullato: ' || v_round.title
    );

    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    )
    values (
      v_entry.user_id,
      'bingo_result',
      'BINGO ANNULLATO · QUOTA RIMBORSATA',
      'Il Bingo "' || v_round.title || '" è stato annullato. Ti sono stati restituiti ' || v_entry.ticket_cost || ' punti.',
      'bingo',
      p_round_id
    );

    v_refunded := v_refunded + v_entry.ticket_cost;
  end loop;

  update public.bingo_rounds
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_round_id;

  return jsonb_build_object('round_id', p_round_id, 'refunded_points', v_refunded);
end;
$function$;

create or replace function private.finalize_bingo_round(p_round_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_round public.bingo_rounds%rowtype;
  v_drawn_numbers smallint[];
  v_ticket_pool integer;
  v_pool_total integer;
  v_highest_tier integer;
  v_distributed integer;
  v_entry record;
  v_award record;
  v_message text;
begin
  select * into v_round
  from public.bingo_rounds r
  where r.id = p_round_id
    and r.status = 'open'
    and r.draw_at <= pg_catalog.now()
  for update;

  if not found then
    return false;
  end if;

  v_drawn_numbers := private.draw_bingo_numbers(v_round.number_pool);

  select coalesce(sum(e.ticket_cost), 0)::integer
    into v_ticket_pool
  from public.bingo_entries e
  where e.round_id = p_round_id;

  v_pool_total := v_ticket_pool + v_round.carryover_in;

  select max(h.match_count)::integer into v_highest_tier
  from (
    select
      e.id,
      (
        select count(*)::integer
        from pg_catalog.unnest(e.selected_numbers) as selected(number)
        where selected.number = any(v_drawn_numbers)
      ) as match_count
    from public.bingo_entries e
    where e.round_id = p_round_id
  ) as h
  where h.match_count >= 2;

  if v_highest_tier is null then
    update public.bingo_settings
    set carryover_balance = v_pool_total,
        updated_at = pg_catalog.now()
    where singleton = true;
  else
    update public.bingo_settings
    set carryover_balance = 0,
        updated_at = pg_catalog.now()
    where singleton = true;

    with hits as (
      select
        e.id,
        e.user_id,
        e.created_at,
        (
          select count(*)::integer
          from pg_catalog.unnest(e.selected_numbers) as selected(number)
          where selected.number = any(v_drawn_numbers)
        ) as match_count
      from public.bingo_entries e
      where e.round_id = p_round_id
    ),
    tier_stats as (
      select
        tiers.tier,
        count(h.id)::integer as winner_count,
        pg_catalog.floor(
          v_pool_total * case tiers.tier
            when 2 then 5
            when 3 then 10
            when 4 then 15
            when 5 then 20
            when 6 then 50
          end / 100.0
        )::integer as base_amount
      from unnest(array[2,3,4,5,6]) as tiers(tier)
      left join hits h on h.match_count = tiers.tier
      group by tiers.tier
    ),
    paid_base as (
      select
        tier,
        case when winner_count > 0 then base_amount else 0 end as allocated
      from tier_stats
    ),
    leftover as (
      select (v_pool_total - coalesce(sum(allocated), 0))::integer as amount
      from paid_base
    ),
    tier_pools as (
      select
        p.tier,
        p.allocated
          + case when p.tier = v_highest_tier then l.amount else 0 end as tier_amount
      from paid_base p
      cross join leftover l
    ),
    ranked_winners as (
      select
        h.id,
        h.user_id,
        h.match_count,
        tp.tier_amount,
        count(*) over (partition by h.match_count)::integer as winner_count,
        row_number() over (
          partition by h.match_count
          order by h.created_at, h.id
        )::integer as winner_order
      from hits h
      join tier_pools tp on tp.tier = h.match_count
      where h.match_count between 2 and 6
    ),
    final_awards as (
      select
        id as entry_id,
        user_id,
        match_count,
        case match_count
          when 2 then 'ambo'
          when 3 then 'terna'
          when 4 then 'quaterna'
          when 5 then 'cinquina'
          when 6 then 'tombola'
        end as prize_tier,
        (
          tier_amount / winner_count
          + case
              when winner_order <= pg_catalog.mod(tier_amount, winner_count) then 1
              else 0
            end
        )::integer as prize_points
      from ranked_winners
    )
    insert into public.bingo_awards(
      round_id, entry_id, user_id, match_count, prize_tier, prize_points
    )
    select
      p_round_id, entry_id, user_id, match_count, prize_tier, prize_points
    from final_awards;

    for v_award in
      select a.user_id, a.match_count, a.prize_tier, a.prize_points, r.title
      from public.bingo_awards a
      join public.bingo_rounds r on r.id = a.round_id
      where a.round_id = p_round_id
    loop
      if v_award.prize_points > 0 then
        insert into public.bet_wallets(user_id, balance)
        values (v_award.user_id, 0)
        on conflict (user_id) do nothing;

        update public.bet_wallets
        set balance = balance + v_award.prize_points,
            updated_at = pg_catalog.now()
        where user_id = v_award.user_id;

        insert into public.bet_transactions(user_id, amount, transaction_type, note)
        values (
          v_award.user_id,
          v_award.prize_points,
          'bingo_prize',
          'Premio ' || v_award.prize_tier || ' · ' || v_award.title
        );
      end if;
    end loop;
  end if;

  select coalesce(sum(a.prize_points), 0)::integer
    into v_distributed
  from public.bingo_awards a
  where a.round_id = p_round_id;

  update public.bingo_rounds
  set status = 'drawn',
      drawn_numbers = v_drawn_numbers,
      drawn_at = pg_catalog.now(),
      pool_total = v_pool_total,
      distributed_points = v_distributed,
      rollover_out = case when v_highest_tier is null then v_pool_total else 0 end
  where id = p_round_id;

  for v_entry in
    select e.user_id, a.match_count, a.prize_tier, a.prize_points
    from public.bingo_entries e
    left join public.bingo_awards a
      on a.round_id = e.round_id and a.entry_id = e.id
    where e.round_id = p_round_id
  loop
    if v_entry.match_count is null then
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Questa volta non hai centrato l’ambo. Il montepremi senza vincitori viene riportato al prossimo Bingo.';
    else
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto ' || v_entry.prize_tier || ' (' || v_entry.match_count ||
        ' numeri) e hai ricevuto ' || v_entry.prize_points || ' punti.';
    end if;

    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    )
    values (
      v_entry.user_id,
      'bingo_result',
      'BINGO · ESTRAZIONE COMPLETATA',
      v_message,
      'bingo',
      p_round_id
    );
  end loop;

  return true;
end;
$function$;

create or replace function private.process_due_bingo_rounds()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_round_id uuid;
  v_processed integer := 0;
begin
  for v_round_id in
    select r.id
    from public.bingo_rounds r
    where r.status = 'open'
      and r.draw_at <= pg_catalog.now()
    order by r.draw_at, r.created_at
    for update skip locked
  loop
    if private.finalize_bingo_round(v_round_id) then
      v_processed := v_processed + 1;
    end if;
  end loop;

  return v_processed;
end;
$function$;

revoke all on function private.finalize_bingo_round(uuid) from public, anon, authenticated;
revoke all on function private.process_due_bingo_rounds() from public, anon, authenticated;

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

  select jsonb_build_object(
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
      (select jsonb_build_object(
        'id', e.id,
        'selected_numbers', e.selected_numbers,
        'ticket_cost', e.ticket_cost,
        'created_at', e.created_at,
        'updated_at', e.updated_at
      ) from public.bingo_entries e where e.round_id = r.id and e.user_id = v_user_id),
    'admin_entries',
      case when v_is_admin then (
        select coalesce(jsonb_agg(jsonb_build_object(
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

  select coalesce(jsonb_agg(round_json order by drawn_at desc), '[]'::jsonb)
    into v_history
  from (
    select
      r.drawn_at,
      jsonb_build_object(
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
          select coalesce(jsonb_agg(jsonb_build_object(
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

  return jsonb_build_object(
    'is_admin', v_is_admin,
    'wallet_balance', v_wallet_balance,
    'carryover_balance', v_carryover,
    'current_round', v_current_round,
    'history', v_history
  );
end;
$function$;

revoke all on function public.get_bingo_state() from public, anon;
grant execute on function public.get_bingo_state() to authenticated;

revoke all on function public.admin_create_bingo_round(text,timestamptz,integer) from public, anon;
grant execute on function public.admin_create_bingo_round(text,timestamptz,integer) to authenticated;

revoke all on function public.join_bingo_round(uuid,smallint[]) from public, anon;
grant execute on function public.join_bingo_round(uuid,smallint[]) to authenticated;

revoke all on function public.admin_cancel_bingo_round(uuid) from public, anon;
grant execute on function public.admin_cancel_bingo_round(uuid) to authenticated;

-- One minute scheduler. Use pg_cron APIs (not direct writes to cron.job).
do $bingo_cron$
declare
  v_job_id bigint;
begin
  select j.jobid into v_job_id
  from cron.job j
  where j.jobname = 'nostratopus-bingo-auto-draw'
  limit 1;

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'nostratopus-bingo-auto-draw',
    '* * * * *',
    'select private.process_due_bingo_rounds();'
  );
end;
$bingo_cron$;
