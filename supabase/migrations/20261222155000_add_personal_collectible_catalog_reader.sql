-- Expose the public number and rarity for every numbered catalogue card
-- without exposing names or private image paths for cards a player does not own.
CREATE OR REPLACE FUNCTION public.get_personal_collectible_catalog()
RETURNS TABLE (
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    c.id,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.user_collectible_cards own
        WHERE own.user_id = auth.uid()
          AND own.card_id = c.id
          AND own.quantity > 0
      )
      THEN c.name
      ELSE NULL::text
    END AS name,
    c.public_number,
    c.rarity_key,
    CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.user_collectible_cards own
        WHERE own.user_id = auth.uid()
          AND own.card_id = c.id
          AND own.quantity > 0
      )
      THEN c.storage_path
      ELSE NULL::text
    END AS storage_path
  FROM public.collectible_cards c
  WHERE auth.uid() IS NOT NULL
    AND c.public_number BETWEEN 1 AND 90
  ORDER BY c.public_number;
$function$;

REVOKE ALL ON FUNCTION public.get_personal_collectible_catalog()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_personal_collectible_catalog()
  TO authenticated;
