-- Bingo rounds always draw exactly six weighted numbers.
-- Intermediate prizes remain eligible even when nobody completes the Tombola.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- Keep the rarity-weighted, no-replacement draw, but stop after number six.
  v_def := pg_catalog.pg_get_functiondef(
    'private.draw_bingo_numbers(jsonb)'::pg_catalog.regprocedure
  );

  v_old := '  for v_index in 1..90 loop';
  v_new := '  for v_index in 1..6 loop';

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile limitare il sorteggio del Bingo a sei numeri.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- Remove the old "stop at first Tombola" logic. The six-number draw is final.
  v_def := pg_catalog.pg_get_functiondef(
    'private.finalize_bingo_round(uuid)'::pg_catalog.regprocedure
  );

  v_old := '  v_drawn_numbers smallint[];' || pg_catalog.chr(10)
        || '  v_complete_draw_numbers smallint[];' || pg_catalog.chr(10)
        || '  v_draw_limit integer;' || pg_catalog.chr(10);
  v_new := '  v_drawn_numbers smallint[];' || pg_catalog.chr(10);

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile aggiornare le variabili dell''estrazione Bingo.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$  v_complete_draw_numbers := private.draw_bingo_numbers(v_round.number_pool);

  -- Find the earliest position at which any participant completes all six
  -- selected numbers. Only that prefix is the official draw for this round.
  SELECT min(
    (
      SELECT max(pg_catalog.array_position(v_complete_draw_numbers, selected.number))
      FROM pg_catalog.unnest(e.selected_numbers) AS selected(number)
    )
  )
  INTO v_draw_limit
  FROM public.bingo_entries e
  WHERE e.round_id = p_round_id;

  v_draw_limit := coalesce(
    v_draw_limit,
    pg_catalog.cardinality(v_complete_draw_numbers)
  );
  v_drawn_numbers := v_complete_draw_numbers[1:v_draw_limit];$old$;

  v_new := '  v_drawn_numbers := private.draw_bingo_numbers(v_round.number_pool);';

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile sostituire l''arresto alla Tombola con il limite fisso di sei numeri.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$migration$;

COMMENT ON FUNCTION private.draw_bingo_numbers(jsonb) IS
  'Draws exactly six rarity-weighted Bingo numbers without replacement from the full 1-90 pool.';

COMMENT ON FUNCTION private.finalize_bingo_round(uuid) IS
  'Finalizes a Bingo round after exactly six weighted numbers and awards all achieved tiers from ambo through Tombola.';
