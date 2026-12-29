-- Cacca ad orologeria: first pack starts a 60-minute, 80%-per-card window.

-- The effect continues across every standard pack opened before expiry.

CREATE OR REPLACE FUNCTION private.draw_collectible_card_with_cacca(p_allow_forbidden boolean, p_allow_indegna boolean, p_force_special boolean, p_force_indegna_70 boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_roll numeric := pg_catalog.random() * 98.5;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_cooldown_active boolean := false;
BEGIN
  IF p_force_special THEN
    v_selected_rarity := 'special';
  ELSIF p_force_indegna_70 AND pg_catalog.random() < 0.80 THEN
    v_selected_rarity := 'indegna';
  ELSE
    IF v_roll < 0.00000016061299426902318 THEN
      IF p_allow_forbidden AND v_user_id IS NOT NULL THEN
        PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 91);
        IF NOT EXISTS (SELECT 1 FROM public.collectible_forbidden_claim claim) THEN
          SELECT c.id INTO v_card_id
          FROM public.collectible_cards c
          WHERE c.public_number = 91
            AND c.rarity_key = 'forbidden'
            AND c.storage_path IS NOT NULL
            AND pg_catalog.btrim(c.storage_path) <> ''
          ORDER BY pg_catalog.random()
          LIMIT 1;
          IF v_card_id IS NOT NULL THEN
            INSERT INTO public.collectible_forbidden_claim(singleton,card_id,claimed_by,claimed_at)
            VALUES (true,v_card_id,v_user_id,pg_catalog.now())
            ON CONFLICT (singleton) DO NOTHING;
            IF FOUND THEN RETURN v_card_id; END IF;
          END IF;
        END IF;
      END IF;
      v_selected_rarity := 'non-dignitosa';
    ELSIF v_roll < 0.05000016061299426902318 THEN
      v_selected_rarity := 'omega';
    ELSIF v_roll < 1.55000016061299426902318 THEN
      v_selected_rarity := 'profetica';
    ELSIF v_roll < 5.92500016061299426902318 THEN
      v_selected_rarity := 'cmp';
    ELSIF v_roll < 22.55000016061299426902318 THEN
      v_selected_rarity := 'dignitosa';
    ELSIF v_roll < 52.49999516061299426902318 THEN
      v_selected_rarity := 'non-dignitosa';
    ELSIF p_force_indegna_70 THEN
      v_selected_rarity := 'non-dignitosa';
    ELSIF p_allow_indegna THEN
      v_selected_rarity := 'indegna';
    ELSE
      v_selected_rarity := 'non-dignitosa';
    END IF;
  END IF;

  -- Enforce one Special per rolling hour and exclude admins from Special packs.
  IF v_selected_rarity = 'special' AND p_allow_forbidden AND v_user_id IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'nostratopus:special-cooldown:' || v_user_id::text,
        0
      )
    );

    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = v_user_id AND p.role = 'admin'
    ) INTO v_is_admin;

    SELECT EXISTS (
      SELECT 1 FROM private.collectible_special_user_cooldowns cooldown
      WHERE cooldown.user_id = v_user_id
        AND cooldown.cooldown_until > pg_catalog.now()
    ) INTO v_cooldown_active;

    IF v_is_admin OR (v_cooldown_active AND v_user_id <> 'cb4e5b03-2b13-4d60-8812-ac6fb46e4f79'::uuid) THEN
      v_selected_rarity := CASE
        WHEN p_allow_indegna THEN 'indegna'
        ELSE 'non-dignitosa'
      END;
    ELSE
      PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 6);
    END IF;
  END IF;

  IF v_selected_rarity = 'profetica' THEN
    -- The per-card conditional UPSERT enforces the seven-copy cap atomically.
  END IF;

  SELECT c.id INTO v_card_id
  FROM public.collectible_cards c
  LEFT JOIN private.collectible_special_pull_counters counter
    ON counter.card_id = c.id
  LEFT JOIN private.collectible_profetica_outnumbered_pull_counters profetica_counter
    ON profetica_counter.card_id = c.id
  WHERE c.rarity_key = v_selected_rarity
    AND c.storage_path IS NOT NULL
    AND pg_catalog.btrim(c.storage_path) <> ''
    AND (
      v_selected_rarity <> 'special'
      OR COALESCE(counter.pull_count, 0) < CASE
        WHEN c.id = 'f453dd69-086a-498b-977e-2bc2ba598a2b'::uuid THEN 7
        ELSE 6
      END
    )
    AND (
      v_selected_rarity <> 'profetica'
      OR c.public_number IS NOT NULL
      OR COALESCE(profetica_counter.pull_count, 0) < 7
    )
  ORDER BY pg_catalog.random()
  LIMIT 1;

  IF v_card_id IS NOT NULL
     AND v_selected_rarity = 'profetica'
     AND p_allow_forbidden
     AND EXISTS (
       SELECT 1
       FROM public.collectible_cards c
       WHERE c.id = v_card_id
         AND c.public_number IS NULL
     )
  THEN
    INSERT INTO private.collectible_profetica_outnumbered_pull_counters (
      card_id, pull_count, updated_at
    )
    VALUES (v_card_id, 1, pg_catalog.now())
    ON CONFLICT (card_id) DO UPDATE
    SET pull_count = private.collectible_profetica_outnumbered_pull_counters.pull_count + 1,
        updated_at = pg_catalog.now()
    WHERE private.collectible_profetica_outnumbered_pull_counters.pull_count < 7;

    IF NOT FOUND THEN
      v_card_id := NULL;
    ELSE
      PERFORM private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
    END IF;
  END IF;

  IF v_card_id IS NOT NULL THEN
    IF v_selected_rarity = 'special' AND p_allow_forbidden THEN
      INSERT INTO private.collectible_special_pull_counters (
        card_id, pull_count, updated_at
      )
      VALUES (v_card_id, 1, pg_catalog.now())
      ON CONFLICT (card_id)
      DO UPDATE SET
        pull_count = private.collectible_special_pull_counters.pull_count + 1,
        updated_at = pg_catalog.now()
      WHERE private.collectible_special_pull_counters.pull_count < CASE
        WHEN private.collectible_special_pull_counters.card_id = 'f453dd69-086a-498b-977e-2bc2ba598a2b'::uuid THEN 7
        ELSE 6
      END;

      IF NOT FOUND THEN
        v_card_id := NULL;
      ELSE
        INSERT INTO private.collectible_special_user_cooldowns (
          user_id, last_special_at, cooldown_until
        )
        VALUES (
          v_user_id, pg_catalog.now(), pg_catalog.now() + interval '1 hour'
        )
        ON CONFLICT (user_id)
        DO UPDATE SET
          last_special_at = EXCLUDED.last_special_at,
          cooldown_until = EXCLUDED.cooldown_until;

        -- Publish only a real, successful Special pull to the home feed.
        INSERT INTO public.latest_special_find (
          singleton, username, card_name, storage_path, found_at
        )
        SELECT
          true,
          p.username,
          c.name,
          c.storage_path,
          pg_catalog.now()
        FROM public.profiles p
        JOIN public.collectible_cards c ON c.id = v_card_id
        WHERE p.id = v_user_id
          AND p.role <> 'admin'
          AND c.rarity_key = 'special'
          AND c.storage_path IS NOT NULL
          AND pg_catalog.btrim(c.storage_path) <> ''
        ON CONFLICT (singleton)
        DO UPDATE SET
          username = EXCLUDED.username,
          card_name = EXCLUDED.card_name,
          storage_path = EXCLUDED.storage_path,
          found_at = EXCLUDED.found_at;

        -- Maintain a lifetime count for each player, independent of trades or burns.
        INSERT INTO public.special_find_leaderboard (
          username, total_found, last_found_at
        )
        SELECT
          p.username,
          1,
          pg_catalog.now()
        FROM public.profiles p
        WHERE p.id = v_user_id
          AND p.role <> 'admin'
        ON CONFLICT (username)
        DO UPDATE SET
          total_found = public.special_find_leaderboard.total_found + 1,
          last_found_at = EXCLUDED.last_found_at;
      END IF;
    END IF;

    IF v_card_id IS NOT NULL THEN
      RETURN v_card_id;
    END IF;
  END IF;

  IF v_selected_rarity = 'special' THEN
    v_selected_rarity := CASE
      WHEN p_allow_indegna THEN 'indegna'
      ELSE 'non-dignitosa'
    END;

    SELECT c.id INTO v_card_id
    FROM public.collectible_cards c
    WHERE c.rarity_key = v_selected_rarity
      AND c.storage_path IS NOT NULL
      AND pg_catalog.btrim(c.storage_path) <> ''
    ORDER BY pg_catalog.random()
    LIMIT 1;

    IF v_card_id IS NOT NULL THEN
      RETURN v_card_id;
    END IF;
  END IF;

  IF v_selected_rarity = 'indegna' THEN
    v_fallback_rarities := ARRAY['non-dignitosa']::text[];
  ELSIF v_selected_rarity = 'non-dignitosa' THEN
    v_fallback_rarities := ARRAY['dignitosa', 'cmp', 'profetica', 'omega']::text[];
  ELSE
    v_fallback_rarities := ARRAY['non-dignitosa', 'dignitosa', 'cmp', 'profetica', 'omega']::text[];
  END IF;

  FOREACH v_fallback_rarity IN ARRAY v_fallback_rarities LOOP
    IF v_fallback_rarity = 'profetica' THEN
      -- The per-card conditional UPSERT enforces the seven-copy cap atomically.
    END IF;

    SELECT c.id INTO v_card_id
    FROM public.collectible_cards c
    LEFT JOIN private.collectible_profetica_outnumbered_pull_counters profetica_counter
      ON profetica_counter.card_id = c.id
    WHERE c.rarity_key = v_fallback_rarity
      AND c.storage_path IS NOT NULL
      AND pg_catalog.btrim(c.storage_path) <> ''
      AND (
        v_fallback_rarity <> 'profetica'
        OR c.public_number IS NOT NULL
        OR COALESCE(profetica_counter.pull_count, 0) < 7
      )
    ORDER BY pg_catalog.random()
    LIMIT 1;

    IF v_card_id IS NOT NULL THEN
      IF v_fallback_rarity = 'profetica'
         AND p_allow_forbidden
         AND EXISTS (
           SELECT 1
           FROM public.collectible_cards c
           WHERE c.id = v_card_id
             AND c.public_number IS NULL
         )
      THEN
        INSERT INTO private.collectible_profetica_outnumbered_pull_counters (
          card_id, pull_count, updated_at
        )
        VALUES (v_card_id, 1, pg_catalog.now())
        ON CONFLICT (card_id) DO UPDATE
        SET pull_count = private.collectible_profetica_outnumbered_pull_counters.pull_count + 1,
            updated_at = pg_catalog.now()
        WHERE private.collectible_profetica_outnumbered_pull_counters.pull_count < 7;

        IF FOUND THEN
          PERFORM private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
          RETURN v_card_id;
        END IF;
      ELSE
        RETURN v_card_id;
      END IF;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Per aprire una bustina serve almeno una carta con illustrazione caricata.'
    USING errcode = 'P0001';
