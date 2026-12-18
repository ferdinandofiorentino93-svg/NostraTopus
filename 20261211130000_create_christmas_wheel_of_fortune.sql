-- Seasonal Topoloni wheel: server-side weighted draws, player caps and prizes.
create table if not exists public.wheel_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  theme text not null default 'Christmas',
  prize_slices jsonb not null,
  spins_per_user integer not null default 3 check (spins_per_user between 1 and 10),
  status text not null default 'active' check (status in ('active','closed')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  activated_at timestamptz not null default now(),
  closed_at timestamptz
);
create unique index if not exists wheel_events_one_active
  on public.wheel_events ((status)) where status = 'active';

create table if not exists public.wheel_spins (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.wheel_events(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  spin_number integer not null check (spin_number between 1 and 10),
  slice_index integer not null check (slice_index >= 0),
  prize_key text not null,
  prize_label text not null,
  prize_type text not null check (prize_type in ('points','gift_tool_to_player','tool')),
  prize_value integer not null default 0,
  points_delta integer not null default 0,
  gifted_to uuid references auth.users(id) on delete set null,
  gifted_ability_code text references public.ability_catalog(code) on delete set null,
  gift_completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique(event_id,user_id,spin_number)
);
alter table public.wheel_events enable row level security;
alter table public.wheel_spins enable row level security;
drop policy if exists "Signed-in users can view wheel events" on public.wheel_events;
create policy "Signed-in users can view wheel events"
  on public.wheel_events for select to authenticated using (true);
drop policy if exists "Players see their own wheel spins and admins see all" on public.wheel_spins;
create policy "Players see their own wheel spins and admins see all"
  on public.wheel_spins for select to authenticated
  using (user_id = auth.uid() or (select public.is_admin()));

alter table public.bet_transactions drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund','wheel_reward'
  ]::text[]));
alter table public.user_notifications drop constraint if exists user_notifications_notification_type_check;
alter table public.user_notifications add constraint user_notifications_notification_type_check
  check (notification_type = any (array[
    'new_bet','new_prediction','ability_attack','wheel_reward'
  ]::text[]));
alter table public.user_notifications drop constraint if exists user_notifications_reference_type_check;
alter table public.user_notifications add constraint user_notifications_reference_type_check
  check (reference_type = any (array['bet','prediction','ability_attack','wheel']::text[]));

create or replace function public.start_wheel_event(p_title text default 'La Ruota dei Topoloni - Natale 2026', p_theme text default 'Natale')
returns uuid language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_slices jsonb;
  v_event_id uuid;
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles where id = v_user_id and role = 'admin'
  ) then raise exception 'Solo l’amministratore può attivare la ruota.'; end if;
  if exists (select 1 from public.wheel_events where status = 'active') then
    raise exception 'C’è già una ruota attiva. Chiudi prima l’edizione in corso.';
  end if;
  if nullif(trim(coalesce(p_title,'')), '') is null then raise exception 'Inserisci il nome dell’edizione.'; end if;
  v_slices := jsonb_build_array(
    jsonb_build_object('key','plus_5','label','+5 PUNTI','type','points','value',5,'weight',18,'tone','positive','emoji','🎁'),
    jsonb_build_object('key','minus_3','label','-3 PUNTI','type','points','value',-3,'weight',14,'tone','negative','emoji','🧊'),
    jsonb_build_object('key','plus_2','label','+2 PUNTI','type','points','value',2,'weight',18,'tone','positive','emoji','⭐'),
    jsonb_build_object('key','gift_tool_to_player','label','REGALA UNO STRUMENTO','type','gift_tool_to_player','value',0,'weight',8,'tone','negative','emoji','🎅'),
    jsonb_build_object('key','plus_10','label','+10 PUNTI','type','points','value',10,'weight',6,'tone','positive','emoji','🛷'),
    jsonb_build_object('key','minus_5','label','-5 PUNTI','type','points','value',-5,'weight',10,'tone','negative','emoji','❄️'),
    jsonb_build_object('key','plus_3','label','+3 PUNTI','type','points','value',3,'weight',14,'tone','positive','emoji','🕯️'),
    jsonb_build_object('key','minus_2','label','-2 PUNTI','type','points','value',-2,'weight',10,'tone','negative','emoji','🌨️'),
    jsonb_build_object('key','rare_tool','label','VINCI UNO STRUMENTO!','type','tool','value',0,'weight',1,'tone','rare','emoji','🔔'),
    jsonb_build_object('key','minus_1','label','-1 PUNTO','type','points','value',-1,'weight',1,'tone','negative','emoji','🪨')
  );
  insert into public.wheel_events(title,theme,prize_slices,spins_per_user,status,created_by)
  values (trim(p_title),trim(coalesce(p_theme,'Natale')),v_slices,3,'active',v_user_id)
  returning id into v_event_id;
  return v_event_id;
