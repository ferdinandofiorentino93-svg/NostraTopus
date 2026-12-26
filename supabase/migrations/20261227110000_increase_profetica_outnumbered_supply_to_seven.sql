-- Increase the global lifetime supply of each Profetica Outnumbered card
-- from six to seven copies. Exactly one additional pull becomes available
-- per unnumbered Profetica card for the entire player community.

ALTER TABLE private.collectible_profetica_outnumbered_pull_counters
  DROP CONSTRAINT collectible_profetica_outnumbered_pull_counter_pull_count_check;

ALTER TABLE private.collectible_profetica_outnumbered_pull_counters
  ADD CONSTRAINT collectible_profetica_outnumbered_pull_counter_pull_count_check
  CHECK (pull_count BETWEEN 0 AND 7);

ALTER TABLE private.collectible_profetica_outnumbered_find_events
  DROP CONSTRAINT collectible_profetica_outnumbered_find_e_copies_remaining_check,
  DROP CONSTRAINT collectible_profetica_outnumbered_find_events_pull_number_check;

ALTER TABLE private.collectible_profetica_outnumbered_find_events
  ADD CONSTRAINT collectible_profetica_outnumbered_find_e_copies_remaining_check
    CHECK (copies_remaining BETWEEN 0 AND 6),
  ADD CONSTRAINT collectible_profetica_outnumbered_find_events_pull_number_check
    CHECK (pull_number BETWEEN 1 AND 7);

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_count integer;
BEGIN
  -- Standard packs and fallback pulls.
  v_def := pg_catalog.pg_get_functiondef(
    'public.draw_collectible_card_by_pull_rate(boolean,boolean,boolean)'::pg_catalog.regprocedure
  );

  v_old := 'COALESCE(profetica_counter.pull_count, 0) < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Standard pack availability check changed unexpectedly (expected 2 matches, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'COALESCE(profetica_counter.pull_count, 0) < 7');

  v_old := 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Standard pack issuance check changed unexpectedly (expected 2 matches, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 7');
  v_def := pg_catalog.replace(v_def, 'six-copy cap', 'seven-copy cap');
  EXECUTE v_def;

  -- CMP+ and Soffocotto bonus packs.
  v_def := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_21008()'::pg_catalog.regprocedure
  );

  v_old := 'coalesce(profetica_counter.pull_count, 0) < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 2 THEN
    RAISE EXCEPTION 'Bonus pack availability check changed unexpectedly (expected 2 matches, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'coalesce(profetica_counter.pull_count, 0) < 7');

  v_old := 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Bonus pack issuance check changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 7');
  v_def := pg_catalog.replace(v_def, 'six-copy cap', 'seven-copy cap');
  EXECUTE v_def;

  -- Soffocotto reward from the Wheel.
  v_def := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  );

  v_old := 'coalesce(profetica_counter.pull_count, 0) < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Wheel availability check changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'coalesce(profetica_counter.pull_count, 0) < 7');

  v_old := 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Wheel issuance check changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'private.collectible_profetica_outnumbered_pull_counters.pull_count < 7');
  v_def := pg_catalog.replace(v_def, 'six-copy cap', 'seven-copy cap');
  EXECUTE v_def;

  -- Community notification for the seventh and final copy.
  v_def := pg_catalog.pg_get_functiondef(
    'private.notify_profetica_outnumbered_find(uuid,uuid,smallint,timestamp with time zone)'::pg_catalog.regprocedure
  );

  v_old := 'v_pull_number > 6';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Outnumbered notification pull-number validation changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, 'v_pull_number > 7');

  v_old := '(6 - v_pull_number)';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Outnumbered notification remaining-copy calculation changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, '(7 - v_pull_number)');

  v_old := ' su 6.';
  v_count := (pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')))
    / pg_catalog.length(v_old);
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Outnumbered notification total-copy label changed unexpectedly (expected 1 match, found %).', v_count;
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, ' su 7.');

  EXECUTE v_def;
END;
$migration$;
