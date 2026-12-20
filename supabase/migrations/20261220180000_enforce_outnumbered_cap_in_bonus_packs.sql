-- Enforce the global six-copy cap for Profetica outnumbered cards
-- in every official pack-issuing route, including CMP+/Soffocotto bonus packs
-- and the Wheel's Soffocotto reward. Omega remains unlimited.

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- CMP+ and Soffocotto bonus credits are opened through this separate
  -- path rather than public.open_collectible_pack(). Share the same advisory
  -- lock used by normal pulls so simultaneous pack types cannot overshoot six.
  SELECT pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_21008()'::pg_catalog.regprocedure
  ) INTO v_def;

  v_old := $old$
    if v_bonus_pack_type = 'soffocotto' then
      v_allowed_rarities := array['cmp', 'profetica'];
    else
      v_allowed_rarities := array['cmp', 'profetica', 'omega'];
    end if;

    for v_iteration in 1..5 loop
$old$;
  v_new := $new$
    if v_bonus_pack_type = 'soffocotto' then
      v_allowed_rarities := array['cmp', 'profetica'];
    else
      v_allowed_rarities := array['cmp', 'profetica', 'omega'];
    end if;

    PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 7);

    for v_iteration in 1..5 loop
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the CMP+/Soffocotto bonus-pack draw loop.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
      select c.id
        into v_card_id
      from public.collectible_cards c
      where c.rarity_key = v_card_rarity
        and c.storage_path is not null
        and pg_catalog.btrim(c.storage_path) <> ''
      order by pg_catalog.random()
      limit 1;
$old$;
  v_new := $new$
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
          or coalesce(profetica_counter.pull_count, 0) < 6
        )
      order by pg_catalog.random()
      limit 1;
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the bonus-pack primary card selection.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
        select c.id, c.rarity_key
          into v_card_id, v_card_rarity
        from public.collectible_cards c
        where c.rarity_key = any(v_allowed_rarities)
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;
$old$;
  v_new := $new$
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
            or coalesce(profetica_counter.pull_count, 0) < 6
          )
        order by pg_catalog.random()
        limit 1;
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the bonus-pack fallback card selection.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
      if v_card_id is null then
        raise exception 'Pool di carte disponibili per questa bustina non disponibile.'
          using errcode = 'P0001';
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
$old$;
  v_new := $new$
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
        where private.collectible_profetica_outnumbered_pull_counters.pull_count < 6;

        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the bonus-pack card issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  EXECUTE v_def;

  -- The Wheel's Soffocotto prize is also a five-card Profetica/CMP pack,
  -- so it must consume the same global Profetica outnumbered supply.
  SELECT pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  ) INTO v_def;

  v_old := $old$
    -- Soffocotto: five cards drawn only from CMP and Profetica.
    -- Keep their ordinary pull-rate ratio, normalized within this restricted pack.
    for v_iteration in 1..5 loop
$old$;
  v_new := $new$
    -- Soffocotto: five cards drawn only from CMP and Profetica.
    -- Keep their ordinary pull-rate ratio, normalized within this restricted pack.
    PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 7);

    for v_iteration in 1..5 loop
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the Wheel Soffocotto draw loop.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
      select c.id
        into v_card_id
      from public.collectible_cards c
      where c.rarity_key = v_card_rarity
        and c.storage_path is not null
        and pg_catalog.btrim(c.storage_path) <> ''
      order by random()
      limit 1;
$old$;
  v_new := $new$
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
          or coalesce(profetica_counter.pull_count, 0) < 6
        )
      order by random()
      limit 1;
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the Wheel Soffocotto card selection.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
      if v_card_id is null then
        raise exception 'Non ci sono abbastanza carte CMP/Profetiche illustrate per preparare il Soffocotto.';
      end if;

      v_drawn_ids := array_append(v_drawn_ids, v_card_id);
$old$;
  v_new := $new$
      if v_card_id is null then
        raise exception 'Non ci sono abbastanza carte CMP/Profetiche illustrate per preparare il Soffocotto.';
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
        where private.collectible_profetica_outnumbered_pull_counters.pull_count < 6;

        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;
      end if;

      v_drawn_ids := array_append(v_drawn_ids, v_card_id);
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the Wheel Soffocotto issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  EXECUTE v_def;
END;
$migration$;
