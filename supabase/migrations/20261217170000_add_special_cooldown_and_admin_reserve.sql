CREATE TABLE IF NOT EXISTS private.collectible_special_user_cooldowns (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_special_at timestamptz NOT NULL,
  cooldown_until timestamptz NOT NULL,
  CONSTRAINT collectible_special_user_cooldowns_time_check
    CHECK (cooldown_until > last_special_at)
);

CREATE INDEX IF NOT EXISTS collectible_special_user_cooldowns_until_idx
  ON private.collectible_special_user_cooldowns (cooldown_until);

REVOKE ALL ON TABLE private.collectible_special_user_cooldowns FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE private.collectible_special_user_cooldowns IS
  'One-hour per-player cooldown after an actual Special pack pull. Admin accounts are excluded from Special pack pulls.';

-- Carry forward any Special found during the previous hour.
INSERT INTO private.collectible_special_user_cooldowns (
  user_id, last_special_at, cooldown_until
)
SELECT
  u.user_id,
  max(u.last_obtained_at),
  max(u.last_obtained_at) + interval '1 hour'
FROM public.user_collectible_cards u
JOIN public.collectible_cards c ON c.id = u.card_id
JOIN public.profiles p ON p.id = u.user_id
WHERE c.rarity_key = 'special'
  AND u.quantity > 0
  AND u.last_obtained_at IS NOT NULL
  AND u.last_obtained_at > pg_catalog.now() - interval '1 hour'
  AND p.role <> 'admin'
GROUP BY u.user_id
ON CONFLICT (user_id) DO UPDATE
SET last_special_at = greatest(
      private.collectible_special_user_cooldowns.last_special_at,
      EXCLUDED.last_special_at
    ),
    cooldown_until = greatest(
      private.collectible_special_user_cooldowns.cooldown_until,
      EXCLUDED.cooldown_until
    );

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

-- Admin copies are for viewing only and do not consume Special lifetime pulls.
INSERT INTO public.user_collectible_cards (
  user_id, card_id, quantity, first_obtained_at, last_obtained_at
)
SELECT p.id, c.id, 1, pg_catalog.now(), pg_catalog.now()
FROM public.profiles p
CROSS JOIN public.collectible_cards c
WHERE p.role = 'admin'
  AND c.rarity_key = 'special'
  AND c.storage_path IS NOT NULL
  AND pg_catalog.btrim(c.storage_path) <> ''
ON CONFLICT (user_id, card_id)
DO UPDATE SET
  quantity = greatest(public.user_collectible_cards.quantity, EXCLUDED.quantity);

-- In-app and web-push announcement to all registered accounts.
WITH announcement AS (SELECT gen_random_uuid() AS id)
INSERT INTO public.user_notifications (
  user_id, notification_type, title, body, reference_type, reference_id
)
SELECT
  p.id,
  'account_notice',
  'Nuove regole per le carte Special',
  'Dopo aver trovato una carta Special, ogni giocatore deve attendere un''ora prima di poterne trovare un''altra. Il cooldown vale per tutti. L''account amministratore è escluso dalle estrazioni Special per lasciare queste carte a disposizione degli altri giocatori.',
  'account_notice',
  announcement.id
FROM public.profiles p
CROSS JOIN announcement;
