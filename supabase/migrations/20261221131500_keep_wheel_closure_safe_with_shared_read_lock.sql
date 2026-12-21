-- Allow different players to spin concurrently while keeping wheel closure
-- serialized behind any in-flight spin. FOR SHARE is compatible with other
-- spins' FOR SHARE locks but conflicts with an UPDATE that closes the event.
DO $migration$
DECLARE
  v_definition text;
  v_old constant text := $old$  select * into v_event
  from public.wheel_events
  where id = p_event_id and status = 'active';$old$;
  v_new constant text := $new$  select * into v_event
  from public.wheel_events
  where id = p_event_id and status = 'active'
  for share;$new$;
  v_replacements integer;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  )
  INTO v_definition;

  v_replacements :=
    (pg_catalog.length(v_definition)
      - pg_catalog.length(pg_catalog.replace(v_definition, v_old, '')))
    / pg_catalog.length(v_old);

  IF v_replacements <> 1 THEN
    RAISE EXCEPTION
      'Expected exactly one unlocked active-event read in spin_wheel, found %.',
      v_replacements;
  END IF;

  v_definition := pg_catalog.replace(v_definition, v_old, v_new);
  EXECUTE v_definition;

  v_definition := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  );

  IF pg_catalog.strpos(v_definition, v_new) = 0 THEN
    RAISE EXCEPTION 'Wheel spin shared read lock was not installed.';
  END IF;

  IF pg_catalog.strpos(v_definition, 'from public.bet_wallets where user_id = v_user_id for update') = 0
     OR pg_catalog.strpos(v_definition, 'from public.wheel_daily_usage') = 0 THEN
    RAISE EXCEPTION 'Per-player wallet or daily-usage locking is missing.';
  END IF;
END
$migration$;
