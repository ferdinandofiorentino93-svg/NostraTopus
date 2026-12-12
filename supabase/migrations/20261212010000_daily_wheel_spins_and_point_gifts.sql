-- Daily wheel spins and point-gifted extra turns.
-- All limits and balance movements are enforced in SECURITY DEFINER RPCs.

create table if not exists public.wheel_daily_usage (
  user_id uuid not null references public.profiles(id) on delete cascade,
  usage_date date not null default (now() at time zone 'Europe/Rome')::date,
  free_spins_used integer not null default 0 check (free_spins_used between 0 and 5),
  extra_spins_available integer not null default 0 check (extra_spins_available >= 0),
  extra_spins_used integer not null default 0 check (extra_spins_used >= 0),
  updated_at timestamptz not null default now(),
  primary key(user_id, usage_date)
);

create table if not exists public.wheel_point_gifts (
  id uuid primary key default gen_random_uuid(),
  sender_user_id uuid not null references public.profiles(id) on delete cascade,
  recipient_user_id uuid not null references public.profiles(id) on delete cascade,
  points integer not null default 1 check (points = 1),
  created_at timestamptz not null default now(),
  constraint wheel_point_gift_not_self check (sender_user_id <> recipient_user_id)
);

create index if not exists wheel_point_gifts_sender_day_idx
  on public.wheel_point_gifts(sender_user_id, created_at);
create index if not exists wheel_point_gifts_recipient_day_idx
  on public.wheel_point_gifts(recipient_user_id, created_at);

alter table public.wheel_daily_usage enable row level security;
alter table public.wheel_point_gifts enable row level security;
revoke all on table public.wheel_daily_usage from public, anon, authenticated;
revoke all on table public.wheel_point_gifts from public, anon, authenticated;

