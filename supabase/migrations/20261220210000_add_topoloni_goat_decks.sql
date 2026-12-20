-- Topoloni Goat: private saved decks and ownership-validated card selection.
CREATE TABLE IF NOT EXISTS public.topoloni_goat_decks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  cards jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(cards) = 'array'),
  card_count integer NOT NULL DEFAULT 0 CHECK (card_count BETWEEN 1 AND 20),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS topoloni_goat_decks_owner_updated_idx
  ON public.topoloni_goat_decks(owner_id, updated_at DESC);

ALTER TABLE public.topoloni_goat_decks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Players can read their own Topoloni Goat decks" ON public.topoloni_goat_decks;
CREATE POLICY "Players can read their own Topoloni Goat decks"
  ON public.topoloni_goat_decks FOR SELECT TO authenticated
  USING (owner_id = (SELECT auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.topoloni_goat_decks FROM anon, authenticated;
GRANT SELECT ON public.topoloni_goat_decks TO authenticated;

CREATE OR REPLACE FUNCTION public.get_topoloni_goat_owned_cards()
RETURNS TABLE (
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text,
  quantity integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT c.id, c.name, c.public_number, c.rarity_key, c.storage_path,
         own.quantity::integer
  FROM public.collectible_cards c
  JOIN public.user_collectible_cards own
    ON own.card_id = c.id AND own.user_id = auth.uid() AND own.quantity > 0
  WHERE auth.uid() IS NOT NULL
    AND c.rarity_key <> 'forbidden'
    AND (
      c.public_number BETWEEN 1 AND 90
      OR (c.public_number IS NULL AND c.rarity_key IN ('profetica', 'omega'))
    )
  ORDER BY c.public_number NULLS LAST, c.name;
$function$;

REVOKE ALL ON FUNCTION public.get_topoloni_goat_owned_cards() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_topoloni_goat_owned_cards() TO authenticated;

CREATE OR REPLACE FUNCTION public.save_topoloni_goat_deck(
  p_name text,
  p_cards jsonb,
  p_deck_id uuid DEFAULT NULL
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

  SELECT count(*), coalesce(sum((item->>'quantity')::integer), 0)
    INTO v_count, v_total
  FROM jsonb_array_elements(p_cards) item;

  IF v_count = 0 OR v_total < 1 OR v_total > 20 THEN
    RAISE EXCEPTION 'Un mazzo deve contenere da 1 a 20 carte.';
  END IF;

  FOR v_card IN
    SELECT (item->>'card_id')::uuid AS card_id,
           (item->>'quantity')::integer AS quantity
    FROM jsonb_array_elements(p_cards) item
  LOOP
    IF v_card.quantity < 1 THEN
      RAISE EXCEPTION 'Quantità carta non valida.';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.collectible_cards c
      JOIN public.user_collectible_cards own
        ON own.card_id = c.id AND own.user_id = v_user_id
      WHERE c.id = v_card.card_id
        AND own.quantity >= v_card.quantity
        AND c.rarity_key <> 'forbidden'
        AND (
          c.public_number BETWEEN 1 AND 90
          OR (c.public_number IS NULL AND c.rarity_key IN ('profetica', 'omega'))
        )
    ) THEN
      RAISE EXCEPTION 'Puoi inserire soltanto carte ammesse che possiedi in quantità sufficiente.';
    END IF;
  END LOOP;

  IF p_deck_id IS NULL THEN
    INSERT INTO public.topoloni_goat_decks(owner_id, name, cards, card_count)
    VALUES (v_user_id, btrim(p_name), p_cards, v_total)
    RETURNING id INTO v_deck_id;
  ELSE
    UPDATE public.topoloni_goat_decks
       SET name = btrim(p_name), cards = p_cards, card_count = v_total, updated_at = now()
     WHERE id = p_deck_id AND owner_id = v_user_id
     RETURNING id INTO v_deck_id;
    IF v_deck_id IS NULL THEN
      RAISE EXCEPTION 'Mazzo non trovato.';
    END IF;
  END IF;
  RETURN v_deck_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.save_topoloni_goat_deck(text, jsonb, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_topoloni_goat_deck(text, jsonb, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_topoloni_goat_deck(p_deck_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Devi accedere.'; END IF;
  DELETE FROM public.topoloni_goat_decks
   WHERE id = p_deck_id AND owner_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Mazzo non trovato.'; END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.delete_topoloni_goat_deck(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_topoloni_goat_deck(uuid) TO authenticated;