END;
$function$
;

CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_18532()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_usage_date date := (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_free_used integer := 0;
  v_free_remaining integer := 0;
  v_is_free boolean := false;
  v_pack_price integer := 0;
  v_paid_packs_sold bigint := 0;
  v_recent_paid_packs bigint := 0;
  v_base_price integer := 10;
  v_inflation_step_packs integer := 100;
  v_inflation_rate numeric := 0.05;
  v_inflation_steps bigint := 0;
  v_multiplier numeric := 1;
  v_next_pack_price integer := 10;
  v_wallet_balance integer := 0;
  v_free_limit integer := 5;
  v_low_balance_bonus boolean := false;
  v_low_balance_paid_used integer := 0;
  v_bingo_round_id uuid;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;
  v_cacca_effect_id uuid;
  v_cacca_source_bot_id uuid;
  v_cacca_effect_expires_at timestamptz;
  v_cacca_effect_started_at timestamptz;
  v_cacca_indegna_count integer := 0;
  v_iteration integer;
  v_special_slot integer := NULL;
  v_force_special_guarantee boolean := false;
  v_gift_free_credit_id uuid;
  v_gift_guaranteed_rarity text;
  v_guaranteed_omega_slot integer := NULL;
  v_guaranteed_omega_card_id uuid;
  v_jumanji_multiplier numeric := 1;
  v_jumanji_modifier_expires_at timestamptz;
  v_pack jsonb;
  v_pack_open_id uuid;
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

  if exists (
    select 1 from private.collectible_pack_action_blocks b
    where b.user_id = v_user_id
      and b.action_key = 'collectible_pack_open'
      and b.blocked_until > pg_catalog.now()
  ) then
    raise exception 'Hai superato 70 bustine in 1 ora: apertura bustine bloccata per 24 ore.'
      using errcode = 'P0001';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  -- The upsert is atomic: concurrent requests cannot exceed five free packs
  -- for the same player and Rome-local calendar day.
  insert into private.collectible_pack_daily_usage (
    user_id, usage_date, free_packs_used, updated_at
  )
  values (v_user_id, v_usage_date, 1, pg_catalog.now())
  on conflict (user_id, usage_date) do update
    set free_packs_used = private.collectible_pack_daily_usage.free_packs_used + 1,
        updated_at = pg_catalog.now()
    where private.collectible_pack_daily_usage.free_packs_used < v_free_limit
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
    select g.id, g.guaranteed_rarity
      into v_gift_free_credit_id, v_gift_guaranteed_rarity
    from private.collectible_free_standard_pack_credits g
    where g.user_id = v_user_id
      and g.redeemed_at is null
    order by
      case when g.guaranteed_rarity = 'omega' then 0 else 1 end,
      g.created_at, g.id
    limit 1
    for update skip locked;

    if v_gift_free_credit_id is not null then
      update private.collectible_free_standard_pack_credits
      set redeemed_at = pg_catalog.now()
      where id = v_gift_free_credit_id;
      if v_gift_guaranteed_rarity = 'omega' then
        v_guaranteed_omega_slot :=
          1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
      end if;
      v_is_free := true;
    end if;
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

    select pg_catalog.count(*) into v_recent_paid_packs
    from public.bet_transactions t
    where t.transaction_type = 'collectible_pack_purchase'
      and t.amount < 0
      and t.created_at >= pg_catalog.now() - interval '7 days';

    v_inflation_steps := pg_catalog.floor(
      v_recent_paid_packs::numeric / v_inflation_step_packs
    )::bigint;
    v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
    v_pack_price := greatest(
      10,
      least(
        50::numeric,
        pg_catalog.ceil(v_base_price::numeric * v_multiplier)
      )::integer
    );

    select w.balance
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio Aura non trovato.';
    end if;

    v_low_balance_bonus := v_wallet_balance < 60;
    v_free_limit := case when v_low_balance_bonus then 10 else 5 end;
    if v_low_balance_bonus then
      select coalesce(u.low_balance_paid_packs_used, 0)
        into v_low_balance_paid_used
      from private.collectible_pack_daily_usage u
      where u.user_id = v_user_id
        and u.usage_date = v_usage_date;
      v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

      if v_low_balance_paid_used < 12 then
        update private.collectible_pack_daily_usage
        set low_balance_paid_packs_used = low_balance_paid_packs_used + 1,
            updated_at = pg_catalog.now()
        where user_id = v_user_id
          and usage_date = v_usage_date
          and low_balance_paid_packs_used < 12
        returning low_balance_paid_packs_used into v_low_balance_paid_used;

        if not found then
          raise exception 'Non è stato possibile aggiornare il contatore delle bustine scontate.'
            using errcode = 'P0001';
        end if;

        v_pack_price := 1;
      else
        v_pack_price := greatest(
          5,
          least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
        );
      end if;
    end if;

    if not v_low_balance_bonus and v_wallet_balance <= 90 then
      v_pack_price := v_base_price;
    end if;

    select least(3::numeric, coalesce(pg_catalog.exp(pg_catalog.sum(pg_catalog.ln(m.multiplier))), 1::numeric)),
           max(m.expires_at)
      into v_jumanji_multiplier, v_jumanji_modifier_expires_at
    from private.jumanji_pack_price_modifiers m
    where m.user_id = v_user_id and m.expires_at > pg_catalog.now();

    v_pack_price := least(150::numeric,
      pg_catalog.ceil(v_pack_price::numeric * v_jumanji_multiplier))::integer;

    if v_wallet_balance >= 850 then
      v_pack_price := least(
        2147483647::numeric,
        pg_catalog.ceil(
          greatest(80::numeric, v_pack_price::numeric)
          * pg_catalog.power(1.05::numeric, least(500::numeric, pg_catalog.floor((v_wallet_balance::numeric - 850) / 50)))
        )
      )::integer;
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

  -- Birthday guarantee: one Special in each of Marilu's next five packs.
  -- Lock the per-user grant so concurrent pack openings cannot consume it twice.
  IF NOT v_is_admin THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(
        'nostratopus:special-pack-guarantee:' || v_user_id::text, 0
      )
    );
    SELECT g.packs_remaining > 0
      INTO v_force_special_guarantee
    FROM private.collectible_special_pack_guarantees g
    WHERE g.user_id = v_user_id
    FOR UPDATE;
    v_force_special_guarantee := COALESCE(v_force_special_guarantee, false);

  IF v_force_special_guarantee THEN
      v_special_slot := 1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
    ELSIF pg_catalog.random() < 0.015 THEN
      v_special_slot := 1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
    END IF;
  END IF;

  -- Serialize the first pack opening so one Cacca effect can affect exactly one pack.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:cacca-pack:' || v_user_id::text,0)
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

  -- The five-card draw is part of the same transaction. If a draw fails,
  -- the free counter, Aura debit, sales counter and Bingo credit all roll back.
  for v_iteration in 1..5 loop
    IF v_iteration = v_guaranteed_omega_slot THEN
      SELECT c.id
        INTO v_card_id
      FROM public.collectible_cards c
      JOIN public.nostratopus_encrypted_card_image_keys k
        ON k.card_id = c.id
      JOIN public.nostratopus_encrypted_card_packs encrypted_pack
        ON encrypted_pack.id = k.pack_id
       AND encrypted_pack.is_active IS TRUE
      WHERE c.rarity_key = 'omega'
        AND c.storage_path IS NOT NULL
        AND pg_catalog.btrim(c.storage_path) <> ''
      ORDER BY pg_catalog.random()
      LIMIT 1;

      IF v_card_id IS NULL THEN
        RAISE EXCEPTION 'Non ci sono carte Omega con immagine cifrata disponibili. Nessuna bustina è stata consumata.'
          USING errcode = 'P0001';
      END IF;
      v_guaranteed_omega_card_id := v_card_id;
    ELSE
      v_card_id := private.draw_collectible_card_with_cacca(
        true,
        (v_cacca_effect_id IS NOT NULL) OR NOT v_indegna_drawn,
        COALESCE(v_iteration = v_special_slot, false),
        v_cacca_effect_id IS NOT NULL
      );
    END IF;
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = 'indegna' then
      v_indegna_drawn := true;
      if v_cacca_source_bot_id is not null then
        v_cacca_indegna_count := v_cacca_indegna_count + 1;
      end if;
    end if;
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  -- Cacca ad orologeria remains active until the first-open hour expires; it is not consumed by this pack.

  IF v_cacca_source_bot_id IS NOT NULL AND v_cacca_indegna_count > 0 THEN
    PERFORM private.reward_enemy_bot_for_cacca_indegna(v_cacca_effect_id, v_cacca_indegna_count);
  END IF;

  IF v_gift_guaranteed_rarity = 'omega' THEN
    IF v_guaranteed_omega_card_id IS NULL THEN
      RAISE EXCEPTION 'La bustina regalo non contiene la Omega garantita.'
        USING errcode = 'P0001';
    END IF;

    UPDATE private.collectible_free_standard_pack_credits
    SET guaranteed_card_id = v_guaranteed_omega_card_id
    WHERE id = v_gift_free_credit_id
      AND guaranteed_card_id IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'La garanzia Omega della bustina non è stata registrata.'
        USING errcode = 'P0001';
    END IF;
  END IF;

  IF v_force_special_guarantee THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_catalog.unnest(v_drawn_ids) AS drawn(card_id)
      JOIN public.collectible_cards c ON c.id = drawn.card_id
      WHERE c.rarity_key = 'special'
    ) THEN
      RAISE EXCEPTION 'La Special garantita per il pacchetto compleanno non è disponibile. Nessun pacchetto è stato addebitato.'
        USING errcode = 'P0001';
    END IF;

    UPDATE private.collectible_special_pack_guarantees
    SET packs_remaining = packs_remaining - 1,
        updated_at = pg_catalog.now()
    WHERE user_id = v_user_id
      AND packs_remaining > 0;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Contatore delle Special garantite non aggiornato.'
        USING errcode = 'P0001';
    END IF;
  END IF;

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
  v_free_remaining := greatest(0, v_free_limit - v_free_used);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = v_usage_date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

  select pg_catalog.count(*) into v_recent_paid_packs
  from public.bet_transactions t
  where t.transaction_type = 'collectible_pack_purchase'
    and t.amount < 0
    and t.created_at >= pg_catalog.now() - interval '7 days';

  v_inflation_steps := pg_catalog.floor(
    v_recent_paid_packs::numeric / v_inflation_step_packs
  )::bigint;
  v_multiplier := pg_catalog.power(1 + v_inflation_rate, v_inflation_steps);
  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_next_pack_price := 1;
  elsif v_low_balance_bonus then
    v_next_pack_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
    v_next_pack_price := v_base_price;
  else
    v_next_pack_price := greatest(
      10,
      least(50::numeric, pg_catalog.ceil(v_base_price::numeric * v_multiplier))::integer
    );
  end if;

  select least(3::numeric, coalesce(pg_catalog.exp(pg_catalog.sum(pg_catalog.ln(m.multiplier))), 1::numeric)),
         max(m.expires_at)
    into v_jumanji_multiplier, v_jumanji_modifier_expires_at
  from private.jumanji_pack_price_modifiers m
  where m.user_id = v_user_id and m.expires_at > pg_catalog.now();

  v_next_pack_price := least(150::numeric,
    pg_catalog.ceil(v_next_pack_price::numeric * v_jumanji_multiplier))::integer;

  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;

  if v_wallet_balance >= 850 then
    v_next_pack_price := least(2147483647::numeric, pg_catalog.ceil(greatest(80::numeric, v_next_pack_price::numeric) * pg_catalog.power(1.05::numeric, least(500::numeric, pg_catalog.floor((v_wallet_balance::numeric - 850) / 50)))))::integer;
  end if;

  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  perform private.record_collectible_pack_open(v_user_id);
  v_pack_open_id := private.create_collectible_pack_unlock_receipt(v_user_id,v_pack);

  return pg_catalog.jsonb_build_object(
    'cards', v_pack,
    'pack_open_id', v_pack_open_id,
    'is_admin', v_is_admin,
    'is_free', v_is_free,
    'pack_cost', v_pack_price,
    'bingo_contribution', v_pack_price,
    'free_pack_limit', v_free_limit,
    'free_packs_used', v_free_used,
    'free_packs_remaining', v_free_remaining,
    'low_balance_paid_pack_limit', 12,
    'low_balance_paid_packs_used', v_low_balance_paid_used,
    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),
    'low_balance_paid_pack_limit_active', v_low_balance_bonus,
    'wallet_balance', v_wallet_balance,
    'balance_inflation_active', v_wallet_balance >= 850,
    'balance_inflation_threshold', 850,
    'balance_inflation_step_aura', 50,
    'balance_inflation_rate_percent', 5,
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,
    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),
    'inflation_threshold_aura', 90,
    'paid_packs_sold', v_paid_packs_sold,
    'base_price', v_base_price,
    'current_price', v_next_pack_price,
    'jumanji_price_multiplier', v_jumanji_multiplier,
    'jumanji_price_modifier_expires_at', v_jumanji_modifier_expires_at,
    'recent_paid_packs_7d', v_recent_paid_packs,
    'demand_window_days', 7,
    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,
    'max_price', least(150::numeric,pg_catalog.ceil(50::numeric*v_jumanji_multiplier))::integer,
    'inflation_steps', v_inflation_steps,
    'inflation_step_packs', v_inflation_step_packs,
    'inflation_rate_per_step_percent', round(v_inflation_rate * 100, 2),
    'inflation_percent', round((v_multiplier - 1) * 100, 2),
    'next_inflation_at', (v_inflation_steps + 1) * v_inflation_step_packs,
    'paid_packs_to_next_inflation',
      greatest(1, v_inflation_step_packs - (v_recent_paid_packs % v_inflation_step_packs))
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION private.activate_ability(p_inventory_id uuid, p_target_user_id uuid DEFAULT NULL::uuid, p_target_entry_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_item public.user_abilities%rowtype;
  v_target_name text;
  v_answers jsonb;
  v_affected integer := 0;
  v_total_lost integer := 0;
  v_effect_activated_at timestamptz;
  v_recovered integer := 0;
  v_effect record;
  v_target_entry record;
  v_points_to_remove integer;
  v_shields_used integer := 0;
  v_user record;
  v_destination_quantity integer;
  v_reserved_copies integer := 0;
  v_tunori_sbugbata integer := 0;
  v_tunori_smarmellata integer := 0;
  v_tunori_non_dignitoso integer := 0;
  v_tunori_jumanji_sbugbata integer := 0;
  v_tunori_jumanji_smarmellata integer := 0;
  v_tunori_strumentopoli integer := 0;
  v_batman_hidden_users uuid[] := array[]::uuid[];
begin
  if v_user_id is null then raise exception 'Devi accedere per usare uno strumento.'; end if;

  select * into v_item
  from public.user_abilities
  where id = p_inventory_id and user_id = v_user_id
  for update;

  if not found then raise exception 'Strumento non presente nel tuo inventario.'; end if;
  if v_item.status <> 'purchased' then
    raise exception 'Questo strumento è già stato utilizzato o attivato.';
  end if;

  -- Serializza sia l'attaccante sia il bersaglio: due attaccanti diversi
  -- non possono applicare contemporaneamente una Macumba alla stessa persona.
  if v_item.ability_code = 'macumba' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':macumba-activate', 0)
    );
    if p_target_user_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_target_user_id::text || ':macumba-target', 0)
      );
    end if;
  end if;

  -- Verifica entrambi i limiti prima di consumare l'eventuale scudo del bersaglio.
  if v_item.ability_code = 'macumba' then
    if exists (
      select 1
      from public.user_abilities
      where user_id = v_user_id
        and ability_code = 'macumba'
        and status = 'active'
        and expires_at > pg_catalog.now()
    ) then
      raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.';
    end if;

    if exists (
      select 1
      from public.user_abilities
      where target_user_id = p_target_user_id
        and ability_code = 'macumba'
        and status = 'active'
        and expires_at > pg_catalog.now()
    ) then
      raise exception 'Questo Topolone ha già una Macumba attiva. Potrà riceverne un''altra solo dopo la scadenza.';
    end if;
  end if;

  if v_item.ability_code in ('macumba', 'stalking') then
    if p_target_user_id is null or p_target_user_id = v_user_id then
      raise exception 'Scegli un altro Topolone.';
    end if;

    select username into v_target_name
    from public.profiles
    where id = p_target_user_id;

    if not found then raise exception 'Giocatore non trovato.'; end if;

    if private.consume_non_e_dignitoso(p_target_user_id) then
      -- A one-shot offensive tool is consumed even when Non è dignitoso blocks it.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          target_user_id = p_target_user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      -- Keep the private Macumba audit specific to Macumba.
      if v_item.ability_code = 'macumba' then
        insert into private.macumba_attack_attempts(
          ability_instance_id, source_user_id, target_user_id, outcome
        )
        values (
          p_inventory_id, v_user_id, p_target_user_id, 'blocked_by_non_e_dignitoso'
        );
      end if;

      perform private.notify_ability_attack(p_target_user_id, v_item.ability_code, true);
      return jsonb_build_object(
        'blocked', true,
        'ability', v_item.ability_code,
        'message', v_item.ability_code || ' è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;
  end if;

  if v_item.ability_code = 'macumba' then
    update public.user_abilities
    set status = 'active',
        target_user_id = p_target_user_id,
        activated_at = now(),
        expires_at = now() + interval '1 month'
    where id = p_inventory_id;

    insert into private.macumba_attack_attempts(
      ability_instance_id, source_user_id, target_user_id, outcome
    )
    values (
      p_inventory_id, v_user_id, p_target_user_id, 'activated'
    );

    perform private.notify_ability_attack(p_target_user_id, 'macumba', false);

    return jsonb_build_object(
      'ability', 'macumba',
      'message', 'Macumba attivata su ' || v_target_name || '.',
      'target_username', v_target_name,
      'expires_at', now() + interval '1 month'
    );

  elsif v_item.ability_code = 'stalking' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'question_title', q.title,
      'answer', coalesce(a.answer_choice, a.answer_text, a.answer::text, '—'),
      'is_correct', a.is_correct,
      'points', a.awarded_points,
      'submitted_at', a.submitted_at
    ) order by a.submitted_at desc), '[]'::jsonb)
    into v_answers
    from public.answers a
    join public.questions q on q.id = a.question_id
    where a.user_id = p_target_user_id;

    update public.user_abilities
    set status = 'used',
        activated_at = now(),
        used_at = now(),
        target_user_id = p_target_user_id,
        remaining_uses = 0
    where id = p_inventory_id;

    perform private.notify_ability_attack(p_target_user_id, 'stalking', false);

    return jsonb_build_object(
      'ability', 'stalking',
      'target_username', v_target_name,
      'answers', v_answers,
      'message', 'Stalking utilizzato: ecco le risposte di ' || v_target_name || '.'
    );

  elsif v_item.ability_code = 'dignita' then
    update public.user_abilities
    set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'dignita',
      'message', 'Dignità attivata. La prossima scommessa persa ti verrà rimborsata.'
    );

  elsif v_item.ability_code = 'non_e_dignitoso' then
    update public.user_abilities
    set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'non_e_dignitoso',
      'message', 'Non è dignitoso attivato: il prossimo effetto di un’abilità diretto contro di te verrà annullato.'
    );

  elsif v_item.ability_code = 'dentro_il_prepuzio' then
    -- Serialize concurrent activations so the same latest Sbugbata cannot
    -- be recovered twice by two different inventory copies.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':dentro-il-prepuzio', 0)
    );

    -- Pick exactly the latest Sbugbata event, even if it was already recovered.
    -- Never fall back to an older hit when the latest one is no longer eligible.
    select effect.id, effect.points_removed, effect.recovered_at
      into v_effect
    from public.ability_effect_log effect
    where effect.target_user_id = v_user_id
      and effect.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
    order by effect.created_at desc, effect.id desc
    limit 1
    for update;

    if not found then
      raise exception 'Non hai mai subito una Sbugbata finale da recuperare.';
    end if;

    if v_effect.recovered_at is not null then
      raise exception 'L’ultima Sbugbata finale è già stata recuperata.';
    end if;

    v_recovered := greatest(coalesce(v_effect.points_removed, 0), 0);
    if v_recovered <= 0 then
      raise exception 'L’ultima Sbugbata finale non contiene punti recuperabili.';
    end if;

    update public.ability_effect_log
    set recovered_at = pg_catalog.now(),
        recovered_by_ability_id = p_inventory_id
    where id = v_effect.id
      and recovered_at is null;

    if not found then
      raise exception 'Questa Sbugbata finale è già stata recuperata.';
    end if;

    -- The bonus adjustment updates the single shared Aura balance once.
    insert into public.bonus_adjustments(user_id, points, note, created_by)
    values (
      v_user_id,
      v_recovered,
      'Dentro il prepuzio: recupero ultima Sbugbata finale',
      v_user_id
    );

    insert into public.bet_transactions(
      user_id, amount, transaction_type, note, ability_effect_id
    )
    values (
      v_user_id,
      v_recovered,
      'ability_recovery',
      'Dentro il prepuzio: recupero ultima Sbugbata finale (+'
        || v_recovered::text || ' Aura nel portafoglio scommesse)',
      v_effect.id
    );

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        remaining_uses = 0
    where id = p_inventory_id
      and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'dentro_il_prepuzio',
      'points_recovered', v_recovered,
      'wallet_credit', v_recovered,
      'recovered_effect_id', v_effect.id,
      'message', 'Dentro il prepuzio attivato: recuperati '
        || v_recovered::text
        || ' punti. Aura ripristinata nel saldo unico.'
    );

  elsif v_item.ability_code = 'sbugbata_finale' then
    for v_user in
      select user_id, total_points
      from public.leaderboard
      where user_id <> v_user_id and total_points > 0
      order by user_id
      for update
    loop
      if exists (
        select 1
        from public.ability_effect_log previous_hit
        where previous_hit.target_user_id = v_user.user_id
          and previous_hit.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
          and previous_hit.created_at > pg_catalog.now() - interval '3 days' and previous_hit.shield_invalidated_at is null
      ) then
        -- A previous successful Sbugbata grants this player 72 hours of immunity
        -- from another Sbugbata. The one-use Non è dignitoso shield is left intact.
        v_shields_used := v_shields_used + 1;
        insert into public.user_notifications(
          user_id, notification_type, title, body, reference_type, reference_id
        )
        values (
          v_user.user_id,
          'ability_attack',
          'SCUDO ATTIVO: SBUGBATA FINALE RESPINTA',
          'Hai subito una Sbugbata finale negli ultimi tre giorni. Il tuo scudo automatico è ancora attivo: i tuoi punti restano intatti. Potrai essere colpito di nuovo dopo la scadenza dello scudo.',
          'ability_attack',
          pg_catalog.gen_random_uuid()
        );
      elsif private.consume_non_e_dignitoso(v_user.user_id) then
        v_shields_used := v_shields_used + 1;
        perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', true);
      else
        v_points_to_remove := ceil(greatest(v_user.total_points, 0)::numeric / 2)::integer;
        if v_points_to_remove > 0 then
          insert into public.bonus_adjustments(user_id, points, note, created_by)
          values (
            v_user.user_id, -v_points_to_remove,
            'Sbugbata finale: dimezzamento dei punti',
            v_user_id
          );

          insert into public.ability_effect_log(
            ability_code, ability_instance_id, source_user_id, target_user_id, points_removed
          )
          values ('sbugbata_finale', p_inventory_id, v_user_id, v_user.user_id, v_points_to_remove);

          perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', false);
          v_affected := v_affected + 1;
          v_total_lost := v_total_lost + v_points_to_remove;
        end if;
      end if;
    end loop;

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'sbugbata_finale',
      'affected_users', v_affected,
      'points_removed', v_total_lost,
      'shields_used', v_shields_used,
      'message', 'Sbugbata finale: colpiti ' || v_affected || ' Topoloni; ' ||
        v_shields_used || ' protezioni hanno annullato l’effetto.'
    );

  elsif v_item.ability_code = 'sbugbata_tecnofolle' then
    if p_target_user_id is null or p_target_user_id = v_user_id then
      raise exception 'Scegli un altro Topolone da colpire con Sbugbata Tecnofolle.';
    end if;

    select player.username
      into v_target_name
    from public.profiles player
    where player.id = p_target_user_id
    for update;

    if not found then
      raise exception 'Topolone bersaglio non trovato.';
    end if;

    select ranking.user_id, ranking.total_points
      into v_user
    from public.leaderboard ranking
    where ranking.user_id = p_target_user_id
    for update;

    if not found or coalesce(v_user.total_points, 0) <= 0 then
      raise exception 'Il Topolone selezionato non ha Aura disponibile da colpire.';
    end if;

    if exists (
      select 1
      from public.ability_effect_log previous_hit
      where previous_hit.target_user_id = p_target_user_id
        and previous_hit.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
        and previous_hit.created_at > pg_catalog.now() - interval '3 days'
        and previous_hit.shield_invalidated_at is null
    ) then
      v_shields_used := v_shields_used + 1;
      insert into public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      values (
        p_target_user_id,
        'ability_attack',
        'SCUDO ATTIVO: SBUGBATA TECNOFOLLE RESPINTA',
        'Hai subito una Sbugbata Finale o una Sbugbata Tecnofolle negli ultimi tre giorni. Il tuo scudo automatico Sbugbata è ancora attivo: la tua Aura resta intatta.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );
    elsif private.consume_non_e_dignitoso(p_target_user_id) then
      v_shields_used := v_shields_used + 1;
      perform private.notify_ability_attack(p_target_user_id, 'sbugbata_tecnofolle', true);
    else
      -- Three standard Sbugbate represent 3 x 50% of the current Aura.
      -- Cap the result to the available balance, so the target cannot go below zero.
      v_points_to_remove := least(
        greatest(v_user.total_points, 0)::bigint,
        ceil(greatest(v_user.total_points, 0)::numeric / 2)::bigint * 3
      )::integer;

      if v_points_to_remove > 0 then
        insert into public.bonus_adjustments(user_id, points, note, created_by)
        values (
          p_target_user_id,
          -v_points_to_remove,
          'Sbugbata Tecnofolle: potenza tripla su un solo bersaglio',
          v_user_id
        );

        insert into public.ability_effect_log(
          ability_code, ability_instance_id, source_user_id, target_user_id, points_removed
        )
        values (
          'sbugbata_tecnofolle', p_inventory_id, v_user_id, p_target_user_id, v_points_to_remove
        );

        perform private.notify_ability_attack(p_target_user_id, 'sbugbata_tecnofolle', false);
        v_affected := 1;
        v_total_lost := v_points_to_remove;
      end if;
    end if;

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        remaining_uses = 0
    where id = p_inventory_id
      and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'sbugbata_tecnofolle',
      'target_username', v_target_name,
      'affected_users', v_affected,
      'points_removed', v_total_lost,
      'shields_used', v_shields_used,
      'message', case
        when v_shields_used > 0 then
          'Sbugbata Tecnofolle su ' || v_target_name || ': attacco respinto dallo scudo. Nessuna Aura rimossa.'
        else
          'Sbugbata Tecnofolle su ' || v_target_name || ': rimossi ' ||
          v_total_lost::text || ' punti Aura con potenza tripla.'
      end
    );

  elsif v_item.ability_code = 'smarmellata' then
    if p_target_entry_id is null then
      raise exception 'Seleziona la puntata di un altro utente da annullare.';
    end if;

    select
      e.id, e.user_id, e.stake, e.voided,
      b.id as bet_id, b.title as bet_title,
      b.status as bet_status, b.closes_at,
      p.username as target_username
    into v_target_entry
    from public.betting_entries e
    join public.betting_questions b on b.id = e.bet_id
    join public.profiles p on p.id = e.user_id
    where e.id = p_target_entry_id
    for update of e, b;

    if not found then raise exception 'Puntata non trovata.'; end if;
    if v_target_entry.user_id = v_user_id then
      raise exception 'Puoi annullare soltanto la puntata di un altro utente.';
    end if;
    if v_target_entry.voided or v_target_entry.bet_status <> 'open' or v_target_entry.closes_at <= now() then
      raise exception 'Questa puntata non è più annullabile.';
    end if;

    -- Serialize attacks against the same target, then enforce the 72-hour shield.
    perform 1
    from public.profiles
    where id = v_target_entry.user_id
    for update;

    if exists (
      select 1
      from private.smarmellata_shield_log previous_hit
      where previous_hit.target_user_id = v_target_entry.user_id
        and previous_hit.created_at > pg_catalog.now() - interval '3 days' and previous_hit.shield_invalidated_at is null
    ) then
      -- A previous successful Smarmellata grants this player 72 hours of immunity.
      -- The one-use Non è dignitoso shield remains untouched.
      update public.user_abilities
      set status = 'used',
          activated_at = pg_catalog.now(),
          used_at = pg_catalog.now(),
          target_user_id = v_target_entry.user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      insert into public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      values (
        v_target_entry.user_id,
        'ability_attack',
        'SCUDO ATTIVO: SMARMELLATA RESPINTA',
        'Hai subito una Smarmellata negli ultimi tre giorni. Il tuo scudo automatico è ancora attivo: la puntata e i tuoi punti restano intatti. Potrai essere colpito di nuovo dopo la scadenza dello scudo.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );

      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'target_username', v_target_entry.target_username,
        'message', 'Smarmellata respinta: lo scudo automatico di tre giorni di ' ||
          v_target_entry.target_username || ' è ancora attivo.'
      );
    end if;

    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      -- Smarmellata is one-shot even when the target's shield blocks its effect.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          remaining_uses = 0
      where id = p_inventory_id and user_id = v_user_id;

      perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', true);
      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'message', 'Smarmellata è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;

    update public.betting_entries
    set voided = true, voided_by = v_user_id, voided_at = now(),
        is_winner = null, payout = stake
    where id = p_target_entry_id;

    update public.bet_wallets
    set balance = balance + v_target_entry.stake, updated_at = now()
    where user_id = v_target_entry.user_id;

    update public.leaderboard
    set total_points = total_points - v_target_entry.stake
    where user_id = v_target_entry.user_id;

    insert into public.bet_transactions(user_id, bet_id, amount, transaction_type, note)
    values (
      v_target_entry.user_id, v_target_entry.bet_id, v_target_entry.stake, 'refund',
      'Smarmellata: puntata annullata su ' || v_target_entry.bet_title
    );

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    insert into private.smarmellata_shield_log(
      ability_instance_id, source_user_id, target_user_id
    )
    values (p_inventory_id, v_user_id, v_target_entry.user_id);

    perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', false);

    return jsonb_build_object(
      'ability', 'smarmellata',
      'target_username', v_target_entry.target_username,
      'bet_title', v_target_entry.bet_title,
      'stake_refunded', v_target_entry.stake,
      'message', 'Smarmellata riuscita: puntata di ' || v_target_entry.target_username ||
        ' annullata e rimborsata.'
    );

  elsif v_item.ability_code = 'pioggia_di_tunori' then
    if p_target_user_id is null or p_target_user_id = v_user_id then
      raise exception 'Scegli un altro Topolone da colpire.';
    end if;

    select username into v_target_name
    from public.profiles
    where id = p_target_user_id
    for update;
    if not found then raise exception 'Topolone non trovato.'; end if;

    update public.ability_effect_log
    set shield_invalidated_at = pg_catalog.now()
    where target_user_id = p_target_user_id
      and ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
      and created_at > pg_catalog.now() - interval '3 days'
      and shield_invalidated_at is null;
    get diagnostics v_tunori_sbugbata = row_count;

    update private.smarmellata_shield_log
    set shield_invalidated_at = pg_catalog.now()
    where target_user_id = p_target_user_id
      and created_at > pg_catalog.now() - interval '3 days'
      and shield_invalidated_at is null;
    get diagnostics v_tunori_smarmellata = row_count;

    update public.user_abilities
    set status = 'used', remaining_uses = 0, used_at = pg_catalog.now(), expires_at = null
    where user_id = p_target_user_id
      and ability_code = 'non_e_dignitoso'
      and status = 'active' and remaining_uses > 0
      and (expires_at is null or expires_at > pg_catalog.now());
    get diagnostics v_tunori_non_dignitoso = row_count;

    update public.jumanji_players
    set sbugbata_shield_until = null
    where user_id = p_target_user_id and sbugbata_shield_until > pg_catalog.now();
    get diagnostics v_tunori_jumanji_sbugbata = row_count;

    update public.jumanji_players
    set smarmellata_shield_until = null
    where user_id = p_target_user_id and smarmellata_shield_until > pg_catalog.now();
    get diagnostics v_tunori_jumanji_smarmellata = row_count;

    update private.strumentopoli_target_effects
    set shield_invalidated_at = pg_catalog.now()
    where target_user_id = p_target_user_id
      and shield_expires_at > pg_catalog.now()
      and shield_invalidated_at is null;
    get diagnostics v_tunori_strumentopoli = row_count;

    update public.user_abilities
    set status = 'used', activated_at = pg_catalog.now(), used_at = pg_catalog.now(), remaining_uses = 0
    where id = p_inventory_id and user_id = v_user_id;

    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    ) values (
      p_target_user_id, 'ability_attack', 'PIOGGIA DI TUNORI: SCUDI DISATTIVATI',
      'Pioggia di tunori ha disattivato tutte le tue protezioni attive.',
      'ability_attack', pg_catalog.gen_random_uuid()
    );

    return jsonb_build_object(
      'ability', 'pioggia_di_tunori',
      'target_username', v_target_name,
      'sbugbata_shields_cancelled', v_tunori_sbugbata,
      'smarmellata_shields_cancelled', v_tunori_smarmellata,
      'non_e_dignitoso_shields_cancelled', v_tunori_non_dignitoso,
      'jumanji_sbugbata_shields_cancelled', v_tunori_jumanji_sbugbata,
      'jumanji_smarmellata_shields_cancelled', v_tunori_jumanji_smarmellata,
      'total_shields_cancelled', v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata + v_tunori_strumentopoli,
      'message', case
        when v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata + v_tunori_strumentopoli = 0
        then 'Pioggia di tunori su ' || v_target_name || ': nessuno scudo era attivo.'
        else 'Pioggia di tunori! Tutte le protezioni di ' || v_target_name || ' sono state disattivate (' ||
          (v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata + v_tunori_strumentopoli) || ' scudi).'
      end
    );

  elsif v_item.ability_code = 'sono_batman' then
    update public.user_abilities
    set status = 'active',
        activated_at = pg_catalog.now(),
        used_at = null,
        expires_at = null,
        remaining_uses = 1
    where id = p_inventory_id and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'sono_batman',
      'message', 'Sono Batman attivato: sei invisibile ai radar Prep Time e Massimo Boldi fino al primo rilevamento.'
    );

  elsif v_item.ability_code = 'scooter' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'position', ranking.position,
          'username', ranking.username,
          'aura', ranking.aura
        ) order by ranking.position
      ),
      '[]'::jsonb
    )
    into v_answers
    from (
      select
        row_number() over (
          order by greatest(coalesce(lb.total_points, 0), 0) desc,
                   pg_catalog.lower(coalesce(nullif(lb.username, ''), nullif(player.username, ''), 'Topolone')),
                   lb.user_id
        )::integer as position,
        coalesce(nullif(lb.username, ''), nullif(player.username, ''), 'Topolone') as username,
        greatest(coalesce(lb.total_points, 0), 0) as aura
      from public.leaderboard lb
      left join public.profiles player on player.id = lb.user_id
    ) ranking;

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        remaining_uses = 0
    where id = p_inventory_id and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'scooter',
      'players', v_answers,
      'scanned_at', pg_catalog.now(),
      'message', 'Scooter attivato: ecco la classifica Aura completa con i saldi di tutti i Topoloni.'
    );

  elsif v_item.ability_code = 'prep_time' then
    v_batman_hidden_users := private.consume_sono_batman_for_scanners(v_user_id, 'prep_time');
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'username', player.username,
          'total_tools', coalesce(inventory.total_tools, 0),
          'tools', coalesce(inventory.tools, '[]'::jsonb)
        ) order by pg_catalog.lower(player.username)
      ),
      '[]'::jsonb
    )
    into v_answers
    from public.profiles player
    left join lateral (
      select
        coalesce(pg_catalog.sum(grouped.total_count), 0)::integer as total_tools,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'code', grouped.ability_code,
              'name', coalesce(catalog.name, grouped.ability_code),
              'count', grouped.total_count,
              'available', grouped.purchased_count,
              'active', grouped.active_count
            ) order by catalog.sort_order nulls last, catalog.name
          ),
          '[]'::jsonb
        ) as tools
      from (
        select
          ua.ability_code,
          pg_catalog.count(*)::integer as total_count,
          pg_catalog.count(*) filter (where ua.status = 'purchased')::integer as purchased_count,
          pg_catalog.count(*) filter (where ua.status = 'active')::integer as active_count
        from public.user_abilities ua
        where ua.user_id = player.id
          and ua.remaining_uses > 0
          and (
            ua.status = 'purchased'
            or (ua.status = 'active' and (ua.expires_at is null or ua.expires_at > pg_catalog.now()))
          )
        group by ua.ability_code
      ) grouped
      left join public.ability_catalog catalog on catalog.code = grouped.ability_code
    ) inventory on true
    where not (player.id = any(v_batman_hidden_users));

    update public.user_abilities
    set status = 'used', activated_at = pg_catalog.now(), used_at = pg_catalog.now(), remaining_uses = 0
    where id = p_inventory_id and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'prep_time',
      'players', v_answers,
      'message', 'Prep Time attivato: ecco gli strumenti posseduti da tutti i Topoloni.'
    );


  elsif v_item.ability_code in ('trollata','cacca_ad_orologia','scaccolata') then
    if p_target_user_id is null or p_target_user_id = v_user_id then
      raise exception 'Scegli un altro Topolone da colpire.';
    end if;

    -- Lock the target profile to serialize shield checks and simultaneous attacks.
    select username into v_target_name
    from public.profiles
    where id = p_target_user_id
    for update;
    if not found then raise exception 'Topolone non trovato.'; end if;

    if exists (
      select 1
      from private.strumentopoli_target_effects shield
      where shield.target_user_id = p_target_user_id
        and shield.ability_code = v_item.ability_code
        and shield.shield_expires_at > pg_catalog.now()
        and shield.shield_invalidated_at is null
    ) then
      update public.user_abilities
      set status = 'used',
          activated_at = pg_catalog.now(),
          used_at = pg_catalog.now(),
          target_user_id = p_target_user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      if v_item.ability_code <> 'cacca_ad_orologia' then
        perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);
      end if;
      return jsonb_build_object(
        'blocked',true,
        'ability',v_item.ability_code,
        'target_username',v_target_name,
        'message',v_item.ability_code || ' respinta: lo scudo automatico di 72 ore di '
          || v_target_name || ' è ancora attivo.'
      );
    end if;

    if private.consume_non_e_dignitoso(p_target_user_id) then
      update public.user_abilities
      set status = 'used',
          activated_at = pg_catalog.now(),
          used_at = pg_catalog.now(),
          target_user_id = p_target_user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      if v_item.ability_code <> 'cacca_ad_orologia' then
        perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);
      end if;
      return jsonb_build_object(
        'blocked',true,
        'ability',v_item.ability_code,
        'target_username',v_target_name,
        'message',v_item.ability_code || ' è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;

    -- Use wall-clock time at the exact successful activation point, after
    -- target locks and protection checks. Transaction start time is too early.
    v_effect_activated_at := pg_catalog.clock_timestamp();

    if v_item.ability_code = 'cacca_ad_orologia' then
      update private.strumentopoli_target_effects
      set effect_expires_at = v_effect_activated_at
      where target_user_id = p_target_user_id
        and ability_code = 'cacca_ad_orologia'
        and effect_expires_at = 'infinity'::timestamptz
        and effect_consumed_at is null
        and shield_invalidated_at is null;
    end if;

    insert into private.strumentopoli_target_effects(
      source_user_id,target_user_id,ability_instance_id,ability_code,
      started_at,effect_expires_at,shield_expires_at
    )
    values (
      v_user_id,p_target_user_id,p_inventory_id,v_item.ability_code,
      v_effect_activated_at,
      case
        when v_item.ability_code = 'cacca_ad_orologia'
          then 'infinity'::timestamptz
        else v_effect_activated_at + interval '24 hours'
      end,
      v_effect_activated_at + interval '3 days'
    );

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        target_user_id = p_target_user_id,
        remaining_uses = 0,
        expires_at = null
    where id = p_inventory_id and user_id = v_user_id;

    perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,false);

    return jsonb_build_object(
      'ability',v_item.ability_code,
      'target_username',v_target_name,
      'effect_expires_at',
        case
          when v_item.ability_code = 'cacca_ad_orologia'
            then null
          else v_effect_activated_at + interval '24 hours'
        end,
      'shield_expires_at',v_effect_activated_at + interval '3 days',
      'message',case v_item.ability_code
        when 'trollata' then 'Trollata attivata su ' || v_target_name ||
          ': per 24 ore riceverai 1 Aura ogni 3 Aura che perde o spende.'
        when 'cacca_ad_orologia' then 'Cacca ad orologeria attivata su ' || v_target_name ||
          ': quando aprirà la prima bustina partirà una finestra di 60 minuti. Ogni carta di ogni bustina aperta in quell’ora avrà l’80% di probabilità di essere Indegna, senza limiti di copie.'
        else 'Scaccolata attivata su ' || v_target_name ||
          ': per 24 ore potrà bruciare soltanto carte Dignitose e Non Dignitose.'
      end
    );

  
  elsif v_item.ability_code = 'massimo_boldi' then
    v_batman_hidden_users := private.consume_sono_batman_for_scanners(v_user_id, 'massimo_boldi');
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'username', player.username,
          'sbugbata_shield_active', sbugbata.last_hit_at is not null,
          'sbugbata_shield_expires_at', sbugbata.last_hit_at + interval '3 days',
          'non_e_dignitoso_active', non_e_dignitoso.activated_at is not null,
          'non_e_dignitoso_activated_at', non_e_dignitoso.activated_at,
          'smarmellata_shield_active', smarmellata.last_hit_at is not null,
          'smarmellata_shield_expires_at', smarmellata.last_hit_at + interval '3 days',
          'jumanji_sbugbata_shield_active', jumanji.sbugbata_shield_until is not null,
          'jumanji_sbugbata_shield_expires_at', jumanji.sbugbata_shield_until,
          'jumanji_smarmellata_shield_active', jumanji.smarmellata_shield_until is not null,
          'jumanji_smarmellata_shield_expires_at', jumanji.smarmellata_shield_until,
          'trollata_shield_active', strumentopoli.trollata_expires_at is not null,
          'trollata_shield_expires_at', strumentopoli.trollata_expires_at,
          'cacca_ad_orologia_shield_active', strumentopoli.cacca_expires_at is not null,
          'cacca_ad_orologia_shield_expires_at', strumentopoli.cacca_expires_at,
          'scaccolata_shield_active', strumentopoli.scaccolata_expires_at is not null,
          'scaccolata_shield_expires_at', strumentopoli.scaccolata_expires_at,
          'shield_count',
            (case when sbugbata.last_hit_at is not null then 1 else 0 end) +
            (case when non_e_dignitoso.activated_at is not null then 1 else 0 end) +
            (case when smarmellata.last_hit_at is not null then 1 else 0 end) +
            (case when jumanji.sbugbata_shield_until is not null then 1 else 0 end) +
            (case when jumanji.smarmellata_shield_until is not null then 1 else 0 end) +
            (case when strumentopoli.trollata_expires_at is not null then 1 else 0 end) +
            (case when strumentopoli.cacca_expires_at is not null then 1 else 0 end) +
            (case when strumentopoli.scaccolata_expires_at is not null then 1 else 0 end)
        ) order by pg_catalog.lower(player.username)
      ),
      '[]'::jsonb
    )
    into v_answers
    from public.profiles player
    left join lateral (
      select pg_catalog.max(effect.created_at) as last_hit_at
      from public.ability_effect_log effect
      where effect.target_user_id = player.id
        and effect.ability_code in ('sbugbata_finale', 'sbugbata_tecnofolle')
        and effect.created_at > pg_catalog.now() - interval '3 days' and effect.shield_invalidated_at is null
    ) sbugbata on true
    left join lateral (
      select pg_catalog.max(protection.activated_at) as activated_at
      from public.user_abilities protection
      where protection.user_id = player.id
        and protection.ability_code = 'non_e_dignitoso'
        and protection.status = 'active'
        and protection.remaining_uses > 0
        and (protection.expires_at is null or protection.expires_at > pg_catalog.now())
    ) non_e_dignitoso on true
    left join lateral (
      select pg_catalog.max(hit.created_at) as last_hit_at
      from private.smarmellata_shield_log hit
      where hit.target_user_id = player.id
        and hit.created_at > pg_catalog.now() - interval '3 days' and hit.shield_invalidated_at is null
    ) smarmellata on true
    left join lateral (
      select
        pg_catalog.max(jp.sbugbata_shield_until) filter (where jp.sbugbata_shield_until > pg_catalog.now()) as sbugbata_shield_until,
        pg_catalog.max(jp.smarmellata_shield_until) filter (where jp.smarmellata_shield_until > pg_catalog.now()) as smarmellata_shield_until
      from public.jumanji_players jp
      join public.jumanji_games game on game.id = jp.game_id and game.status = 'active'
      where jp.user_id = player.id
    ) jumanji on true
    left join lateral (
      select
        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = 'trollata' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as trollata_expires_at,
        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = 'cacca_ad_orologia' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as cacca_expires_at,
        pg_catalog.max(effect.shield_expires_at) filter (where effect.ability_code = 'scaccolata' and effect.shield_expires_at > pg_catalog.now() and effect.shield_invalidated_at is null) as scaccolata_expires_at
      from private.strumentopoli_target_effects effect
      where effect.target_user_id = player.id
    ) strumentopoli on true
    where player.id <> v_user_id
      and not (player.id = any(v_batman_hidden_users))
      and (
        sbugbata.last_hit_at is not null
        or non_e_dignitoso.activated_at is not null
        or smarmellata.last_hit_at is not null
        or jumanji.sbugbata_shield_until is not null
        or jumanji.smarmellata_shield_until is not null
        or strumentopoli.trollata_expires_at is not null
        or strumentopoli.cacca_expires_at is not null
        or strumentopoli.scaccolata_expires_at is not null
      );

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        remaining_uses = 0
    where id = p_inventory_id and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'massimo_boldi',
      'players', v_answers,
      'scanned_at', pg_catalog.now(),
      'message', case
        when pg_catalog.jsonb_array_length(v_answers) = 0 then 'Massimo Boldi attivato: nessun altro Topolone ha scudi attivi.'
        else 'Massimo Boldi attivato: individuati ' || pg_catalog.jsonb_array_length(v_answers) || ' Topoloni con protezioni attive.'
      end
    );

  end if;

  raise exception 'Questo strumento non è ancora configurato.';
