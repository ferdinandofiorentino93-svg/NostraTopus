CREATE TABLE IF NOT EXISTS private.collectible_special_pull_counters (
  card_id uuid PRIMARY KEY
    REFERENCES public.collectible_cards(id) ON DELETE CASCADE,
  pull_count integer NOT NULL DEFAULT 0
    CHECK (pull_count >= 0 AND pull_count <= 6),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

COMMENT ON TABLE private.collectible_special_pull_counters IS
  'Cumulative lifetime count of real pack pulls for each Special card. The cap is six per card; preview openings do not increment it.';

REVOKE ALL ON TABLE private.collectible_special_pull_counters
  FROM PUBLIC, anon, authenticated;

INSERT INTO private.collectible_special_pull_counters (card_id, pull_count, updated_at)
SELECT c.id,
       LEAST(6, COALESCE(SUM(uc.quantity), 0))::integer,
       pg_catalog.now()
FROM public.collectible_cards c
LEFT JOIN public.user_collectible_cards uc ON uc.card_id = c.id
WHERE c.rarity_key = 'special'
GROUP BY c.id
ON CONFLICT (card_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate(
  p_allow_forbidden boolean,
  p_allow_indegna boolean
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
BEGIN
  IF v_roll < 0.00000016061299426902318 THEN
    IF p_allow_forbidden AND auth.uid() IS NOT NULL THEN
      -- Serialize the unique claim across simultaneous pack openings.
      PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 91);

      IF NOT EXISTS (
        SELECT 1 FROM public.collectible_forbidden_claim claim
      ) THEN
        SELECT c.id
          INTO v_card_id
        FROM public.collectible_cards c
        WHERE c.public_number = 91
          AND c.rarity_key = 'forbidden'
          AND c.storage_path IS NOT NULL
          AND pg_catalog.btrim(c.storage_path) <> ''
        ORDER BY pg_catalog.random()
        LIMIT 1;

        IF v_card_id IS NOT NULL THEN
          INSERT INTO public.collectible_forbidden_claim (
            singleton, card_id, claimed_by, claimed_at
          )
          VALUES (true, v_card_id, auth.uid(), pg_catalog.now())
          ON CONFLICT (singleton) DO NOTHING;

          IF FOUND THEN
            RETURN v_card_id;
          END IF;
        END IF;
      END IF;
    END IF;

    -- If Forbidden is disabled, missing, or already claimed, keep the
    -- rarity mass in the common fallback tier.
    v_selected_rarity := 'non-dignitosa';
  ELSIF v_roll < 0.05000016061299426902318 THEN
    v_selected_rarity := 'omega';
  ELSIF v_roll < 1.55000016061299426902318 THEN
    v_selected_rarity := 'profetica';
  ELSIF v_roll < 3.05000016061299426902318 THEN
    v_selected_rarity := 'special';
  ELSIF v_roll < 7.42500016061299426902318 THEN
    v_selected_rarity := 'cmp';
  ELSIF v_roll < 24.05000016061299426902318 THEN
    v_selected_rarity := 'dignitosa';
  ELSIF v_roll < 53.99999516061299426902318 THEN
    v_selected_rarity := 'non-dignitosa';
  ELSIF p_allow_indegna THEN
    v_selected_rarity := 'indegna';
  ELSE
    v_selected_rarity := 'non-dignitosa';
  END IF;

  -- Real pack openings pass p_allow_forbidden = true; the admin/test
  -- preview passes false. Keep Special pulls serialized across users so
  -- simultaneous openings cannot exceed the six-copy lifetime cap.
  IF v_selected_rarity = 'special' AND p_allow_forbidden THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 6);
  END IF;

  SELECT c.id
    INTO v_card_id
  FROM public.collectible_cards c
  LEFT JOIN private.collectible_special_pull_counters counter
    ON counter.card_id = c.id
  WHERE c.rarity_key = v_selected_rarity
    AND c.storage_path IS NOT NULL
    AND pg_catalog.btrim(c.storage_path) <> ''
    AND (
      v_selected_rarity <> 'special'
      OR COALESCE(counter.pull_count, 0) < 6
    )
  ORDER BY pg_catalog.random()
  LIMIT 1;

  IF v_card_id IS NOT NULL THEN
    IF v_selected_rarity = 'special' AND p_allow_forbidden THEN
      -- Reserve the pull inside this same pack transaction. The count is
      -- lifetime-based, so trading or burning a copy never reopens its slot.
      INSERT INTO private.collectible_special_pull_counters (
        card_id, pull_count, updated_at
      )
      VALUES (v_card_id, 1, pg_catalog.now())
      ON CONFLICT (card_id)
      DO UPDATE SET
        pull_count = private.collectible_special_pull_counters.pull_count + 1,
        updated_at = pg_catalog.now()
      WHERE private.collectible_special_pull_counters.pull_count < 6;

      IF NOT FOUND THEN
        v_card_id := NULL;
      END IF;
    END IF;

    IF v_card_id IS NOT NULL THEN
      RETURN v_card_id;
    END IF;
  END IF;

  -- Once all copies of a specific Special are gone, its 1.5% allocation
  -- returns to Indegna (or Non Dignitosa after the per-pack Indegna cap).
  IF v_selected_rarity = 'special' THEN
    v_selected_rarity := CASE
      WHEN p_allow_indegna THEN 'indegna'
      ELSE 'non-dignitosa'
    END;

    SELECT c.id
      INTO v_card_id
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
    SELECT c.id
      INTO v_card_id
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
$function$;
