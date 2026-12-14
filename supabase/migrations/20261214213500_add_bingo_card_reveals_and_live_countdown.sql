-- Preserve card identity in the Bingo number pool and expose card art in draw history.
CREATE OR REPLACE FUNCTION private.build_bingo_number_pool()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  WITH rarity_weights(rarity_key, category_weight) AS (
    VALUES
      ('omega'::text, 49.95::numeric),
      ('profetica'::text, 24.975::numeric),
      ('cmp'::text, 14.985::numeric),
      ('dignitosa'::text, 9.99::numeric),
      ('non-dignitosa'::text, 0.10::numeric)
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

-- Include an immutable card snapshot with every completed draw. Older rounds
-- fall back to the current catalog for name and artwork when their pool predates
-- the snapshot fields.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'public.get_bingo_state()'::pg_catalog.regprocedure
  );

  v_old := $old$        'drawn_numbers', r.drawn_numbers,$old$;
  v_new := $new$        'drawn_numbers', r.drawn_numbers,
        'drawn_cards', coalesce(
          (
            SELECT pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object(
                'number', drawn.number,
                'name', coalesce(
                  pool.value->>'name',
                  card.name,
                  'Carta n. ' || drawn.number::text
                ),
                'rarity_key', coalesce(
                  pool.value->>'rarity_key',
                  card.rarity_key
                ),
                'storage_path', coalesce(
                  pool.value->>'storage_path',
                  card.storage_path
                )
              )
              ORDER BY drawn.position
            )
            FROM pg_catalog.unnest(
              coalesce(r.drawn_numbers, ARRAY[]::smallint[])
            ) WITH ORDINALITY AS drawn(number, position)
            LEFT JOIN LATERAL pg_catalog.jsonb_array_elements(
              coalesce(r.number_pool, '[]'::jsonb)
            ) AS pool(value)
              ON (pool.value->>'number')::smallint = drawn.number
            LEFT JOIN public.collectible_cards card
              ON card.public_number = drawn.number
          ),
          '[]'::jsonb
        ),$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile aggiungere le carte estratte alla cronologia del Bingo.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$migration$;

COMMENT ON FUNCTION private.build_bingo_number_pool() IS
  'Builds the full rarity-weighted Bingo number pool, including immutable card names and storage paths for draw reveals.';

COMMENT ON FUNCTION public.get_bingo_state() IS
  'Returns Bingo state and completed draw history with the corresponding collectible card names, rarities, and artwork paths.';
