-- Update the Topoloni wheel rewards and assign rare collectible prizes atomically.
alter table public.wheel_spins
  drop constraint if exists wheel_spins_prize_type_check;
alter table public.wheel_spins
  add constraint wheel_spins_prize_type_check
  check (prize_type = any (array[
    'points'::text,
    'gift_tool_to_player'::text,
    'tool'::text,
    'free_pack'::text,
    'omega_card'::text
  ]));

alter table public.wheel_spins
  add column if not exists awarded_card_id uuid
  references public.collectible_cards(id) on delete set null;

CREATE OR REPLACE FUNCTION public.start_wheel_event(p_title text DEFAULT 'La Ruota dei Topoloni - Natale 2026'::text, p_theme text DEFAULT 'Natale'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_slices jsonb;
  v_event_id uuid;
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles where id = v_user_id and role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può attivare la ruota.';
  end if;

  if exists (select 1 from public.wheel_events where status = 'active') then
    raise exception 'C’è già una ruota attiva. Chiudi prima l’edizione in corso.';
  end if;

  if nullif(trim(coalesce(p_title,'')), '') is null then
    raise exception 'Inserisci il nome dell’edizione.';
  end if;

  v_slices := jsonb_build_array(
    jsonb_build_object('key','plus_10','label','+10 PUNTI','type','points','value',10,'weight',17.9901,'tone','positive','emoji','🎁'),
    jsonb_build_object('key','plus_20','label','+20 PUNTI','type','points','value',20,'weight',17.9901,'tone','positive','emoji','⭐'),
    jsonb_build_object('key','plus_30','label','+30 PUNTI','type','points','value',30,'weight',13.9923,'tone','positive','emoji','🕯️'),
    jsonb_build_object('key','plus_40','label','+40 PUNTI','type','points','value',40,'weight',5.9967,'tone','positive','emoji','🛷'),
    jsonb_build_object('key','plus_50','label','+50 PUNTI','type','points','value',50,'weight',0.99945,'tone','positive','emoji','🔥'),
    jsonb_build_object('key','minus_5','label','-5 PUNTI','type','points','value',-5,'weight',13.9923,'tone','negative','emoji','❄️'),
    jsonb_build_object('key','minus_10','label','-10 PUNTI','type','points','value',-10,'weight',9.9945,'tone','negative','emoji','🌨️'),
    jsonb_build_object('key','minus_15','label','-15 PUNTI','type','points','value',-15,'weight',9.9945,'tone','negative','emoji','🪨'),
    jsonb_build_object('key','gift_tool_to_player','label','REGALA UNO STRUMENTO','type','gift_tool_to_player','value',0,'weight',7.9956,'tone','negative','emoji','🎅'),
    jsonb_build_object('key','rare_tool','label','VINCI UNO STRUMENTO!','type','tool','value',0,'weight',0.99945,'tone','rare','emoji','🔔'),
    jsonb_build_object('key','free_pack','label','VINCI UNA BUSTINA GRATIS','type','free_pack','value',0,'weight',0.05,'tone','rare','emoji','🎴'),
    jsonb_build_object('key','omega_card','label','VINCI UNA CARTA OMEGA','type','omega_card','value',0,'weight',0.005,'tone','omega','emoji','💎')
  );

  insert into public.wheel_events(title,theme,prize_slices,spins_per_user,status,created_by)
  values (
    trim(p_title),
    trim(coalesce(p_theme,'Natale')),
    v_slices,
    5,
    'active',
    v_user_id
  )
  returning id into v_event_id;

  return v_event_id;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.spin_wheel(p_event_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_iteration integer;
  v_pack jsonb := '[]'::jsonb;
  v_awarded_card_id uuid;
  v_awarded_card_name text;
  v_awarded_card_number integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per girare la ruota.';
  end if;

  select * into v_event
  from public.wheel_events
  where id = p_event_id and status = 'active'
  for update;

  if not found then
    raise exception 'Questa ruota non è più attiva.';
  end if;

  if exists (
    select 1 from public.wheel_spins
    where event_id = p_event_id
      and user_id = v_user_id
      and prize_key = 'gift_tool_to_player'
      and gift_completed_at is null
  ) then
    raise exception 'Prima di girare ancora devi consegnare lo strumentopolo al Topolone che hai scelto.';
  end if;

  insert into public.wheel_daily_usage(user_id,usage_date)
  values (v_user_id,v_today)
  on conflict do nothing;

  select * into v_usage
  from public.wheel_daily_usage
  where user_id = v_user_id and usage_date = v_today
  for update;

  if v_usage.free_spins_used < 5 then
    v_is_free := true;
    update public.wheel_daily_usage
    set free_spins_used = free_spins_used + 1, updated_at = now()
    where user_id = v_user_id and usage_date = v_today;
  elsif v_usage.extra_spins_available > 0 then
    v_is_free := false;
    update public.wheel_daily_usage
    set extra_spins_available = extra_spins_available - 1,
        extra_spins_used = extra_spins_used + 1,
        updated_at = now()
    where user_id = v_user_id and usage_date = v_today;
  else
    raise exception 'Hai esaurito i 5 giri gratuiti di oggi e non hai giri extra. Puoi riceverne altri in dono.';
  end if;

  select count(*) + 1 into v_spin_number
  from public.wheel_spins
  where event_id = p_event_id and user_id = v_user_id;

  select sum((value->>'weight')::numeric) into v_total_weight
  from jsonb_array_elements(v_event.prize_slices) as value;

  if coalesce(v_total_weight,0) <= 0 then
    raise exception 'La ruota non ha spicchi validi.';
  end if;

  v_roll := random() * v_total_weight;
  for v_item in
    select value, ordinality
    from jsonb_array_elements(v_event.prize_slices) with ordinality
  loop
    v_running := v_running + (v_item.value->>'weight')::numeric;
    if v_roll < v_running then
      v_prize := v_item.value;
      exit;
    end if;
  end loop;

  if v_prize is null then
    raise exception 'Non è stato possibile determinare lo spicchio.';
  end if;

  insert into public.wheel_spins(
    event_id,user_id,spin_number,slice_index,prize_key,prize_label,prize_type,prize_value
  ) values (
    p_event_id,v_user_id,v_spin_number,(v_item.ordinality - 1)::integer,
    v_prize->>'key',v_prize->>'label',v_prize->>'type',
    coalesce((v_prize->>'value')::integer,0)
  )
  returning id into v_spin_id;

  if v_prize->>'type' = 'points' then
    select balance into v_wallet_balance
    from public.bet_wallets
    where user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio non trovato.';
    end if;

    if (v_prize->>'value')::integer >= 0 then
      v_points_delta := (v_prize->>'value')::integer;
    else
      v_points_delta := -least(v_wallet_balance,abs((v_prize->>'value')::integer));
    end if;

    if v_points_delta <> 0 then
      update public.bet_wallets
      set balance = balance + v_points_delta, updated_at = now()
      where user_id = v_user_id;

      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_user_id,v_points_delta,'wheel_reward',
        case when v_points_delta > 0
          then 'Ruota dei Topoloni: premio ' || (v_prize->>'label')
          else 'Ruota dei Topoloni: penalità ' || abs(v_points_delta) || ' punti'
        end
      );
    end if;

    update public.wheel_spins set points_delta = v_points_delta where id = v_spin_id;

  elsif v_prize->>'type' = 'tool' then
    select code,name into v_ability_code,v_ability_name
    from public.ability_catalog
    order by random()
    limit 1;

    if v_ability_code is null then
      raise exception 'Il catalogo degli strumentopoli è vuoto.';
    end if;

    insert into public.user_abilities(user_id,ability_code,status,remaining_uses)
    values (v_user_id,v_ability_code,'purchased',1);

    update public.wheel_spins
    set gifted_to = v_user_id,gifted_ability_code = v_ability_code,gift_completed_at = now()
    where id = v_spin_id;

    insert into public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    )
    values (
      v_user_id,'wheel_reward','UNO STRUMENTOPOLO RARO!',
      'La Ruota ti ha assegnato uno strumentopolo: ' || v_ability_name || '. È già nel tuo Laboratorio.',
      'wheel',p_event_id
    );

  elsif v_prize->>'type' = 'free_pack' then
    for v_iteration in 1..5 loop
      v_card_id := public.draw_collectible_card_by_pull_rate(true);
      v_drawn_ids := array_append(v_drawn_ids,v_card_id);
    end loop;

    insert into public.user_collectible_cards(
      user_id,card_id,quantity,first_obtained_at,last_obtained_at
    )
    select
      v_user_id,d.card_id,count(*)::integer,now(),now()
    from unnest(v_drawn_ids) as d(card_id)
    group by d.card_id
    on conflict (user_id,card_id)
    do update set
      quantity = public.user_collectible_cards.quantity + excluded.quantity,
      last_obtained_at = now();

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id',c.id,
          'name',c.name,
          'public_number',c.public_number,
          'rarity_key',c.rarity_key,
          'storage_path',c.storage_path
        )
        order by d.ordinality
      ),
      '[]'::jsonb
    )
    into v_pack
    from unnest(v_drawn_ids) with ordinality as d(card_id,ordinality)
    join public.collectible_cards c on c.id = d.card_id;

    update public.wheel_spins
    set prize_label = 'BUSTINA GRATIS · 5 CARTE AGGIUNTE'
    where id = v_spin_id;

    insert into public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    )
    values (
      v_user_id,'wheel_reward','HAI VINTO UNA BUSTINA GRATIS!',
      'La bustina è stata aperta: 5 carte sono state aggiunte alla tua collezione.',
      'wheel',p_event_id
    );

  elsif v_prize->>'type' = 'omega_card' then
    select c.id,c.name,c.public_number
    into v_awarded_card_id,v_awarded_card_name,v_awarded_card_number
    from public.collectible_cards c
    where c.rarity_key = 'omega'
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
    order by random()
    limit 1;

    if v_awarded_card_id is null then
      raise exception 'Non ci sono carte Omega illustrate disponibili da assegnare.';
    end if;

    insert into public.user_collectible_cards(
      user_id,card_id,quantity,first_obtained_at,last_obtained_at
    )
    values (v_user_id,v_awarded_card_id,1,now(),now())
    on conflict (user_id,card_id)
    do update set
      quantity = public.user_collectible_cards.quantity + 1,
      last_obtained_at = now();

    update public.wheel_spins
    set awarded_card_id = v_awarded_card_id,
        prize_label = 'CARTA OMEGA · ' || v_awarded_card_name
          || case when v_awarded_card_number is not null
            then ' (#' || v_awarded_card_number::text || ')' else '' end
    where id = v_spin_id;

    insert into public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    )
    values (
      v_user_id,'wheel_reward','UNA CARTA OMEGA TI ATTENDE!',
      'La Ruota ti ha assegnato casualmente la carta ' || v_awarded_card_name
        || case when v_awarded_card_number is not null
          then ' (#' || v_awarded_card_number::text || ')' else '' end
        || '. È già nella tua collezione.',
      'wheel',p_event_id
    );
  end if;

  return jsonb_build_object(
    'spin_id',v_spin_id,
    'event_id',p_event_id,
    'spin_number',v_spin_number,
    'slice_index',(v_item.ordinality - 1)::integer,
    'prize_key',v_prize->>'key',
    'prize_label',coalesce(
      (select s.prize_label from public.wheel_spins s where s.id = v_spin_id),
      v_prize->>'label'
    ),
    'prize_type',v_prize->>'type',
    'prize_value',coalesce((v_prize->>'value')::integer,0),
    'points_delta',v_points_delta,
    'is_free_spin',v_is_free,
    'gift_pending',(v_prize->>'type' = 'gift_tool_to_player'),
    'gifted_ability_name',v_ability_name,
    'gifted_ability_code',v_ability_code,
    'pack_cards',v_pack,
    'awarded_card_id',v_awarded_card_id,
    'awarded_card_name',v_awarded_card_name,
    'awarded_card_number',v_awarded_card_number
  );
