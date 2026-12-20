-- Allow any supported collectible rarity to be registered without a public number.
-- Outnumbered cards remain in their rarity pool, but outside numbered album slots 1-90.

ALTER TABLE public.collectible_cards
  DROP CONSTRAINT IF EXISTS collectible_cards_unnumbered_rarity_check;

ALTER TABLE public.collectible_cards
  ADD CONSTRAINT collectible_cards_outnumbered_number_check
  CHECK (
    (rarity_key = 'forbidden' AND public_number = 91)
    OR (rarity_key <> 'forbidden' AND (public_number IS NULL OR public_number BETWEEN 1 AND 90))
  );

CREATE OR REPLACE FUNCTION public.save_collectible_card(
  p_card_id uuid,
  p_internal_id text,
  p_name text,
  p_public_number smallint,
  p_rarity_key text,
  p_storage_path text
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_card_id uuid;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Solo gli amministratori possono gestire il catalogo.' USING errcode = '42501';
  END IF;

  IF p_internal_id IS NULL OR length(trim(p_internal_id)) = 0 OR length(trim(p_internal_id)) > 32 THEN
    RAISE EXCEPTION 'Codice identificativo non valido.' USING errcode = '22023';
  END IF;
  IF p_name IS NULL OR length(trim(p_name)) = 0 THEN
    RAISE EXCEPTION 'Nome della carta obbligatorio.' USING errcode = '22023';
  END IF;
  IF p_rarity_key IS NULL OR p_rarity_key NOT IN (
    'non-dignitosa','dignitosa','cmp','profetica','indegna','omega','forbidden','special'
  ) THEN
    RAISE EXCEPTION 'Rarità non valida.' USING errcode = '22023';
  END IF;

  IF (p_rarity_key = 'forbidden' AND p_public_number IS DISTINCT FROM 91)
     OR (p_rarity_key <> 'forbidden' AND p_public_number IS NOT NULL
         AND (p_public_number < 1 OR p_public_number > 90)) THEN
    RAISE EXCEPTION 'Le carte numerate usano i numeri da 1 a 90; Forbidden è riservata al numero 91.' USING errcode = '22023';
  END IF;

  IF p_card_id IS NULL THEN
    INSERT INTO public.collectible_cards (name,public_number,rarity_key,storage_path,created_by,updated_at)
    VALUES (trim(p_name),p_public_number,p_rarity_key,p_storage_path,auth.uid(),now())
    RETURNING id INTO v_card_id;
  ELSE
    UPDATE public.collectible_cards
      SET name=trim(p_name),public_number=p_public_number,rarity_key=p_rarity_key,
          storage_path=p_storage_path,updated_at=now()
      WHERE id=p_card_id RETURNING id INTO v_card_id;
    IF v_card_id IS NULL THEN
      RAISE EXCEPTION 'Carta non trovata.' USING errcode = 'P0002';
    END IF;
  END IF;

  INSERT INTO public.collectible_card_private_ids(card_id,internal_id,updated_at)
  VALUES(v_card_id,trim(p_internal_id),now())
  ON CONFLICT(card_id) DO UPDATE
    SET internal_id=excluded.internal_id,updated_at=excluded.updated_at;

  RETURN v_card_id;
END;
$function$;
