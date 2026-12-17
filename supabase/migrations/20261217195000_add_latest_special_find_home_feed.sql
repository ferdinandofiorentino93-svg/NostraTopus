-- Public single-row feed for the most recent genuine Special pull.
-- The event is written only from the server-side pack draw function,
-- never from inventory transfers, admin previews, or seeded admin copies.

CREATE TABLE IF NOT EXISTS public.latest_special_find (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  username text NOT NULL,
  card_name text NOT NULL,
  storage_path text NOT NULL,
  found_at timestamptz NOT NULL
);

ALTER TABLE public.latest_special_find ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.latest_special_find FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.latest_special_find TO authenticated;

DROP POLICY IF EXISTS "Authenticated users can view latest Special find"
  ON public.latest_special_find;
CREATE POLICY "Authenticated users can view latest Special find"
  ON public.latest_special_find
  FOR SELECT
  TO authenticated
  USING (true);

COMMENT ON TABLE public.latest_special_find IS
  'Single public-facing latest actual Special pack pull. Updated only by the server-side draw function.';

-- Backfill the current latest real Special based on the private cooldown ledger
-- and the exact last-obtained timestamp, excluding admin-reserved copies.
INSERT INTO public.latest_special_find (
  singleton, username, card_name, storage_path, found_at
)
SELECT
  true,
  p.username,
  c.name,
  c.storage_path,
  cooldown.last_special_at
FROM private.collectible_special_user_cooldowns cooldown
JOIN public.profiles p
  ON p.id = cooldown.user_id
 AND p.role <> 'admin'
JOIN public.user_collectible_cards owned
  ON owned.user_id = cooldown.user_id
 AND owned.last_obtained_at = cooldown.last_special_at
JOIN public.collectible_cards c
  ON c.id = owned.card_id
 AND c.rarity_key = 'special'
WHERE c.storage_path IS NOT NULL
  AND pg_catalog.btrim(c.storage_path) <> ''
ORDER BY cooldown.last_special_at DESC
LIMIT 1
ON CONFLICT (singleton) DO UPDATE
SET username = EXCLUDED.username,
    card_name = EXCLUDED.card_name,
    storage_path = EXCLUDED.storage_path,
    found_at = EXCLUDED.found_at;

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
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_cooldown_active boolean := false;
BEGIN
  IF v_roll < 0.00000016061299426902318 THEN
    IF p_allow_forbidden AND v_user_id IS NOT NULL THEN
      PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 91);

      IF NOT EXISTS (
        SELECT 1 FROM public.collectible_forbidden_claim claim
      ) THEN
        SELECT c.id INTO v_card_id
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
          VALUES (true, v_card_id, v_user_id, pg_catalog.now())
          ON CONFLICT (singleton) DO NOTHING;

          IF FOUND THEN
            RETURN v_card_id;
          END IF;
        END IF;
      END IF;
    END IF;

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
$function$;

-- Realtime lets every open home refresh immediately after an actual pull.
DO $publication$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'latest_special_find'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.latest_special_find;
  END IF;
END;
$publication$;
