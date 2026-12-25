-- Enforce one real-player participation in Risiko per Italian calendar day.
-- Count both created rooms and joined multiplayer games, including games later cancelled.
-- CPU seats have a NULL user_id and therefore do not consume additional player quotas.

DO $migration$
DECLARE
  v_create_helper_name text;
  v_join_helper_name text;
  v_create_definition text;
  v_join_definition text;
  v_guard text := $guard$
  if exists (
    select 1
    from public.risk_game_players p
    where p.user_id = v_user_id
      and p.joined_at >= timezone(
        'Europe/Rome',
        date_trunc('day', timezone('Europe/Rome', now()))
      )
      and p.joined_at < timezone(
        'Europe/Rome',
        date_trunc('day', timezone('Europe/Rome', now())) + interval '1 day'
      )
  ) then
    raise exception 'Hai già partecipato a una partita Risiko oggi. Potrai giocare di nuovo dopo la mezzanotte (ora italiana).';
  end if;

$guard$;
  v_anchor text := '  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||'':risk-active'',0));';
BEGIN
  -- Resolve the private SECURITY DEFINER implementations through their stable public RPC wrappers.
  SELECT substring(
    pg_get_functiondef('public.create_risk_game(integer,integer,text)'::regprocedure)
    FROM 'private\.([a-zA-Z0-9_]+)\('
  ) INTO v_create_helper_name;

  SELECT substring(
    pg_get_functiondef('public.join_risk_game(uuid)'::regprocedure)
    FROM 'private\.([a-zA-Z0-9_]+)\('
  ) INTO v_join_helper_name;

  IF v_create_helper_name IS NULL OR v_join_helper_name IS NULL THEN
    RAISE EXCEPTION 'Unable to resolve Risiko private implementations; no changes were made.';
  END IF;

  SELECT pg_get_functiondef(p.oid)
  INTO v_create_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = v_create_helper_name;

  SELECT pg_get_functiondef(p.oid)
  INTO v_join_definition
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = v_join_helper_name;

  IF v_create_definition IS NULL OR v_join_definition IS NULL THEN
    RAISE EXCEPTION 'Unable to load Risiko private implementations; no changes were made.';
  END IF;

  IF position('p.joined_at >=' IN v_create_definition) = 0 THEN
    IF position(v_anchor IN v_create_definition) = 0 THEN
      RAISE EXCEPTION 'Create-game lock anchor changed; no changes were made.';
    END IF;
    v_create_definition := replace(v_create_definition, v_anchor, v_anchor || E'\n' || v_guard);
    EXECUTE v_create_definition;
  END IF;

  IF position('p.joined_at >=' IN v_join_definition) = 0 THEN
    IF position(v_anchor IN v_join_definition) = 0 THEN
      RAISE EXCEPTION 'Join-game lock anchor changed; no changes were made.';
    END IF;
    v_join_definition := replace(v_join_definition, v_anchor, v_anchor || E'\n' || v_guard);
    EXECUTE v_join_definition;
  END IF;
END
$migration$;
