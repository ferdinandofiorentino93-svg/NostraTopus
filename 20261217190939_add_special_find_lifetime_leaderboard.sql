-- Lifetime Special-finds leaderboard. Counts actual pack pulls, not current
-- inventory quantity after the initial verified backfill.
CREATE TABLE IF NOT EXISTS public.special_find_leaderboard (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  username text NOT NULL,
  total_found integer NOT NULL DEFAULT 0 CHECK (total_found >= 0),
  last_found_at timestamptz
);

ALTER TABLE public.special_find_leaderboard ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.special_find_leaderboard FROM PUBLIC, anon, authenticated;
GRANT SELECT (username, total_found, last_found_at)
  ON TABLE public.special_find_leaderboard TO authenticated;

DROP POLICY IF EXISTS "Authenticated users can view Special find leaderboard"
  ON public.special_find_leaderboard;
CREATE POLICY "Authenticated users can view Special find leaderboard"
  ON public.special_find_leaderboard
  FOR SELECT
  TO authenticated
  USING (true);

COMMENT ON TABLE public.special_find_leaderboard IS
  'Lifetime Special pack pulls per non-admin player. Counts are changed only by the server-side real pack draw function.';

-- Backfill from existing actual player Special copies. At deployment, the sum
-- matches the global real-pull counters (5); admin reserve copies are excluded.
INSERT INTO public.special_find_leaderboard (
  user_id, username, total_found, last_found_at
)
SELECT
  p.id,
  p.username,
  COALESCE(SUM(uc.quantity) FILTER (WHERE c.rarity_key = 'special'), 0)::integer,
  MAX(uc.last_obtained_at) FILTER (WHERE c.rarity_key = 'special')
FROM public.profiles p
LEFT JOIN public.user_collectible_cards uc ON uc.user_id = p.id
LEFT JOIN public.collectible_cards c
  ON c.id = uc.card_id
 AND c.rarity_key = 'special'
WHERE p.role <> 'admin'
GROUP BY p.id, p.username
ON CONFLICT (user_id) DO UPDATE
SET username = EXCLUDED.username,
    total_found = GREATEST(
      public.special_find_leaderboard.total_found,
      EXCLUDED.total_found
    ),
    last_found_at = COALESCE(
      public.special_find_leaderboard.last_found_at,
      EXCLUDED.last_found_at
    );

-- Automatically add new players (zero count) and keep their visible username
-- synchronized. Admins stay out of the public leaderboard.
CREATE OR REPLACE FUNCTION public.sync_special_find_leaderboard_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.role = 'admin' THEN
    DELETE FROM public.special_find_leaderboard
    WHERE user_id = NEW.id;
  ELSE
    INSERT INTO public.special_find_leaderboard (
      user_id, username, total_found, last_found_at
    )
    VALUES (NEW.id, NEW.username, 0, NULL)
    ON CONFLICT (user_id)
    DO UPDATE SET username = EXCLUDED.username;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_special_find_leaderboard_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_special_find_leaderboard_profile
  ON public.profiles;
CREATE TRIGGER sync_special_find_leaderboard_profile
AFTER INSERT OR UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.sync_special_find_leaderboard_profile();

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

        -- Maintain a lifetime count for each player, independent of trades or burns.
        INSERT INTO public.special_find_leaderboard (
          user_id, username, total_found, last_found_at
        )
        SELECT
          p.id,
          p.username,
          1,
          pg_catalog.now()
        FROM public.profiles p
        WHERE p.id = v_user_id
          AND p.role <> 'admin'
        ON CONFLICT (user_id)
        DO UPDATE SET
          username = EXCLUDED.username,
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
$function$;DO $publication$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'special_find_leaderboard'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.special_find_leaderboard;
  END IF;
END;
$publication$;
