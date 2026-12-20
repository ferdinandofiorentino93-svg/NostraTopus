-- Notify all other players when a Profetica outnumbered copy is pulled.
-- The event ledger makes both live notifications and the historical backfill idempotent.

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_notification_type_check;
ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_notification_type_check
  CHECK (notification_type = ANY (ARRAY[
    'new_bet'::text,
    'new_prediction'::text,
    'ability_attack'::text,
    'wheel_reward'::text,
    'challenge'::text,
    'bingo_result'::text,
    'account_notice'::text,
    'profetica_outnumbered_find'::text
  ]));

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_reference_type_check;
ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_reference_type_check
  CHECK (reference_type = ANY (ARRAY[
    'bet'::text,
    'prediction'::text,
    'ability_attack'::text,
    'wheel'::text,
    'challenge'::text,
    'bingo'::text,
    'account_notice'::text,
    'profetica_outnumbered_find'::text
  ]));

CREATE TABLE IF NOT EXISTS private.collectible_profetica_outnumbered_find_events (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  card_id uuid NOT NULL REFERENCES public.collectible_cards(id) ON DELETE CASCADE,
  finder_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  pull_number smallint NOT NULL CHECK (pull_number BETWEEN 1 AND 6),
  copies_remaining smallint NOT NULL CHECK (copies_remaining BETWEEN 0 AND 5),
  found_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT collectible_profetica_outnumbered_find_events_card_pull_key
    UNIQUE (card_id, pull_number)
);

ALTER TABLE private.collectible_profetica_outnumbered_find_events
  ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.collectible_profetica_outnumbered_find_events
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.notify_profetica_outnumbered_find(
  p_card_id uuid,
  p_finder_user_id uuid,
  p_pull_number smallint DEFAULT NULL,
  p_found_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_card_name text;
  v_finder_name text;
  v_pull_number smallint;
  v_copies_remaining smallint;
  v_event_id uuid;
BEGIN
  IF p_card_id IS NULL OR p_finder_user_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT c.name
    INTO v_card_name
  FROM public.collectible_cards c
  WHERE c.id = p_card_id
    AND c.rarity_key = 'profetica'
    AND c.public_number IS NULL;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF p_pull_number IS NULL THEN
    SELECT counter.pull_count
      INTO v_pull_number
    FROM private.collectible_profetica_outnumbered_pull_counters counter
    WHERE counter.card_id = p_card_id;
  ELSE
    v_pull_number := p_pull_number;
  END IF;

  IF v_pull_number IS NULL OR v_pull_number < 1 OR v_pull_number > 6 THEN
    RETURN NULL;
  END IF;

  v_copies_remaining := (6 - v_pull_number)::smallint;

  -- One event per global copy number prevents duplicate announcements if a
  -- caller retries or more than one issuance path reaches the helper.
  INSERT INTO private.collectible_profetica_outnumbered_find_events (
    card_id,
    finder_user_id,
    pull_number,
    copies_remaining,
    found_at
  )
  VALUES (
    p_card_id,
    p_finder_user_id,
    v_pull_number,
    v_copies_remaining,
    COALESCE(p_found_at, pg_catalog.now())
  )
  ON CONFLICT (card_id, pull_number) DO NOTHING
  RETURNING id INTO v_event_id;

  IF v_event_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(
    NULLIF(pg_catalog.btrim(p.username), ''),
    NULLIF(pg_catalog.btrim(p.display_name), ''),
    'Un Topolone'
  )
    INTO v_finder_name
  FROM public.profiles p
  WHERE p.id = p_finder_user_id;

  IF NOT FOUND THEN
    RETURN v_event_id;
  END IF;

  INSERT INTO public.user_notifications (
    user_id,
    notification_type,
    title,
    body,
    reference_type,
    reference_id
  )
  SELECT
    recipient.id,
    'profetica_outnumbered_find',
    'È stata trovata una Profetica outnumbered!',
    v_finder_name
      || ' ha trovato la Profetica outnumbered «'
      || v_card_name
      || '». Restano '
      || v_copies_remaining::text
      || CASE
           WHEN v_copies_remaining = 1 THEN ' copia disponibile'
           ELSE ' copie disponibili'
         END
      || ' su 6.',
    'profetica_outnumbered_find',
    v_event_id
  FROM public.profiles recipient
  WHERE recipient.role = 'player'
    AND recipient.id IS DISTINCT FROM p_finder_user_id;

  RETURN v_event_id;
END;
$function$;

REVOKE ALL ON FUNCTION private.notify_profetica_outnumbered_find(uuid, uuid, smallint, timestamptz)
  FROM PUBLIC, anon, authenticated;

-- The three outnumbered Profetica discoveries already present at activation
-- are reconstructed from the global pull counters and each card's first
-- ownership record. Their original finders are excluded from their notices.
DO $backfill$
DECLARE
  v_find record;
BEGIN
  FOR v_find IN
    SELECT
      c.id AS card_id,
      own.user_id AS finder_user_id,
      counter.pull_count::smallint AS pull_number,
      own.first_obtained_at AS found_at
    FROM private.collectible_profetica_outnumbered_pull_counters counter
    JOIN public.collectible_cards c
      ON c.id = counter.card_id
    JOIN public.user_collectible_cards own
      ON own.card_id = c.id
     AND own.quantity > 0
    JOIN public.profiles finder
      ON finder.id = own.user_id
    WHERE c.rarity_key = 'profetica'
      AND c.public_number IS NULL
      AND counter.pull_count > 0
    ORDER BY own.first_obtained_at, c.name
  LOOP
    PERFORM private.notify_profetica_outnumbered_find(
      v_find.card_id,
      v_find.finder_user_id,
      v_find.pull_number,
      v_find.found_at
    );
  END LOOP;
END;
$backfill$;

-- Hook the regular pull-rate draw, including its Profetica fallback.
DO $draw_migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'public.draw_collectible_card_by_pull_rate(boolean,boolean,boolean)'::pg_catalog.regprocedure
  )
  INTO v_def;

  v_old := $old$
    IF NOT FOUND THEN
      v_card_id := NULL;
    END IF;
  END IF;
