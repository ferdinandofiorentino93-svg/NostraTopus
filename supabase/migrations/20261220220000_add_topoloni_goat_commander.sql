-- Topoloni Goat: one extra Commander per deck, outside the 20-card limit.
-- Only an owned, unnumbered Profetica Outnumbered card can be selected.

ALTER TABLE public.topoloni_goat_decks
  ADD COLUMN IF NOT EXISTS commander_card_id uuid;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conname = 'topoloni_goat_decks_commander_card_id_fkey'
      AND conrelid = 'public.topoloni_goat_decks'::pg_catalog.regclass
  ) THEN
    ALTER TABLE public.topoloni_goat_decks
      ADD CONSTRAINT topoloni_goat_decks_commander_card_id_fkey
      FOREIGN KEY (commander_card_id)
      REFERENCES public.collectible_cards(id)
      ON DELETE SET NULL;
  END IF;
END;
$constraint$;

CREATE INDEX IF NOT EXISTS topoloni_goat_decks_commander_card_idx
  ON public.topoloni_goat_decks(commander_card_id)
  WHERE commander_card_id IS NOT NULL;

-- Remove the old three-argument version so it cannot bypass Commander validation.
DROP FUNCTION IF EXISTS public.save_topoloni_goat_deck(text, jsonb, uuid);

CREATE OR REPLACE FUNCTION public.save_topoloni_goat_deck(
  p_name text,
  p_cards jsonb,
  p_deck_id uuid DEFAULT NULL,
  p_commander_card_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_count integer;
  v_total integer;
  v_card record;
  v_deck_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Devi accedere per salvare un mazzo.';
  END IF;

  IF char_length(btrim(coalesce(p_name, ''))) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'Il nome del mazzo deve contenere da 1 a 40 caratteri.';
  END IF;
  IF jsonb_typeof(p_cards) <> 'array' THEN
    RAISE EXCEPTION 'Elenco carte non valido.';
  END IF;
  IF p_commander_card_id IS NULL THEN
    RAISE EXCEPTION 'Devi scegliere un Commander.';
  END IF;

  -- The Commander is an additional card, not part of the 20-card deck.
  IF NOT EXISTS (
    SELECT 1
    FROM public.collectible_cards c
    JOIN public.user_collectible_cards own
      ON own.card_id = c.id
     AND own.user_id = v_user_id
     AND own.quantity > 0
    WHERE c.id = p_commander_card_id
      AND c.rarity_key = 'profetica'
      AND c.public_number IS NULL
  ) THEN
    RAISE EXCEPTION 'Il Commander deve essere una Profetica Outnumbered che possiedi.';
  END IF;

  SELECT count(*), coalesce(sum((item->>'quantity')::integer), 0)
    INTO v_count, v_total
  FROM jsonb_array_elements(p_cards) item;

  IF v_count = 0 OR v_total < 1 OR v_total > 20 THEN
    RAISE EXCEPTION 'Il mazzo deve contenere da 1 a 20 carte, oltre al Commander.';
  END IF;

  -- Aggregate duplicate entries before validating total ownership.
  FOR v_card IN
    SELECT
      (item->>'card_id')::uuid AS card_id,
      sum((item->>'quantity')::integer)::integer AS quantity
    FROM jsonb_array_elements(p_cards) item
    GROUP BY (item->>'card_id')::uuid
  LOOP
    IF v_card.quantity < 1 THEN
      RAISE EXCEPTION 'Quantità carta non valida.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.collectible_cards c
      JOIN public.user_collectible_cards own
        ON own.card_id = c.id
       AND own.user_id = v_user_id
      WHERE c.id = v_card.card_id
        AND own.quantity >= v_card.quantity
          + CASE WHEN v_card.card_id = p_commander_card_id THEN 1 ELSE 0 END
        AND c.rarity_key <> 'forbidden'
        AND (
          c.public_number BETWEEN 1 AND 90
          OR (c.public_number IS NULL AND c.rarity_key IN ('profetica', 'omega'))
        )
    ) THEN
      RAISE EXCEPTION 'Puoi inserire soltanto carte ammesse che possiedi in quantità sufficiente. Il Commander consuma una copia aggiuntiva.';
    END IF;
  END LOOP;

  IF p_deck_id IS NULL THEN
    INSERT INTO public.topoloni_goat_decks(
      owner_id, name, cards, card_count, commander_card_id
    )
    VALUES (
      v_user_id, btrim(p_name), p_cards, v_total, p_commander_card_id
    )
    RETURNING id INTO v_deck_id;
  ELSE
    UPDATE public.topoloni_goat_decks
       SET name = btrim(p_name),
           cards = p_cards,
           card_count = v_total,
           commander_card_id = p_commander_card_id,
           updated_at = now()
     WHERE id = p_deck_id
       AND owner_id = v_user_id
    RETURNING id INTO v_deck_id;

    IF v_deck_id IS NULL THEN
      RAISE EXCEPTION 'Mazzo non trovato.';
    END IF;
  END IF;

  RETURN v_deck_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_topoloni_goat_deck(text, jsonb, uuid, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_topoloni_goat_deck(text, jsonb, uuid, uuid)
  TO authenticated;
