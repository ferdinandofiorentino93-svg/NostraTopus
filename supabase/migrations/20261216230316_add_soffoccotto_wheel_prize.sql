do $migration$
declare
  v_spin_function text;
  v_spin_start integer;
  v_spin_end integer;
  v_spin_replacement text;
  v_start_function text;
  v_updated integer := 0;
begin
  v_spin_function := pg_catalog.pg_get_functiondef('public.spin_wheel(uuid)'::regprocedure);
  v_spin_start := pg_catalog.strpos(v_spin_function, $needle$  elsif v_prize->>'type' = 'free_pack' then$needle$);
  v_spin_end := pg_catalog.strpos(v_spin_function, $needle$  elsif v_prize->>'type' = 'omega_card' then$needle$);

  if v_spin_start = 0 or v_spin_end = 0 or v_spin_end <= v_spin_start then
    raise exception 'Il ramo free_pack di spin_wheel non corrisponde alla versione attesa.';
  end if;

  v_spin_replacement := $branch$  elsif v_prize->>'type' = 'soffoccotto_pack' then
    -- Soffoccotto: five cards drawn only from CMP and Profetica.
    -- Keep their ordinary pull-rate ratio, normalized within this restricted pack.
    for v_iteration in 1..5 loop
      v_roll := random() * 5.875;
      if v_roll < 4.375 then
        v_card_rarity := 'cmp';
      else
        v_card_rarity := 'profetica';
      end if;

      select c.id into v_card_id
      from public.collectible_cards c
      where c.rarity_key = v_card_rarity
        and c.storage_path is not null
        and pg_catalog.btrim(c.storage_path) <> ''
      order by random()
      limit 1;

      if v_card_id is null then
        raise exception 'Non ci sono carte CMP/Profetiche illustrate disponibili per preparare il Soffoccotto.';
      end if;

      v_drawn_ids := array_append(v_drawn_ids, v_card_id);
    end loop;

    insert into public.user_collectible_cards(user_id,card_id,quantity,first_obtained_at,last_obtained_at)
    select v_user_id,d.card_id,count(*)::integer,now(),now()
    from unnest(v_drawn_ids) as d(card_id)
    group by d.card_id
    on conflict (user_id,card_id)
    do update set
      quantity = public.user_collectible_cards.quantity + excluded.quantity,
      last_obtained_at = now();

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id',c.id,'name',c.name,'public_number',c.public_number,
          'rarity_key',c.rarity_key,'storage_path',c.storage_path
        )
        order by d.ordinality
      ),
      '[]'::jsonb
    )
    into v_pack
    from unnest(v_drawn_ids) with ordinality as d(card_id,ordinality)
    join public.collectible_cards c on c.id = d.card_id;

    update public.wheel_spins
    set prize_label = 'SOFFOCCOTTO · 5 CARTE CMP/PROFETICHE AGGIUNTE'
    where id = v_spin_id;

    insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
    values (
      v_user_id,'wheel_reward','HAI VINTO UN SOFFOCCOTTO!',
      'Il Soffoccotto è stato aperto: 5 carte CMP o Profetiche sono state aggiunte alla tua collezione.',
      'wheel',p_event_id
    );

  $branch$;

  v_spin_function :=
    pg_catalog.left(v_spin_function, v_spin_start - 1)
    || v_spin_replacement
    || pg_catalog.substr(v_spin_function, v_spin_end);
  execute v_spin_function;

  v_start_function := pg_catalog.pg_get_functiondef('public.start_wheel_event(text,text)'::regprocedure);
  if pg_catalog.strpos(
    v_start_function,
    $old$jsonb_build_object('key','free_pack','label','VINCI UNA BUSTINA GRATIS','type','free_pack','value',0,'weight',0.05,'tone','rare','emoji','🎴')$old$
  ) = 0 then
    raise exception 'Lo spicchio free_pack di start_wheel_event non corrisponde alla versione attesa.';
  end if;

  v_start_function := pg_catalog.replace(
    v_start_function,
    $old$jsonb_build_object('key','free_pack','label','VINCI UNA BUSTINA GRATIS','type','free_pack','value',0,'weight',0.05,'tone','rare','emoji','🎴')$old$,
    $new$jsonb_build_object('key','soffoccotto','label','SOFFOCCOTTO','type','soffoccotto_pack','value',0,'weight',0.05,'tone','rare','emoji','🍑')$new$
  );
  execute v_start_function;

  update public.wheel_events e
  set prize_slices = (
    select jsonb_agg(
      case
        when s.value->>'key' = 'free_pack' then
          s.value || jsonb_build_object(
            'key','soffoccotto','label','SOFFOCCOTTO',
            'type','soffoccotto_pack','emoji','🍑'
          )
        else s.value
      end
      order by s.ordinality
    )
    from jsonb_array_elements(e.prize_slices) with ordinality as s(value,ordinality)
  )
  where e.status = 'active'
    and exists (
      select 1 from jsonb_array_elements(e.prize_slices) as s(value)
      where s.value->>'key' = 'free_pack'
    );

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    raise exception 'Attesa una sola ruota attiva da aggiornare, ruote aggiornate: %.', v_updated;
  end if;
end
$migration$;