end;
$function$
;

grant execute on function public.start_wheel_event(text,text) to authenticated;
grant execute on function public.spin_wheel(uuid) to authenticated;

update public.wheel_events
set prize_slices = $wheel$[{"key": "plus_10", "tone": "positive", "type": "points", "emoji": "🎁", "label": "+10 PUNTI", "value": 10, "weight": 17.9901}, {"key": "plus_20", "tone": "positive", "type": "points", "emoji": "⭐", "label": "+20 PUNTI", "value": 20, "weight": 17.9901}, {"key": "plus_30", "tone": "positive", "type": "points", "emoji": "🕯️", "label": "+30 PUNTI", "value": 30, "weight": 13.9923}, {"key": "plus_40", "tone": "positive", "type": "points", "emoji": "🛷", "label": "+40 PUNTI", "value": 40, "weight": 5.9967}, {"key": "plus_50", "tone": "positive", "type": "points", "emoji": "🔥", "label": "+50 PUNTI", "value": 50, "weight": 0.99945}, {"key": "minus_5", "tone": "negative", "type": "points", "emoji": "❄️", "label": "-5 PUNTI", "value": -5, "weight": 13.9923}, {"key": "minus_10", "tone": "negative", "type": "points", "emoji": "🌨️", "label": "-10 PUNTI", "value": -10, "weight": 9.9945}, {"key": "minus_15", "tone": "negative", "type": "points", "emoji": "🪨", "label": "-15 PUNTI", "value": -15, "weight": 9.9945}, {"key": "gift_tool_to_player", "tone": "negative", "type": "gift_tool_to_player", "emoji": "🎅", "label": "REGALA UNO STRUMENTO", "value": 0, "weight": 7.9956}, {"key": "rare_tool", "tone": "rare", "type": "tool", "emoji": "🔔", "label": "VINCI UNO STRUMENTO!", "value": 0, "weight": 0.99945}, {"key": "free_pack", "tone": "rare", "type": "free_pack", "emoji": "🎴", "label": "VINCI UNA BUSTINA GRATIS", "value": 0, "weight": 0.05}, {"key": "omega_card", "tone": "omega", "type": "omega_card", "emoji": "💎", "label": "VINCI UNA CARTA OMEGA", "value": 0, "weight": 0.005}]$wheel$::jsonb
where status = 'active';