-- One point equals one extra spin. One giver can give the same recipient
-- at most 10 points/day; a recipient can receive at most 20 points/day.
create or replace function public.gift_wheel_point(p_recipient_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_sender uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Rome')::date;
  v_sender_balance integer;
  v_recipient_balance integer;
  v_given integer;
  v_received integer;
  v_pair_given integer;
begin
  if v_sender is null then raise exception 'Devi accedere per donare un giro.'; end if;
  if p_recipient_user_id is null or p_recipient_user_id = v_sender then
    raise exception 'Scegli un altro Topolone.';
  end if;
  if not exists (select 1 from public.profiles where id = p_recipient_user_id) then
    raise exception 'Il destinatario non esiste.';
  end if;

  -- Serialize transfers involving this wallet; prevents concurrent over-spending.
  select balance into v_sender_balance
  from public.bet_wallets where user_id = v_sender for update;
  if not found then raise exception 'Il tuo portafoglio non è disponibile.'; end if;
  select balance into v_recipient_balance
  from public.bet_wallets where user_id = p_recipient_user_id for update;
  if not found then raise exception 'Il portafoglio del destinatario non è disponibile.'; end if;

  if v_sender_balance < 1 then raise exception 'Non hai punti sufficienti: serve 1 punto per donare un giro.'; end if;

  select count(*) into v_pair_given from public.wheel_point_gifts
  where sender_user_id = v_sender and recipient_user_id = p_recipient_user_id
    and (created_at at time zone 'Europe/Rome')::date = v_today;
  if v_pair_given >= 10 then
    raise exception 'Hai già donato 10 punti a questo Topolone oggi.';
  end if;

  select count(*) into v_received from public.wheel_point_gifts
  where recipient_user_id = p_recipient_user_id
    and (created_at at time zone 'Europe/Rome')::date = v_today;
  if v_received >= 20 then
    raise exception 'Questo Topolone ha già ricevuto 20 punti in dono oggi.';
  end if;

  update public.bet_wallets set balance = balance - 1, updated_at = now()
  where user_id = v_sender;
  update public.bet_wallets set balance = balance + 1, updated_at = now()
  where user_id = p_recipient_user_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (v_sender,-1,'wheel_gift','Donazione di 1 punto per un giro extra della Ruota');
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (p_recipient_user_id,1,'wheel_gift','Hai ricevuto 1 punto in dono per un giro extra della Ruota');

  insert into public.wheel_point_gifts(sender_user_id,recipient_user_id,points)
  values (v_sender,p_recipient_user_id,1);

  insert into public.wheel_daily_usage(user_id,usage_date)
  values (p_recipient_user_id,v_today)
  on conflict (user_id,usage_date) do update
    set extra_spins_available = public.wheel_daily_usage.extra_spins_available + 1,
        updated_at = now();

  select count(*) into v_given from public.wheel_point_gifts
  where sender_user_id = v_sender
    and (created_at at time zone 'Europe/Rome')::date = v_today;

  return jsonb_build_object(
    'recipient_user_id',p_recipient_user_id,
    'sender_balance',v_sender_balance - 1,
    'recipient_balance',v_recipient_balance + 1,
    'given_today',v_given,
    'received_today',v_received + 1,
    'message','Hai donato 1 punto: il destinatario ha ricevuto un giro extra.'
  );
end;
$function$;

create or replace function public.get_wheel_daily_status()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Rome')::date;
  v_usage public.wheel_daily_usage%rowtype;
  v_balance integer := 0;
  v_given integer := 0;
  v_received integer := 0;
begin
  if v_user_id is null then raise exception 'Devi accedere per consultare i giri.'; end if;

  insert into public.wheel_daily_usage(user_id,usage_date)
  values (v_user_id,v_today) on conflict do nothing;
  select * into v_usage from public.wheel_daily_usage
  where user_id = v_user_id and usage_date = v_today;

  select coalesce(balance,0) into v_balance
  from public.bet_wallets where user_id = v_user_id;
  select count(*) into v_given from public.wheel_point_gifts
  where sender_user_id = v_user_id
    and (created_at at time zone 'Europe/Rome')::date = v_today;
  select count(*) into v_received from public.wheel_point_gifts
  where recipient_user_id = v_user_id
    and (created_at at time zone 'Europe/Rome')::date = v_today;

  return jsonb_build_object(
    'date',v_today,
    'free_spins_used',v_usage.free_spins_used,
    'free_spins_remaining',5-v_usage.free_spins_used,
    'extra_spins_available',v_usage.extra_spins_available,
    'extra_spins_used',v_usage.extra_spins_used,
    'total_spins_remaining',(5-v_usage.free_spins_used)+v_usage.extra_spins_available,
    'points_balance',v_balance,
    'points_given_today',v_given,
    'points_received_today',v_received,
    'can_gift_more',v_given < 10
  );
end;
$function$;

-- Replace the seasonal cap with five free spins/day plus received gift spins.
create or replace function public.spin_wheel(p_event_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_today date := (now() at time zone 'Europe/Rome')::date;
  v_event public.wheel_events%rowtype;
  v_usage public.wheel_daily_usage%rowtype;
  v_spin_number integer;
  v_spin_id uuid;
  v_total_weight numeric;
  v_roll numeric;
  v_running numeric := 0;
  v_item record;
  v_prize jsonb;
  v_wallet_balance integer;
  v_points_delta integer := 0;
  v_ability_code text;
  v_ability_name text;
  v_is_free boolean;
begin
  if v_user_id is null then raise exception 'Devi accedere per girare la ruota.'; end if;
  select * into v_event from public.wheel_events
  where id = p_event_id and status = 'active' for update;
  if not found then raise exception 'Questa ruota non è più attiva.'; end if;

  if exists (
    select 1 from public.wheel_spins
    where event_id = p_event_id and user_id = v_user_id
      and prize_key = 'gift_tool_to_player' and gift_completed_at is null
  ) then
    raise exception 'Prima di girare ancora devi consegnare lo strumentopolo al Topolone che hai scelto.';
  end if;

  insert into public.wheel_daily_usage(user_id,usage_date)
  values (v_user_id,v_today) on conflict do nothing;
  select * into v_usage from public.wheel_daily_usage
  where user_id = v_user_id and usage_date = v_today for update;

  if v_usage.free_spins_used < 5 then
    v_is_free := true;
    update public.wheel_daily_usage
      set free_spins_used = free_spins_used + 1, updated_at = now()
    where user_id = v_user_id and usage_date = v_today;
  elsif v_usage.extra_spins_available > 0 then
    v_is_free := false;
    update public.wheel_daily_usage
      set extra_spins_available = extra_spins_available - 1,
          extra_spins_used = extra_spins_used + 1, updated_at = now()
    where user_id = v_user_id and usage_date = v_today;
  else
    raise exception 'Hai esaurito i 5 giri gratuiti di oggi e non hai giri extra. Puoi riceverne altri in dono.';
  end if;

  select count(*) + 1 into v_spin_number from public.wheel_spins
  where event_id = p_event_id and user_id = v_user_id;

  select sum((value->>'weight')::numeric) into v_total_weight
  from jsonb_array_elements(v_event.prize_slices) as value;
  if coalesce(v_total_weight,0) <= 0 then raise exception 'La ruota non ha spicchi validi.'; end if;

  v_roll := random() * v_total_weight;
  for v_item in select value,ordinality
    from jsonb_array_elements(v_event.prize_slices) with ordinality
  loop
    v_running := v_running + (v_item.value->>'weight')::numeric;
    if v_roll < v_running then v_prize := v_item.value; exit; end if;
  end loop;
  if v_prize is null then raise exception 'Non è stato possibile determinare lo spicchio.'; end if;

  insert into public.wheel_spins(
    event_id,user_id,spin_number,slice_index,prize_key,prize_label,prize_type,prize_value
  ) values (
    p_event_id,v_user_id,v_spin_number,(v_item.ordinality - 1)::integer,
    v_prize->>'key',v_prize->>'label',v_prize->>'type',coalesce((v_prize->>'value')::integer,0)
  ) returning id into v_spin_id;

  if v_prize->>'type' = 'points' then
    select balance into v_wallet_balance from public.bet_wallets where user_id = v_user_id for update;
    if not found then raise exception 'Portafoglio non trovato.'; end if;
    if (v_prize->>'value')::integer >= 0 then
      v_points_delta := (v_prize->>'value')::integer;
    else
      v_points_delta := -least(v_wallet_balance,abs((v_prize->>'value')::integer));
    end if;
    if v_points_delta <> 0 then
      update public.bet_wallets set balance = balance + v_points_delta,updated_at = now()
      where user_id = v_user_id;
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_user_id,v_points_delta,'wheel_reward',
        case when v_points_delta > 0
          then 'Ruota della Fortuna: premio ' || (v_prize->>'label')
          else 'Ruota della Fortuna: penalità ' || abs(v_points_delta) || ' punti'
        end
      );
    end if;
    update public.wheel_spins set points_delta = v_points_delta where id = v_spin_id;
  elsif v_prize->>'type' = 'tool' then
    select code,name into v_ability_code,v_ability_name
    from public.ability_catalog order by random() limit 1;
    if v_ability_code is null then raise exception 'Il catalogo degli strumentopoli è vuoto.'; end if;
    insert into public.user_abilities(user_id,ability_code,status,remaining_uses)
    values (v_user_id,v_ability_code,'purchased',1);
    update public.wheel_spins set gifted_to = v_user_id,gifted_ability_code = v_ability_code,
      gift_completed_at = now() where id = v_spin_id;
    insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
    values (v_user_id,'wheel_reward','UN REGALO RARO SOTTO L’ALBERO',
      'La Ruota della Fortuna ti ha assegnato uno strumentopolo: ' || v_ability_name || '. È già nel tuo Laboratorio.',
      'wheel',p_event_id);
  end if;

  return jsonb_build_object(
    'spin_id',v_spin_id,'event_id',p_event_id,'spin_number',v_spin_number,
    'slice_index',(v_item.ordinality - 1)::integer,'prize_key',v_prize->>'key',
    'prize_label',v_prize->>'label','prize_type',v_prize->>'type',
    'prize_value',coalesce((v_prize->>'value')::integer,0),'points_delta',v_points_delta,
    'is_free_spin',v_is_free,
    'gift_pending',(v_prize->>'type' = 'gift_tool_to_player'),
    'gifted_ability_name',v_ability_name,'gifted_ability_code',v_ability_code
  );
end;
$function$;

-- Extend the supported transaction kinds for point gifts.
alter table public.bet_transactions drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund','wheel_reward','wheel_gift'
  ]::text[]));

grant execute on function public.gift_wheel_point(uuid) to authenticated;
grant execute on function public.get_wheel_daily_status() to authenticated;
grant execute on function public.spin_wheel(uuid) to authenticated;
