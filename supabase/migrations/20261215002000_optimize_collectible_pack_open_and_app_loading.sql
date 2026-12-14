CREATE OR REPLACE FUNCTION public.open_collectible_pack_with_intro()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_show_intro boolean;
  v_owned_card_ids uuid[] := ARRAY[]::uuid[];
  v_new_card_ids uuid[] := ARRAY[]::uuid[];
  v_pack_result jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Devi accedere per aprire una bustina.'
      USING errcode = '42501';
  END IF;

  -- Keep the introductory claim and the eventual draw in one authenticated
  -- server round-trip. A first-time visit returns without consuming a pack.
  v_show_intro := public.claim_collectible_first_opening_intro();
  IF v_show_intro THEN
    RETURN jsonb_build_object('show_intro', true);
  END IF;

  -- Snapshot ownership before the draw grants the new cards. This preserves
  -- the first-copy alert without a separate client-side inventory request.
  SELECT coalesce(array_agg(owned.card_id), ARRAY[]::uuid[])
    INTO v_owned_card_ids
  FROM public.user_collectible_cards AS owned
  WHERE owned.user_id = v_user_id;

  v_pack_result := public.open_collectible_pack();

  SELECT coalesce(array_agg(DISTINCT drawn.id), ARRAY[]::uuid[])
    INTO v_new_card_ids
  FROM jsonb_to_recordset(coalesce(v_pack_result -> 'cards', '[]'::jsonb))
    AS drawn(id uuid)
  WHERE NOT (drawn.id = ANY(v_owned_card_ids));

  RETURN v_pack_result || jsonb_build_object(
    'show_intro', false,
    'new_card_ids', to_jsonb(v_new_card_ids)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.open_collectible_pack_with_intro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_collectible_pack_with_intro() TO authenticated;