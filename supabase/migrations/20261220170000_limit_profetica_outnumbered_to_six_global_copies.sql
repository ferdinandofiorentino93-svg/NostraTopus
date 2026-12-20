-- Give every Profetica outnumbered card a global lifetime supply of six copies.
-- Numbered Profetiche and all Omega cards remain unlimited.
-- Trial previews can show an available copy but never consume the global supply.

CREATE TABLE IF NOT EXISTS private.collectible_profetica_outnumbered_pull_counters (
  card_id uuid PRIMARY KEY REFERENCES public.collectible_cards(id) ON DELETE CASCADE,
  pull_count smallint NOT NULL DEFAULT 0 CHECK (pull_count BETWEEN 0 AND 6),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE private.collectible_profetica_outnumbered_pull_counters
  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.collectible_profetica_outnumbered_pull_counters
  FROM PUBLIC, anon, authenticated;

-- Preserve currently held copies, if any, as already issued copies.
INSERT INTO private.collectible_profetica_outnumbered_pull_counters (
  card_id, pull_count, updated_at
)
SELECT
  c.id,
  LEAST(COALESCE(SUM(u.quantity), 0), 6)::smallint,
  pg_catalog.now()
FROM public.collectible_cards c
LEFT JOIN public.user_collectible_cards u ON u.card_id = c.id
WHERE c.rarity_key = 'profetica'
  AND c.public_number IS NULL
GROUP BY c.id
HAVING COALESCE(SUM(u.quantity), 0) > 0
ON CONFLICT (card_id) DO NOTHING;

DO $migration$
DECLARE
  v_def text;
  v_primary_old text := $primary_old$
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
$primary_old$;
  v_primary_new text := $primary_new$
  -- Serialize Profetica outnumbered draws across all players. The lock is
  -- transaction-scoped, so the count and the selected card stay atomic.
  IF v_selected_rarity = 'profetica' THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 7);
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
      OR COALESCE(profetica_counter.pull_count, 0) < 6
    )
  ORDER BY pg_catalog.random()
  LIMIT 1;

  -- Only official openings issue a copy. Test previews pass
  -- p_allow_forbidden = false and therefore do not consume stock.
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
    WHERE private.collectible_profetica_outnumbered_pull_counters.pull_count < 6;

    IF NOT FOUND THEN
      v_card_id := NULL;
    END IF;
  END IF;
$primary_new$;
  v_fallback_old text := $fallback_old$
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
$fallback_old$;
  v_fallback_new text := $fallback_new$
  FOREACH v_fallback_rarity IN ARRAY v_fallback_rarities LOOP
    IF v_fallback_rarity = 'profetica' THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 7);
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
        OR COALESCE(profetica_counter.pull_count, 0) < 6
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
        WHERE private.collectible_profetica_outnumbered_pull_counters.pull_count < 6;

        IF FOUND THEN
          RETURN v_card_id;
        END IF;
      ELSE
        RETURN v_card_id;
      END IF;
    END IF;
  END LOOP;
$fallback_new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.draw_collectible_card_by_pull_rate(boolean,boolean,boolean)'::pg_catalog.regprocedure
  )
  INTO v_def;

  IF pg_catalog.strpos(v_def, v_primary_old) = 0 THEN
    RAISE EXCEPTION 'Could not find the expected primary collectible draw block; migration stopped.';
  END IF;

  IF pg_catalog.strpos(v_def, v_fallback_old) = 0 THEN
    RAISE EXCEPTION 'Could not find the expected fallback collectible draw block; migration stopped.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_primary_old, v_primary_new);
  v_def := pg_catalog.replace(v_def, v_fallback_old, v_fallback_new);

  EXECUTE v_def;
END;
$migration$;
