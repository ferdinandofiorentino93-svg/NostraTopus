-- Rebalance Bingo rarity weights: -6 points each from Omega and Profetica,
-- redistributing the freed 12 points equally to CMP, Dignitosa and Non Dignitosa.
CREATE OR REPLACE FUNCTION private.build_bingo_number_pool()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH rarity_weights(rarity_key, category_weight) AS (
    VALUES
      ('omega'::text, 33.0::numeric),
      ('profetica'::text, 24.43906::numeric),
      ('cmp'::text, 22.26344::numeric),
      ('dignitosa'::text, 16.17562::numeric),
      ('non-dignitosa'::text, 4.12188::numeric)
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
  'Builds the full 1-90 Bingo number pool with Omega 33%, Profetica 24.43906%, CMP 22.26344%, Dignitosa 16.17562% and Non Dignitosa 4.12188% category weights.';