$old$;
  v_new := $new$
    IF NOT FOUND THEN
      v_card_id := NULL;
    ELSE
      PERFORM private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
    END IF;
  END IF;
$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the primary Profetica outnumbered issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
        IF FOUND THEN
          RETURN v_card_id;
        END IF;
$old$;
  v_new := $new$
        IF FOUND THEN
          PERFORM private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
          RETURN v_card_id;
        END IF;
$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the fallback Profetica outnumbered issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  EXECUTE v_def;
END;
$draw_migration$;

-- Hook CMP+/Soffocotto bonus packs and the Wheel's Soffocotto prize.
DO $bonus_migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_21008()'::pg_catalog.regprocedure
  )
  INTO v_def;

  v_old := $old$
        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
$old$;
  v_new := $new$
        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;

        perform private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
      end if;

      v_drawn_ids := pg_catalog.array_append(v_drawn_ids, v_card_id);
$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the CMP+/Soffocotto Profetica issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;

  SELECT pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  )
  INTO v_def;

  v_old := $old$
        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;
      end if;

      v_drawn_ids := array_append(v_drawn_ids, v_card_id);
$old$;
  v_new := $new$
        if not found then
          raise exception 'La tiratura globale della carta Profetica outnumbered è esaurita.'
            using errcode = 'P0001';
        end if;

        perform private.notify_profetica_outnumbered_find(v_card_id, v_user_id);
      end if;

      v_drawn_ids := array_append(v_drawn_ids, v_card_id);
$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the Wheel Soffocotto Profetica issuance block.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$bonus_migration$;
