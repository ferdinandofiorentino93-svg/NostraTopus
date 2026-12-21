-- Stop serializing every player's spin on the shared active wheel row.
-- Wallet and daily-usage rows remain locked per user inside the function.
DO $migration$
DECLARE
  v_definition text;
  v_old constant text := $old$  select * into v_event
  from public.wheel_events
  where id = p_event_id and status = 'active'
  for update;$old$;
  v_new constant text := $new$  select * into v_event
  from public.wheel_events
  where id = p_event_id and status = 'active';$new$;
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
      'Expected exactly one shared wheel-event row lock in spin_wheel, found %.',
      v_replacements;
  END IF;

  v_definition := pg_catalog.replace(v_definition, v_old, v_new);
  EXECUTE v_definition;

  v_definition := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18431(uuid)'::pg_catalog.regprocedure
  );

  IF pg_catalog.strpos(v_definition, v_old) > 0 THEN
    RAISE EXCEPTION 'Wheel spin still locks the shared event row.';
  END IF;
END
$migration$;
