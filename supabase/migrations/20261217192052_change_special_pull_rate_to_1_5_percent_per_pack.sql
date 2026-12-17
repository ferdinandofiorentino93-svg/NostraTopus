-- Change Special chance from 1.5% per card to 1.5% per five-card pack.
-- The pack opener rolls once, selects one card slot, and only that slot can
-- resolve as Special. Other card rarities retain their previous relative odds.
CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean, p_allow_indegna boolean, p_force_special boolean)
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

    IF v_is_admin OR v_cooldown_active THEN
      v_selected_rarity := CASE
        WHEN p_allow_indegna THEN 'indegna'
        ELSE 'non-dignitosa'
      END;
    ELSE
      PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 6);
    END IF;
  END IF;

  SELECT c.id INTO v_card_id
  FROM public.collectible_cards c
  LEFT JOIN private.collectible_special_pull_counters counter
    ON counter.card_id = c.id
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
  ORDER BY pg_catalog.random()
  LIMIT 1;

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
    SELECT c.id INTO v_card_id
    FROM public.collectible_cards c
    WHERE c.rarity_key = v_fallback_rarity
      AND c.storage_path IS NOT NULL
      AND pg_catalog.btrim(c.storage_path) <> ''
    ORDER BY pg_catalog.random()
    LIMIT 1;

    IF v_card_id IS NOT NULL THEN
      RETURN v_card_id;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Per aprire una bustina serve almeno una carta con illustrazione caricata.'
    USING errcode = 'P0001';
END;
$function$
;
CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean, p_allow_indegna boolean)
 RETURNS uuid
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT public.draw_collectible_card_by_pull_rate(p_allow_forbidden,p_allow_indegna,false);
$function$
;
CREATE OR REPLACE FUNCTION public.open_collectible_pack()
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
  v_iteration integer;
  v_special_slot integer := NULL;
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

  if exists (
    select 1 from private.collectible_pack_action_blocks b
    where b.user_id = v_user_id
      and b.action_key = 'collectible_pack_open'
      and b.blocked_until > pg_catalog.now()
  ) then
    raise exception 'Al momento non puoi aprire bustine. Riprova più tardi.'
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

  -- One 1.5% Special roll per five-card pack, never once per card.
  -- If it succeeds, choose exactly one of the five card positions.
  IF NOT v_is_admin AND pg_catalog.random() < 0.015 THEN
    v_special_slot := 1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
  END IF;

  -- The five-card draw is part of the same transaction. If a draw fails,
  -- the free counter, Aura debit, sales counter and Bingo credit all roll back.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(
      true, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)
    );
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = 'indegna' then
      v_indegna_drawn := true;
    end if;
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

  if v_is_free then
    select coalesce(w.balance, 0)
      into v_wallet_balance
    from public.bet_wallets w
    where w.user_id = v_user_id;
  end if;
  v_low_balance_bonus := v_wallet_balance < 60;
  v_free_limit := case when v_low_balance_bonus then 10 else 5 end;

  return pg_catalog.jsonb_build_object(
    'cards', v_pack,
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
    'low_balance_bonus_active', v_low_balance_bonus,
    'low_balance_threshold', 60,
    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),
    'inflation_threshold_aura', 90,
    'paid_packs_sold', v_paid_packs_sold,
    'base_price', v_base_price,
    'current_price', v_next_pack_price,
    'recent_paid_packs_7d', v_recent_paid_packs,
    'demand_window_days', 7,
    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,
    'max_price', 50,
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
CREATE OR REPLACE FUNCTION public.open_collectible_pack_preview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean;
  v_used integer := 0;
  v_remaining integer;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;
  v_iteration integer;
  v_special_slot integer := NULL;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina di prova.'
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
    raise exception 'Al momento non puoi aprire bustine. Riprova più tardi.'
      using errcode = 'P0001';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  if not exists (
    select 1 from public.collectible_cards c
    where c.rarity_key in ('indegna', 'non-dignitosa')
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
  ) then
    raise exception 'Per provare lo sbusto serve almeno una carta Indegna o Non Dignitosa con immagine.'
      using errcode = 'P0001';
  end if;

  if not v_is_admin then
    insert into public.collectible_pack_test_usage (user_id, openings, updated_at)
    values (v_user_id, 1, now())
    on conflict (user_id) do update
      set openings = public.collectible_pack_test_usage.openings + 1,
          updated_at = now()
      where public.collectible_pack_test_usage.openings < 3
    returning openings into v_used;

    if not found then
      select coalesce(u.openings, 0)
        into v_used
      from public.collectible_pack_test_usage u
      where u.user_id = v_user_id;
      raise exception 'Hai esaurito le 3 sbustate di prova disponibili.'
        using errcode = 'P0001';
    end if;

    v_remaining := greatest(0, 3 - v_used);
  end if;

  -- Preview uses the same 1.5% pack-level Special chance, but does not
  -- write pull counters, cooldowns, home feed or leaderboard records.
  IF pg_catalog.random() < 0.015 THEN
    v_special_slot := 1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
  END IF;

  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(
      false, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)
    );
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = 'indegna' then
      v_indegna_drawn := true;
    end if;
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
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

  return jsonb_build_object(
    'cards', v_pack,
    'is_admin', v_is_admin,
    'limit', 3,
    'used', case when v_is_admin then 0 else v_used end,
    'remaining', case when v_is_admin then null else v_remaining end,
    'test_mode', true
  );
end;
$function$
;
REVOKE ALL ON FUNCTION public.draw_collectible_card_by_pull_rate(boolean, boolean, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.draw_collectible_card_by_pull_rate(boolean, boolean, boolean)
  TO service_role;
