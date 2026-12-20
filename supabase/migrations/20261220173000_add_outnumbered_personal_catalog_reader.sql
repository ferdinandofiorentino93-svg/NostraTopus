-- Give authenticated players a safe catalogue of Profetica/Omega outnumbered cards.
-- Names and rarities are visible for missing cards, but private image paths are
-- returned only when the current player owns that card.

CREATE OR REPLACE FUNCTION public.get_collectible_outnumbered_catalog()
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
    c.name,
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
    AND c.public_number IS NULL
    AND c.rarity_key IN ('profetica', 'omega')
  ORDER BY
    CASE c.rarity_key WHEN 'profetica' THEN 1 ELSE 2 END,
    c.name;
$function$;

REVOKE ALL ON FUNCTION public.get_collectible_outnumbered_catalog()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_collectible_outnumbered_catalog()
  TO authenticated;
