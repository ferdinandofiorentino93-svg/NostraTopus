-- Draw the complete 1-90 weighted permutation, without replacement.
-- A scheduled round is then cut off at the first six-number Tombola.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'private.draw_bingo_numbers(jsonb)'::pg_catalog.regprocedure
  );

  v_old := $old$  if jsonb_typeof(v_remaining) <> 'array' or jsonb_array_length(v_remaining) < 6 then
    raise exception 'Il catalogo non contiene almeno sei numeri validi per il Bingo.';
  end if;$old$;

  v_new := $new$  if jsonb_typeof(v_remaining) <> 'array' or jsonb_array_length(v_remaining) <> 90 then
    raise exception 'Il catalogo del Bingo deve contenere tutti i 90 numeri.';
  end if;

  if (
    select count(distinct (pool.value->>'number')::integer)
    from pg_catalog.jsonb_array_elements(v_remaining) as pool(value)
  ) <> 90
  or (
    select min((pool.value->>'number')::integer)
    from pg_catalog.jsonb_array_elements(v_remaining) as pool(value)
  ) <> 1
  or (
    select max((pool.value->>'number')::integer)
    from pg_catalog.jsonb_array_elements(v_remaining) as pool(value)
  ) <> 90 then
    raise exception 'Il pool deve contenere una sola volta ciascun numero da 1 a 90.';
  end if;$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile aggiornare la validazione del sorteggio.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := '  for v_index in 1..6 loop';
  v_new := '  for v_index in 1..90 loop';
  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile estendere il sorteggio a 90 numeri.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;

  -- Retain the weighted full order, then stop at the first completed ticket.
  v_def := pg_catalog.pg_get_functiondef(
    'private.finalize_bingo_round(uuid)'::pg_catalog.regprocedure
  );

  v_old := '  v_drawn_numbers smallint[];' || pg_catalog.chr(10);
  v_new := '  v_drawn_numbers smallint[];' || pg_catalog.chr(10)
        || '  v_complete_draw_numbers smallint[];' || pg_catalog.chr(10)
        || '  v_draw_limit integer;' || pg_catalog.chr(10);
  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile preparare la sequenza completa di estrazione.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := '  v_drawn_numbers := private.draw_bingo_numbers(v_round.number_pool);';
  v_new := $new$  v_complete_draw_numbers := private.draw_bingo_numbers(v_round.number_pool);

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
  v_drawn_numbers := v_complete_draw_numbers[1:v_draw_limit];$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile configurare l''arresto alla prima Tombola.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$migration$;

COMMENT ON FUNCTION private.draw_bingo_numbers(jsonb) IS
  'Creates a complete weighted permutation of all 90 Bingo numbers without replacement.';

COMMENT ON FUNCTION private.finalize_bingo_round(uuid) IS
  'Runs the weighted 1-90 draw and stops at the first completed six-number Tombola, then allocates ambo through tombola prizes.';