end;
$function$;

create or replace function public.close_wheel_event(p_event_id uuid)
returns void language plpgsql security definer set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then raise exception 'Solo l’amministratore può fermare la ruota.'; end if;
  if exists (
    select 1 from public.wheel_spins
    where event_id = p_event_id
      and prize_key = 'gift_tool_to_player'
      and gift_completed_at is null
  ) then
    raise exception 'Non puoi chiudere la ruota: ci sono ancora regali da consegnare.';
  end if;
  update public.wheel_events set status = 'closed', closed_at = now()
  where id = p_event_id and status = 'active';
  if not found then raise exception 'La ruota non è attiva o non esiste.'; end if;
end;
$function$;

create or replace function public.spin_wheel(p_event_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_event public.wheel_events%rowtype;
  v_count integer;
  v_spin_number integer;
  v_total_weight numeric;
  v_roll numeric;
  v_running numeric := 0;
  v_item record;
  v_prize jsonb;
  v_spin_id uuid;
  v_wallet_balance integer;
  v_points_delta integer := 0;
  v_ability_code text;
  v_ability_name text;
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

  select count(*) into v_count from public.wheel_spins
  where event_id = p_event_id and user_id = v_user_id;
  if v_count >= v_event.spins_per_user then raise exception 'Hai già utilizzato tutti e tre i giri disponibili.'; end if;
  v_spin_number := v_count + 1;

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
          then 'Ruota di Natale: premio ' || (v_prize->>'label')
          else 'Ruota di Natale: penalità ' || abs(v_points_delta) || ' punti'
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
      'La Ruota di Natale ti ha assegnato uno strumentopolo: ' || v_ability_name || '. È già nel tuo Laboratorio.',
      'wheel',p_event_id);
  end if;

  return jsonb_build_object(
    'spin_id',v_spin_id,'event_id',p_event_id,'spin_number',v_spin_number,
    'slice_index',(v_item.ordinality - 1)::integer,'prize_key',v_prize->>'key',
    'prize_label',v_prize->>'label','prize_type',v_prize->>'type',
    'prize_value',coalesce((v_prize->>'value')::integer,0),'points_delta',v_points_delta,
    'gift_pending',(v_prize->>'type' = 'gift_tool_to_player'),
    'gifted_ability_name',v_ability_name,'gifted_ability_code',v_ability_code
  );
end;
$function$;

