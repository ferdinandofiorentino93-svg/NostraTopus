CREATE OR REPLACE FUNCTION private.enrich_collectible_pack_card_back_paths(p_result jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN jsonb_typeof(p_result -> 'cards') IS DISTINCT FROM 'array'
      THEN p_result
    ELSE jsonb_set(
      p_result,
      '{cards}',
      COALESCE(
        (
          SELECT jsonb_agg(
            card_row.card_json || jsonb_build_object(
              'storage_back_path', c.storage_back_path
            )
            ORDER BY card_row.ordinality
          )
          FROM jsonb_array_elements(p_result -> 'cards')
            WITH ORDINALITY AS card_row(card_json, ordinality)
          LEFT JOIN public.collectible_cards c
            ON c.id::text = card_row.card_json ->> 'id'
        ),
        '[]'::jsonb
      ),
      true
    )
  END;
$function$;

REVOKE ALL ON FUNCTION private.enrich_collectible_pack_card_back_paths(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.enrich_collectible_pack_card_back_paths(jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.open_collectible_pack()
RETURNS jsonb
LANGUAGE sql
SET search_path TO 'pg_catalog'
AS $function$
  SELECT private.enrich_collectible_pack_card_back_paths(pack_result.result)
  FROM (
    SELECT private.nt_api_secdef_impl_18532() AS result
  ) AS pack_result
  WHERE (SELECT private.nostratopus_access_allowed());
$function$;

CREATE OR REPLACE FUNCTION public.open_collectible_pack_with_intro()
RETURNS jsonb
LANGUAGE sql
SET search_path TO 'pg_catalog'
AS $function$
  SELECT private.enrich_collectible_pack_card_back_paths(pack_result.result)
  FROM (
    SELECT private.nt_api_secdef_impl_21008() AS result
  ) AS pack_result
  WHERE (SELECT private.nostratopus_access_allowed());
$function$;

CREATE OR REPLACE FUNCTION public.get_owned_special_card_back_paths()
RETURNS TABLE(card_id uuid, storage_back_path text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT c.id, c.storage_back_path
  FROM public.collectible_cards c
  WHERE auth.uid() IS NOT NULL
    AND c.rarity_key = 'special'
    AND c.storage_back_path IS NOT NULL
    AND pg_catalog.btrim(c.storage_back_path) <> ''
    AND EXISTS (
      SELECT 1
      FROM public.user_collectible_cards own
      WHERE own.user_id = auth.uid()
        AND own.card_id = c.id
        AND own.quantity > 0
    )
  ORDER BY c.name;
$function$;

REVOKE ALL ON FUNCTION public.get_owned_special_card_back_paths() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_owned_special_card_back_paths() TO authenticated;

DROP POLICY IF EXISTS "Signed-in users can read owned Special card backs" ON storage.objects;
CREATE POLICY "Signed-in users can read owned Special card backs"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'collectible-cards'
  AND EXISTS (
    SELECT 1
    FROM public.collectible_cards c
    JOIN public.user_collectible_cards own
      ON own.card_id = c.id
    WHERE c.rarity_key = 'special'
      AND c.storage_back_path = objects.name
      AND own.user_id = auth.uid()
      AND own.quantity > 0
  )
);