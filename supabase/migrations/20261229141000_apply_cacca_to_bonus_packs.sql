CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_21008()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_show_intro boolean;
  v_owned_card_ids uuid[] := array[]::uuid[];
  v_new_card_ids uuid[] := array[]::uuid[];
  v_pack_result jsonb;
  v_pack_open_id uuid;
  v_pack jsonb;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_card_rarity text;
  v_rarity_roll numeric;
  v_bonus_credit_id uuid;
  v_bonus_pack_type text;
  v_bonus_pack_sender text;
  v_allowed_rarities text[];
  v_iteration integer;
  v_cacca_effect_id uuid;
  v_cacca_source_bot_id uuid;
  v_cacca_effect_expires_at timestamptz;
  v_cacca_effect_started_at timestamptz;
  v_cacca_indegna_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  v_show_intro := public.claim_collectible_first_opening_intro();
  if v_show_intro then
    return jsonb_build_object('show_intro', true);
  end if;

  if exists (
    select 1 from private.collectible_pack_action_blocks b
    where b.user_id = v_user_id
      and b.action_key = 'collectible_pack_open'
      and b.blocked_until > pg_catalog.now()
  ) then
    raise exception 'Hai superato 70 bustine in 1 ora: apertura bustine bloccata per 24 ore.'
      using errcode = 'P0001';
  end if;

  select coalesce(array_agg(owned.card_id), array[]::uuid[])
    into v_owned_card_ids
  from public.user_collectible_cards as owned
  where owned.user_id = v_user_id;

  -- Soffocotto credits are consumed before other bonus packs so their
  -- restricted CMP/Profetica pool is honored when the player opens a gift.
  select b.id, b.pack_type, b.sender_label
    into v_bonus_credit_id, v_bonus_pack_type, v_bonus_pack_sender
  from private.collectible_bonus_pack_credits b
  where b.user_id = v_user_id
    and b.pack_type in ('soffocotto', 'cmp_plus')
    and b.opened_at is null
  order by case when b.pack_type = 'soffocotto' then 0 else 1 end,
           b.created_at, b.id
  limit 1
  for update skip locked;

  if v_bonus_credit_id is not null then
    update private.collectible_bonus_pack_credits
    set opened_at = pg_catalog.now()
    where id = v_bonus_credit_id;

    if v_bonus_pack_type = 'soffocotto' then
      v_allowed_rarities := array['cmp', 'profetica'];
    else
      v_allowed_rarities := array['cmp', 'profetica', 'omega'];
    end if;

    -- Use the same per-user lock as standard packs so only the first actual
    -- pack can initialize a pending Cacca timer.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('nostratopus:cacca-pack:' || v_user_id::text, 0)
    );

    select effect.id,effect.source_bot_id,effect.effect_expires_at
      into v_cacca_effect_id,v_cacca_source_bot_id,v_cacca_effect_expires_at
    from private.strumentopoli_target_effects effect
    where effect.target_user_id = v_user_id
      and effect.ability_code = 'cacca_ad_orologia'
      and effect.effect_expires_at > pg_catalog.now()
      and effect.effect_consumed_at is null
      and effect.shield_invalidated_at is null
    order by effect.started_at desc,effect.id desc
    limit 1
    for update;

    if v_cacca_effect_id is not null
       and v_cacca_effect_expires_at = 'infinity'::timestamptz then
      v_cacca_effect_started_at := pg_catalog.clock_timestamp();
      update private.strumentopoli_target_effects
      set started_at = v_cacca_effect_started_at,
          effect_expires_at = v_cacca_effect_started_at + interval '1 hour'
      where id = v_cacca_effect_id
        and effect_expires_at = 'infinity'::timestamptz
        and effect_consumed_at is null
        and shield_invalidated_at is null
      returning effect_expires_at into v_cacca_effect_expires_at;

      if not found then
        v_cacca_effect_id := null;
        v_cacca_source_bot_id := null;
      end if;
    end if;

    -- The per-card conditional UPSERT enforces the seven-copy cap atomically.

    for v_iteration in 1..5 loop
      if v_cacca_effect_id is not null and pg_catalog.random() < 0.80 then
        select c.id
          into v_card_id
        from public.collectible_cards c
        where c.rarity_key = 'indegna'
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;

        if v_card_id is null then
          raise exception 'La carta Indegna non è disponibile con immagine caricata. Nessuna bustina è stata consumata.'
            using errcode = 'P0001';
        end if;
        v_card_rarity := 'indegna';
        if v_cacca_source_bot_id is not null then
          v_cacca_indegna_count := v_cacca_indegna_count + 1;
        end if;
      elsif v_bonus_pack_type = 'soffocotto' then
        -- Soffocotto is normalized only across CMP and Profetica:
        -- 4.375 / 5.875 CMP and 1.5 / 5.875 Profetica.
        v_rarity_roll := pg_catalog.random() * 5.875;
        if v_rarity_roll < 4.375 then
          v_card_rarity := 'cmp';
        else
          v_card_rarity := 'profetica';
        end if;
      else
        -- Preserve the existing CMP+ bonus-pack behavior, including Omega.
        v_rarity_roll := pg_catalog.random() * 5.925;
        if v_rarity_roll < 4.375 then
          v_card_rarity := 'cmp';
        elsif v_rarity_roll < 5.875 then
          v_card_rarity := 'profetica';
        else
          v_card_rarity := 'omega';
        end if;
      end if;

      select c.id
        into v_card_id
      from public.collectible_cards c
      left join private.collectible_profetica_outnumbered_pull_counters profetica_counter
        on profetica_counter.card_id = c.id
      where c.rarity_key = v_card_rarity
        and c.storage_path is not null
        and pg_catalog.btrim(c.storage_path) <> ''
        and (
          v_card_rarity <> 'profetica'
          or c.public_number is not null
          or coalesce(profetica_counter.pull_count, 0) < 7
        )
      order by pg_catalog.random()
      limit 1;

      -- If the selected rarity has no usable image, fall back only to a
      -- rarity allowed by this exact bonus-pack type.
      if v_card_id is null then
        select c.id, c.rarity_key
          into v_card_id, v_card_rarity
        from public.collectible_cards c
        left join private.collectible_profetica_outnumbered_pull_counters profetica_counter
          on profetica_counter.card_id = c.id
        where c.rarity_key = any(v_allowed_rarities)
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
          and (
            c.rarity_key <> 'profetica'
            or c.public_number is not null
            or coalesce(profetica_counter.pull_count, 0) < 7
          )
        order by pg_catalog.random()
        limit 1;
      end if;

      if v_card_id is null then
        raise exception 'Pool di carte disponibili per questa bustina non disponibile.'
          using errcode = 'P0001';
      end if;

      if v_card_rarity = 'profetica'
         and exists (
           select 1
           from public.collectible_cards c
           where c.id = v_card_id
             and c.public_number is null
         )
      then
        insert into private.collectible_profetica_outnumbered_pull_counters (
          card_id, pull_count, updated_at
        )
        values (v_card_id, 1, pg_catalog.now())
        on conflict (card_id) do update
        set pull_count = private.collectible_profetica_outnumbered_pull_counters.pull_count + 1,
            updated_at = pg_catalog.now()
        where private.collectible_profetica_outnumbered_pull_counters.pull_count < 7;

        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;

        perform private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
    end loop;

    if v_cacca_source_bot_id is not null and v_cacca_indegna_count > 0 then
      perform private.reward_enemy_bot_for_cacca_indegna(v_cacca_effect_id, v_cacca_indegna_count);
    end if;

    insert into public.user_collectible_cards (
      user_id, card_id, quantity, first_obtained_at, last_obtained_at
    )
    select
      v_user_id, d.card_id, pg_catalog.count(*)::integer,
      pg_catalog.now(), pg_catalog.now()
    from pg_catalog.unnest(v_drawn_ids) as d(card_id)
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
    from pg_catalog.unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
    join public.collectible_cards c on c.id = d.card_id;

    v_pack_result := public.get_collectible_pack_status()
      || pg_catalog.jsonb_build_object(
        'cards', v_pack,
        'is_free', false,
        'is_bonus_pack', true,
        'bonus_pack_type', v_bonus_pack_type,
        'bonus_pack_sender', v_bonus_pack_sender,
        'pack_cost', 0,
        'bingo_contribution', 0
      );
  else
    v_pack_result := public.open_collectible_pack();
  end if;

  if nullif(v_pack_result ->> 'pack_open_id', '') is null then
    v_pack_open_id := private.create_collectible_pack_unlock_receipt(v_user_id, coalesce(v_pack_result -> 'cards', '[]'::jsonb));
    v_pack_result := v_pack_result || pg_catalog.jsonb_build_object('pack_open_id', v_pack_open_id);
  end if;

  select coalesce(array_agg(distinct drawn.id), array[]::uuid[])
    into v_new_card_ids
  from pg_catalog.jsonb_to_recordset(
    coalesce(v_pack_result -> 'cards', '[]'::jsonb)
  ) as drawn(id uuid)
  where not (drawn.id = any(v_owned_card_ids));

  if v_bonus_credit_id is not null then
    perform private.record_collectible_pack_open(v_user_id);
  end if;

  return v_pack_result || pg_catalog.jsonb_build_object(
    'show_intro', false,
    'new_card_ids', pg_catalog.to_jsonb(v_new_card_ids)
  );
end;
$function$
;