create or replace function public.complete_wheel_tool_gift(p_spin_id uuid,p_recipient_user_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_spin public.wheel_spins%rowtype;
  v_ability_code text;
  v_ability_name text;
begin
  if v_user_id is null then raise exception 'Devi accedere per consegnare il regalo.'; end if;
  select * into v_spin from public.wheel_spins
  where id = p_spin_id and user_id = v_user_id for update;
  if not found then raise exception 'Giro della ruota non trovato.'; end if;
  if v_spin.prize_key <> 'gift_tool_to_player' then raise exception 'Questo giro non prevede un regalo.'; end if;
  if v_spin.gift_completed_at is not null then raise exception 'Il regalo è già stato consegnato.'; end if;
  if p_recipient_user_id is null or p_recipient_user_id = v_user_id then raise exception 'Scegli un altro Topolone.'; end if;
  if not exists (select 1 from public.profiles where id = p_recipient_user_id) then raise exception 'Il destinatario non esiste.'; end if;

  select code,name into v_ability_code,v_ability_name from public.ability_catalog order by random() limit 1;
  if v_ability_code is null then raise exception 'Il catalogo degli strumentopoli è vuoto.'; end if;
  insert into public.user_abilities(user_id,ability_code,status,remaining_uses)
  values (p_recipient_user_id,v_ability_code,'purchased',1);
  update public.wheel_spins set gifted_to = p_recipient_user_id,
    gifted_ability_code = v_ability_code,gift_completed_at = now() where id = p_spin_id;
  insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
  values (p_recipient_user_id,'wheel_reward','UN PACCO MISTERIOSO È ARRIVATO',
    'La Ruota di Natale ti ha assegnato uno strumentopolo: ' || v_ability_name ||
    '. Un regalo arrivato dal Circolo dei Topoloni.','wheel',v_spin.event_id);
  return jsonb_build_object('spin_id',p_spin_id,'recipient_user_id',p_recipient_user_id,
    'ability_code',v_ability_code,'ability_name',v_ability_name,
    'message','Hai regalato ' || v_ability_name || ' a un altro Topolone.');
end;
$function$;

grant execute on function public.start_wheel_event(text,text) to authenticated;
grant execute on function public.close_wheel_event(uuid) to authenticated;
grant execute on function public.spin_wheel(uuid) to authenticated;
grant execute on function public.complete_wheel_tool_gift(uuid,uuid) to authenticated;

-- Attiva subito la La Ruota dei Topoloni - Natale 2026 in un progetto già popolato.
insert into public.wheel_events(title,theme,prize_slices,spins_per_user,status,created_by)
select 'La Ruota dei Topoloni - Natale 2026','Natale',
  jsonb_build_array(
    jsonb_build_object('key','plus_5','label','+5 PUNTI','type','points','value',5,'weight',18,'tone','positive','emoji','🎁'),
    jsonb_build_object('key','minus_3','label','-3 PUNTI','type','points','value',-3,'weight',14,'tone','negative','emoji','🧊'),
    jsonb_build_object('key','plus_2','label','+2 PUNTI','type','points','value',2,'weight',18,'tone','positive','emoji','⭐'),
    jsonb_build_object('key','gift_tool_to_player','label','REGALA UNO STRUMENTO','type','gift_tool_to_player','value',0,'weight',8,'tone','negative','emoji','🎅'),
    jsonb_build_object('key','plus_10','label','+10 PUNTI','type','points','value',10,'weight',6,'tone','positive','emoji','🛷'),
    jsonb_build_object('key','minus_5','label','-5 PUNTI','type','points','value',-5,'weight',10,'tone','negative','emoji','❄️'),
    jsonb_build_object('key','plus_3','label','+3 PUNTI','type','points','value',3,'weight',14,'tone','positive','emoji','🕯️'),
    jsonb_build_object('key','minus_2','label','-2 PUNTI','type','points','value',-2,'weight',10,'tone','negative','emoji','🌨️'),
    jsonb_build_object('key','rare_tool','label','VINCI UNO STRUMENTO!','type','tool','value',0,'weight',1,'tone','rare','emoji','🔔'),
    jsonb_build_object('key','minus_1','label','-1 PUNTO','type','points','value',-1,'weight',1,'tone','negative','emoji','🪨')
  ),
  3,'active',(select id from public.profiles where role='admin' order by created_at limit 1)
where not exists (select 1 from public.wheel_events where status='active');
