-- Fix the Christmas Omega guarantee check placement.
-- The earlier patch checked for the guaranteed card BEFORE the five-card draw,
-- which caused every non-admin gift opening to abort. Keep the validation only
-- after the draw loop, where the guaranteed Omega has actually been selected.

DO $fix$
DECLARE
  v_definition text;
  v_old text := $old$
    IF v_gift_guaranteed_rarity = 'omega' THEN
    IF v_guaranteed_omega_card_id IS NULL THEN
      RAISE EXCEPTION 'La bustina regalo non contiene la Omega garantita.'
        USING errcode = 'P0001';
    END IF;

    UPDATE private.collectible_free_standard_pack_credits
    SET guaranteed_card_id = v_guaranteed_omega_card_id
    WHERE id = v_gift_free_credit_id
      AND guaranteed_card_id IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'La garanzia Omega della bustina non è stata registrata.'
        USING errcode = 'P0001';
    END IF;
  END IF;

  IF v_force_special_guarantee THEN
$old$;
  v_new text := $new$
  IF v_force_special_guarantee THEN
$new$;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18532()'::regprocedure
  );

  IF pg_catalog.position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Patch bustine regalo: controllo prematuro non trovato; nessuna modifica applicata.';
  END IF;

  IF (pg_catalog.length(v_definition) -
      pg_catalog.length(pg_catalog.replace(v_definition, v_old, ''))) /
      pg_catalog.length(v_old) <> 1 THEN
    RAISE EXCEPTION 'Patch bustine regalo: blocco prematuro non univoco; nessuna modifica applicata.';
  END IF;

  v_definition := pg_catalog.replace(v_definition, v_old, v_new);

  IF pg_catalog.position('IF v_iteration = v_guaranteed_omega_slot' IN v_definition) = 0
     OR pg_catalog.position('La bustina regalo non contiene la Omega garantita.' IN v_definition) = 0
     OR pg_catalog.position('SET guaranteed_card_id = v_guaranteed_omega_card_id' IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Patch bustine regalo: controllo post-estrazione o garanzia Omega mancanti.';
  END IF;

  IF (pg_catalog.length(v_definition) -
      pg_catalog.length(pg_catalog.replace(v_definition, 'La bustina regalo non contiene la Omega garantita.', ''))) /
      pg_catalog.length('La bustina regalo non contiene la Omega garantita.') <> 1 THEN
    RAISE EXCEPTION 'Patch bustine regalo: resta un controllo duplicato o la funzione è incoerente.';
  END IF;

  EXECUTE v_definition;
END;
$fix$;
