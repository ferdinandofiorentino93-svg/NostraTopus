-- Reveal the six-number weighted Bingo sequence server-side, one card every 10 seconds.
-- The hidden sequence stays in the private schema until each number is revealed.
CREATE TABLE IF NOT EXISTS private.bingo_draw_progress (
  round_id uuid PRIMARY KEY REFERENCES public.bingo_rounds(id) ON DELETE CASCADE,
  draw_sequence smallint[] NOT NULL CHECK (pg_catalog.cardinality(draw_sequence) = 6),
  started_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  next_number_index integer NOT NULL DEFAULT 1
    CHECK (next_number_index BETWEEN 1 AND 6)
);

REVOKE ALL ON TABLE private.bingo_draw_progress FROM PUBLIC, anon, authenticated;

-- The prize calculation consumes only numbers already revealed to every player.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'private.finalize_bingo_round(uuid)'::pg_catalog.regprocedure
  );

  v_old := '  v_drawn_numbers := private.draw_bingo_numbers(v_round.number_pool);';
  v_new := $new$  v_drawn_numbers := coalesce(v_round.drawn_numbers, ARRAY[]::smallint[]);
  if pg_catalog.cardinality(v_drawn_numbers) <> 6 then
    raise exception 'Il Bingo può assegnare i premi soltanto dopo aver rivelato tutti e sei i numeri.';
  end if;$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile collegare i premi ai sei numeri rivelati.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := '      drawn_at = pg_catalog.now(),';
  v_new := '      drawn_at = coalesce(v_round.drawn_at, pg_catalog.now()),';
  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile conservare l''orario di inizio della diretta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$migration$;

-- An administrator may still cancel a round while the live draw is running.
-- In that case, discard the hidden sequence and do not leave partial numbers as results.
DO $cancel_migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'public.admin_cancel_bingo_round(uuid)'::pg_catalog.regprocedure
  );

  v_old := $old$  update public.bingo_rounds
  set status = 'cancelled',
      cancelled_at = now()
  where id = p_round_id;$old$;

  v_new := $new$  delete from private.bingo_draw_progress
  where round_id = p_round_id;

  update public.bingo_rounds
  set status = 'cancelled',
      drawn_numbers = null,
      drawn_at = null,
      cancelled_at = now()
  where id = p_round_id;$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile rendere sicuro l''annullamento durante l''estrazione live.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$cancel_migration$;

-- Each scheduler tick either starts the draw or reveals exactly one next number.
CREATE OR REPLACE FUNCTION private.process_due_bingo_rounds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_round record;
  v_progress record;
  v_sequence smallint[];
  v_revealed_number smallint;
  v_processed integer := 0;
BEGIN
  FOR v_round IN
    SELECT r.id, r.number_pool
    FROM public.bingo_rounds r
    WHERE r.status = 'open'
      AND r.draw_at <= pg_catalog.now()
    ORDER BY r.draw_at, r.created_at
    FOR UPDATE SKIP LOCKED
  LOOP
    SELECT
      p.draw_sequence,
      p.started_at,
      p.next_number_index
    INTO v_progress
    FROM private.bingo_draw_progress p
    WHERE p.round_id = v_round.id
    FOR UPDATE;

    IF NOT FOUND THEN
      v_sequence := private.draw_bingo_numbers(v_round.number_pool);

      INSERT INTO private.bingo_draw_progress(
        round_id, draw_sequence, started_at, next_number_index
      )
      VALUES (
        v_round.id, v_sequence, pg_catalog.now(), 1
      );

      UPDATE public.bingo_rounds
      SET drawn_numbers = ARRAY[]::smallint[],
          drawn_at = pg_catalog.now()
      WHERE id = v_round.id;

      v_processed := v_processed + 1;
      CONTINUE;
    END IF;

    -- First number at +10 seconds, then one number every 10 seconds.
    IF pg_catalog.now() < (
      v_progress.started_at + (v_progress.next_number_index * interval '10 seconds')
    ) THEN
      CONTINUE;
    END IF;

    v_revealed_number := v_progress.draw_sequence[v_progress.next_number_index];

    UPDATE public.bingo_rounds
    SET drawn_numbers = pg_catalog.array_append(
      coalesce(drawn_numbers, ARRAY[]::smallint[]),
      v_revealed_number
    )
    WHERE id = v_round.id;

    IF v_progress.next_number_index = 6 THEN
      DELETE FROM private.bingo_draw_progress
      WHERE round_id = v_round.id;

      IF private.finalize_bingo_round(v_round.id) THEN
        v_processed := v_processed + 1;
      END IF;
    ELSE
      UPDATE private.bingo_draw_progress
      SET next_number_index = next_number_index + 1
      WHERE round_id = v_round.id;

      v_processed := v_processed + 1;
    END IF;
  END LOOP;

  RETURN v_processed;
END;
$function$;

REVOKE ALL ON FUNCTION private.process_due_bingo_rounds() FROM PUBLIC, anon, authenticated;

-- Expose only the revealed prefix and its card artwork while the round is live.
DO $state_migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_catalog.pg_get_functiondef(
    'public.get_bingo_state()'::pg_catalog.regprocedure
  );

  v_old := '    ''number_pool'', r.number_pool,';
  v_new := $new$    'number_pool', r.number_pool,
    'draw_started_at', (
      SELECT progress.started_at
      FROM private.bingo_draw_progress progress
      WHERE progress.round_id = r.id
    ),
    'drawn_numbers', coalesce(r.drawn_numbers, ARRAY[]::smallint[]),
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
    RAISE EXCEPTION 'Non è stato possibile esporre le carte già rivelate nella partita attiva.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$state_migration$;

-- Run the server-side reveal clock every ten seconds.
DO $bingo_cron$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT j.jobid INTO v_job_id
  FROM cron.job j
  WHERE j.jobname = 'nostratopus-bingo-auto-draw'
  LIMIT 1;

  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;

  PERFORM cron.schedule(
    'nostratopus-bingo-auto-draw',
    '10 seconds',
    'select private.process_due_bingo_rounds();'
  );
END;
$bingo_cron$;

COMMENT ON TABLE private.bingo_draw_progress IS
  'Stores each scheduled Bingo round''s secret weighted six-number sequence and live reveal progress.';

COMMENT ON FUNCTION private.process_due_bingo_rounds() IS
  'Starts scheduled Bingo draws and reveals one weighted number every ten seconds; finalizes and pays only after number six.';
COMMENT ON FUNCTION private.finalize_bingo_round(uuid) IS
  'Finalizes a Bingo round only after all six server-side live numbers have been revealed, then awards all achieved tiers.';