end;
$function$
;

CREATE OR REPLACE FUNCTION private.notify_ability_attack(p_target_user_id uuid, p_ability_code text, p_blocked boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_ability_name text;
  v_title text;
  v_body text;
BEGIN
  IF p_target_user_id IS NULL THEN RETURN; END IF;

  v_ability_name := CASE p_ability_code
    WHEN 'macumba' THEN 'Macumba'
    WHEN 'stalking' THEN 'Stalking'
    WHEN 'smarmellata' THEN 'Smarmellata'
    WHEN 'sbugbata_finale' THEN 'Sbugbata finale'
    WHEN 'sbugbata_tecnofolle' THEN 'Sbugbata Tecnofolle'
    WHEN 'trollata' THEN 'Trollata'
    WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
    WHEN 'scaccolata' THEN 'Scaccolata'
    ELSE NULL
  END;
  IF v_ability_name IS NULL THEN RETURN; END IF;

  IF p_blocked THEN
    v_title := 'IL TUO SCUDO HA RESPINTO UN ATTACCO';
    v_body := 'Qualcuno ha tentato di usare ' || v_ability_name ||
      ' contro di te, ma la tua protezione Non è dignitoso ha respinto l’effetto. ' ||
      'Nessun effetto applicato. L’identità resta nell’ombra.';
  ELSE
    v_title := 'QUESTO STRUMENTOPOLO È STATO USATO CONTRO DI TE';
    v_body := CASE p_ability_code
      WHEN 'macumba' THEN
        'Strumento utilizzato: Macumba. Per un mese, nelle Sfide da 90 secondi perdi un punto per ogni risposta; a Tokyo inizi con una vita in meno, a UNO con una carta in più e a Risiko con un rinforzo in meno al primo turno. Ogni penalità trasferisce un punto classifica a chi ha lanciato Macumba. Non cercare il colpevole: l’identità resta nell’ombra.'
      WHEN 'stalking' THEN
        'Strumento utilizzato: Stalking. Qualcuno ha frugato tra le tue previsioni. L’identità resta nell’ombra.'
      WHEN 'smarmellata' THEN
        'Strumento utilizzato: Smarmellata. Una tua puntata è stata annullata e rimborsata; la scommessa resta aperta per gli altri. Chi ha mosso il colpo resta nell’ombra.'
      WHEN 'sbugbata_finale' THEN
        'Strumento utilizzato: Sbugbata finale. I tuoi punti totali sono stati dimezzati. Il mittente resta nell’ombra.'
      WHEN 'sbugbata_tecnofolle' THEN
        'Strumento utilizzato: Sbugbata Tecnofolle. La sua potenza equivale a tre Sbugbate Finali e può azzerare tutta l’Aura disponibile. Il mittente resta nell’ombra.'
      WHEN 'trollata' THEN
        'Strumento utilizzato: Trollata. Per 24 ore, ogni 3 Aura che perdi o spendi dal portafoglio fanno guadagnare 1 punto Aura a chi ti ha colpito. Le frazioni si accumulano. L’identità resta nell’ombra.'
      WHEN 'cacca_ad_orologia' THEN
        'Strumento utilizzato: Cacca ad orologeria. Il timer parte quando apri la prima bustina: da quel momento, per 60 minuti, ogni carta di ogni bustina ha l’80% di probabilità di essere Indegna. Puoi ottenere copie illimitate, anche più Indegne nella stessa bustina. L’identità resta nell’ombra.'
      WHEN 'scaccolata' THEN
        'Strumento utilizzato: Scaccolata. Per 24 ore puoi bruciare soltanto carte Dignitose e Non Dignitose. L’identità resta nell’ombra.'
      ELSE
        'Strumento utilizzato: ' || v_ability_name || '. L’identità resta nell’ombra.'
    END;
  END IF;

  INSERT INTO public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id, created_at
  )
  VALUES (
    p_target_user_id, 'ability_attack', v_title, v_body,
    'ability_attack', pg_catalog.gen_random_uuid(), pg_catalog.clock_timestamp()
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION private.execute_enemy_bot_strumentopoli(p_bot_id uuid, p_target_user_id uuid, p_ability_code text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_effect_activated_at timestamptz;
  v_shield_expires_at timestamptz;
  v_effect_expires_at timestamptz;
  v_event jsonb;
BEGIN
  IF p_ability_code IS NULL
     OR p_ability_code NOT IN ('trollata', 'cacca_ad_orologia', 'scaccolata')
     OR p_target_user_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL THEN
    RAISE EXCEPTION 'Parametri dello Strumentopoli bot non validi.';
  END IF;

  SELECT * INTO v_bot
  FROM public.enemy_bot_profiles
  WHERE id = p_bot_id
  FOR UPDATE;

  IF NOT FOUND OR v_bot.status <> 'active' THEN
    RETURN pg_catalog.jsonb_build_object('activated', false, 'reason', 'bot_not_active');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  SELECT p.username INTO v_target_name
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Topolone bersaglio non trovato.';
  END IF;

  IF NOT private.enemy_bot_sabotage_available(p_target_user_id) THEN
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'reason', 'target_sabotage_cooldown'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.strumentopoli_target_effects shield
    WHERE shield.target_user_id = p_target_user_id
      AND shield.ability_code = p_ability_code
      AND shield.shield_expires_at > pg_catalog.now()
      AND shield.shield_invalidated_at IS NULL
  ) THEN
    IF p_ability_code <> 'cacca_ad_orologia' THEN
      INSERT INTO public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      VALUES (
        p_target_user_id,
        'ability_attack',
        'SCUDO AUTOMATICO: ATTACCO RESPINTO',
        'Il tuo scudo automatico di 72 ore contro ' ||
          CASE p_ability_code
            WHEN 'trollata' THEN 'Trollata'
            WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
            ELSE 'Scaccolata'
          END ||
          ' ha respinto un nuovo attacco. La protezione resta attiva.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'blocked', true,
      'reason', 'same_ability_shield'
    );
  END IF;

  IF private.consume_non_e_dignitoso(p_target_user_id) THEN
    IF p_ability_code <> 'cacca_ad_orologia' THEN
      PERFORM private.notify_ability_attack(p_target_user_id, p_ability_code, true);
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'blocked', true,
      'reason', 'non_e_dignitoso'
    );
  END IF;

  v_event := private.enemy_bot_record_sabotage_success(
    p_bot_id, p_target_user_id, p_ability_code, 0, p_idempotency_key, NULL
  );
  IF COALESCE((v_event ->> 'success')::boolean, false) IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'reason', COALESCE(v_event ->> 'reason', 'sabotage_not_recorded')
    );
  END IF;

  -- Cacca waits for the target's first pack; that opening starts the one-hour window.
  v_effect_activated_at := pg_catalog.clock_timestamp();
  IF p_ability_code = 'cacca_ad_orologia' THEN
    UPDATE private.strumentopoli_target_effects
    SET effect_expires_at = v_effect_activated_at
    WHERE target_user_id = p_target_user_id
      AND ability_code = 'cacca_ad_orologia'
      AND effect_expires_at = 'infinity'::timestamptz
      AND effect_consumed_at IS NULL
      AND shield_invalidated_at IS NULL;
  END IF;
  v_effect_expires_at := CASE
    WHEN p_ability_code = 'cacca_ad_orologia'
      THEN 'infinity'::timestamptz
    ELSE v_effect_activated_at + interval '24 hours'
  END;
  v_shield_expires_at := v_effect_activated_at + interval '72 hours';

  INSERT INTO private.strumentopoli_target_effects(
    source_user_id, source_bot_id, target_user_id, ability_instance_id,
    ability_code, started_at, effect_expires_at, shield_expires_at
  )
  VALUES (
    NULL, p_bot_id, p_target_user_id, NULL,
    p_ability_code, v_effect_activated_at, v_effect_expires_at, v_shield_expires_at
  );

  -- Notify only after the active effect row exists.
  PERFORM private.notify_ability_attack(p_target_user_id, p_ability_code, false);

  RETURN pg_catalog.jsonb_build_object(
    'activated', true,
    'ability', p_ability_code,
    'target_username', v_target_name,
    'started_at', v_effect_activated_at,
    'effect_expires_at', CASE WHEN p_ability_code = 'cacca_ad_orologia' THEN NULL ELSE v_effect_expires_at END,
    'shield_expires_at', v_shield_expires_at,
    'points_awarded_on_activation', 30
  );
END;
$function$
;

UPDATE public.ability_catalog
   SET description = 'Scegli un altro Topolone. Quando apre la prima bustina dopo l’attivazione, parte una finestra di 60 minuti: ogni carta di ogni bustina aperta durante quell’ora ha l’80% di probabilità di essere Indegna. Nessun limite di copie, nemmeno più Indegne nella stessa bustina. Chi subisce l’effetto ottiene uno scudo automatico di 72 ore contro una nuova Cacca ad orologeria.'
   WHERE code = 'cacca_ad_orologia';

UPDATE private.strumentopoli_target_effects
   SET effect_expires_at = 'infinity'::timestamptz
   WHERE ability_code = 'cacca_ad_orologia'
     AND effect_expires_at > pg_catalog.now()
     AND effect_consumed_at IS NULL
     AND shield_invalidated_at IS NULL;