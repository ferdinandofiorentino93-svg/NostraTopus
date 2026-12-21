-- Remove the global Profetica draw mutex. Each outnumbered card is still
-- capped by its own conditional UPSERT (WHERE pull_count < 6), whose row lock
-- serializes competing claims for that exact card without blocking every pack.
DO $migration$
DECLARE
  v_fn record;
  v_definition text;
  v_old_lock constant text := 'PERFORM pg_catalog.pg_advisory_xact_lock(913202612, 7);';
  v_new_comment constant text := '-- The per-card conditional UPSERT enforces the six-copy cap atomically.';
  v_replacements integer;
  v_updated integer := 0;
BEGIN
  FOR v_fn IN
    SELECT
      p.oid,
      n.nspname AS schema_name,
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
      CASE
        WHEN p.oid = 'public.draw_collectible_card_by_pull_rate(boolean, boolean, boolean)'::regprocedure
          THEN 2
        ELSE 1
      END AS expected_replacements
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE p.oid IN (
      'public.draw_collectible_card_by_pull_rate(boolean, boolean, boolean)'::regprocedure,
      'private.nt_api_secdef_impl_21008()'::regprocedure,
      'private.nt_api_secdef_impl_18431(uuid)'::regprocedure
    )
    ORDER BY p.oid
  LOOP
    v_definition := pg_catalog.pg_get_functiondef(v_fn.oid);
    v_replacements :=
      (pg_catalog.length(v_definition)
        - pg_catalog.length(pg_catalog.replace(v_definition, v_old_lock, '')))
      / pg_catalog.length(v_old_lock);

    IF v_replacements <> v_fn.expected_replacements THEN
      RAISE EXCEPTION
        'Expected % Profetica global locks in %.%(%), found %.',
        v_fn.expected_replacements, v_fn.schema_name, v_fn.proname,
        v_fn.identity_args, v_replacements;
    END IF;

    -- Verify the atomic per-card cap before removing the cross-card mutex.
    IF pg_catalog.strpos(pg_catalog.lower(v_definition), 'on conflict (card_id) do update') = 0
       OR pg_catalog.strpos(pg_catalog.lower(v_definition), 'pull_count < 6') = 0 THEN
      RAISE EXCEPTION
        'Atomic six-copy counter is missing from %.%(%); migration aborted.',
        v_fn.schema_name, v_fn.proname, v_fn.identity_args;
    END IF;

    v_definition := pg_catalog.replace(v_definition, v_old_lock, v_new_comment);
    EXECUTE v_definition;
    v_updated := v_updated + 1;
  END LOOP;

  IF v_updated <> 3 THEN
    RAISE EXCEPTION 'Expected to update 3 pack draw functions, updated %.', v_updated;
  END IF;

  IF pg_catalog.strpos(
       pg_catalog.pg_get_functiondef(
         'public.draw_collectible_card_by_pull_rate(boolean, boolean, boolean)'::regprocedure
       ),
       v_old_lock
     ) > 0
     OR pg_catalog.strpos(
       pg_catalog.pg_get_functiondef(
         'private.nt_api_secdef_impl_21008()'::regprocedure
       ),
       v_old_lock
     ) > 0
     OR pg_catalog.strpos(
       pg_catalog.pg_get_functiondef(
         'private.nt_api_secdef_impl_18431(uuid)'::regprocedure
       ),
       v_old_lock
     ) > 0 THEN
    RAISE EXCEPTION 'Post-migration check failed: a global Profetica lock remains.';
  END IF;
END
$migration$;
