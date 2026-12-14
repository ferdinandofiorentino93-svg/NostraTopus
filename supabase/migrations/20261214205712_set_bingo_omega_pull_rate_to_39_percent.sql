-- Set Bingo Omega category weight to 39% and redistribute the freed share
-- proportionally across Profetica, CMP, Dignitosa and Non Dignitosa.
-- The resulting category weights sum to exactly 100%.
CREATE OR REPLACE FUNCTION private.build_bingo_number_pool()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH rarity_weights(rarity_key, category_weight) AS (
    VALUES
      ('omega'::text, 39.0::numeric),
      ('profetica'::text, 30.43906::numeric),
      ('cmp'::text, 18.26344::numeric),
      ('dignitosa'::text, 12.17562::numeric),
      ('non-dignitosa'::text, 0.12188::numeric)
  ),
  eligible AS (
    SELECT
      c.public_number,
      c.name AS card_name,
      c.storage_path,
      c.rarity_key,
      w.category_weight,
      count(*) OVER (PARTITION BY c.rarity_key) AS rarity_count
    FROM public.collectible_cards c
    JOIN rarity_weights w ON w.rarity_key = c.rarity_key
    WHERE c.public_number BETWEEN 1 AND 90
  )
  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'number', public_number,
        'name', card_name,
        'storage_path', storage_path,
        'rarity_key', rarity_key,
        'weight', category_weight / rarity_count
      )
      ORDER BY public_number
    ),
    '[]'::jsonb
  )
  FROM eligible;
$function$;

REVOKE ALL ON FUNCTION private.build_bingo_number_pool() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION private.build_bingo_number_pool() IS
  'Builds the full 1-90 Bingo number pool with Omega 39% and the remaining rarity weights proportionally redistributed, preserving card names and storage paths.';
