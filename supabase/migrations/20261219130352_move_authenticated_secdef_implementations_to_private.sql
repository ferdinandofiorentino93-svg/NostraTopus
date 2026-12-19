-- Keep the existing public RPC contract while removing SECURITY DEFINER
-- implementations from the exposed API schema.
DO $migration$
DECLARE
  v_fn record;
  v_temp_name text;
  v_impl_name text;
  v_call_args text;
  v_body text;
  v_sql text;
  v_volatility text;
  v_strict text;
  v_parallel text;
  v_rows text;
  v_target_count integer;
BEGIN
  SELECT count(*) INTO v_target_count
  FROM pg_catalog.pg_proc p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.prosecdef
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE');

  IF v_target_count <> 111 THEN
    RAISE EXCEPTION 'Expected 111 authenticated SECURITY DEFINER functions in public; found %.', v_target_count;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND (
        p.prokind <> 'f'
        OR p.provariadic <> 0
        OR p.proleakproof
        OR (
          p.proargmodes IS NOT NULL
          AND EXISTS (
            SELECT 1
            FROM pg_catalog.unnest(p.proargmodes) AS modes(mode)
            WHERE modes.mode <> 't'
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'The target set contains an unsupported function signature; aborting without changes.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::regnamespace
      AND p.proname LIKE 'nt_api_secdef_impl_%'
  ) OR EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname LIKE 'nt_api_secdef_tmp_%'
  ) THEN
    RAISE EXCEPTION 'A migration-internal function name prefix is already in use.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'private'::regnamespace
      AND (
        has_function_privilege('authenticated', p.oid, 'EXECUTE')
        OR has_function_privilege('service_role', p.oid, 'EXECUTE')
      )
  ) THEN
    RAISE EXCEPTION 'Existing private functions are already executable by client/service roles; review before granting private schema USAGE.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
      AND NOT has_function_privilege('service_role', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'A target function is not executable by service_role; refusing to alter its grant contract.';
  END IF;

  -- private is not an exposed PostgREST schema. Granting schema USAGE lets
  -- invoker wrappers reach only the explicitly granted implementation routines.
  GRANT USAGE ON SCHEMA private TO authenticated, service_role;

  FOR v_fn IN
    SELECT
      p.oid,
      p.proname,
      pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_args,
      pg_catalog.pg_get_function_arguments(p.oid) AS arguments,
      pg_catalog.pg_get_function_result(p.oid) AS result_type,
      p.pronargs,
      p.proretset,
      p.provolatile,
      p.proisstrict,
      p.proparallel,
      p.procost,
      p.prorows,
      pg_catalog.obj_description(p.oid, 'pg_proc') AS function_comment
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    ORDER BY p.oid
  LOOP
    v_temp_name := 'nt_api_secdef_tmp_' || v_fn.oid::text;
    v_impl_name := 'nt_api_secdef_impl_' || v_fn.oid::text;

    SELECT string_agg('$' || arg_position::text, ', ' ORDER BY arg_position)
    INTO v_call_args
    FROM generate_series(1, v_fn.pronargs) AS args(arg_position);

    v_call_args := coalesce(v_call_args, '');

    IF v_fn.proretset THEN
      v_body := 'SELECT * FROM private.' || quote_ident(v_impl_name)
        || '(' || v_call_args || ')';
    ELSE
      v_body := 'SELECT private.' || quote_ident(v_impl_name)
        || '(' || v_call_args || ')';
    END IF;

    v_volatility := CASE v_fn.provolatile
      WHEN 'i' THEN 'IMMUTABLE'
      WHEN 's' THEN 'STABLE'
      ELSE 'VOLATILE'
    END;

    v_strict := CASE WHEN v_fn.proisstrict THEN 'STRICT' ELSE '' END;

    v_parallel := CASE v_fn.proparallel
      WHEN 's' THEN 'PARALLEL SAFE'
      WHEN 'r' THEN 'PARALLEL RESTRICTED'
      ELSE 'PARALLEL UNSAFE'
    END;

    v_rows := CASE
      WHEN v_fn.proretset THEN 'ROWS ' || v_fn.prorows::text
      ELSE ''
    END;

    -- Rename before moving: helper functions with the same public name may
    -- already exist in private. The OID is preserved through both operations.
    EXECUTE format(
      'ALTER FUNCTION public.%I(%s) RENAME TO %I',
      v_fn.proname,
      v_fn.identity_args,
      v_temp_name
    );

    EXECUTE format(
      'ALTER FUNCTION public.%I(%s) SET SCHEMA private',
      v_temp_name,
      v_fn.identity_args
    );

    EXECUTE format(
      'ALTER FUNCTION private.%I(%s) RENAME TO %I',
      v_temp_name,
      v_fn.identity_args,
      v_impl_name
    );

    -- Keep only the roles needed by the public invoker wrapper on each
    -- implementation. Existing private routines remain untouched.
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION private.%I(%s) TO authenticated, service_role',
      v_impl_name,
      v_fn.identity_args
    );

    v_sql := format(
      'CREATE FUNCTION public.%I(%s)
         RETURNS %s
         LANGUAGE sql
         %s
         %s
         SECURITY INVOKER
         %s
         COST %s
         %s
         SET search_path TO pg_catalog
         AS %L',
      v_fn.proname,
      v_fn.arguments,
      v_fn.result_type,
      v_volatility,
      v_strict,
      v_parallel,
      v_fn.procost,
      v_rows,
      v_body
    );

    EXECUTE v_sql;

    EXECUTE format(
      'ALTER FUNCTION public.%I(%s) OWNER TO postgres',
      v_fn.proname,
      v_fn.identity_args
    );

    -- Newly created functions default to PUBLIC EXECUTE in PostgreSQL:
    -- explicitly mirror the original authenticated/service_role API grants.
    EXECUTE format(
      'REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon',
      v_fn.proname,
      v_fn.identity_args
    );

    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated, service_role',
      v_fn.proname,
      v_fn.identity_args
    );

    IF v_fn.function_comment IS NOT NULL THEN
      EXECUTE format(
        'COMMENT ON FUNCTION public.%I(%s) IS %L',
        v_fn.proname,
        v_fn.identity_args,
        v_fn.function_comment
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.prosecdef
      AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'Post-migration check failed: authenticated SECURITY DEFINER functions remain in public.';
  END IF;

  SELECT count(*) INTO v_target_count
  FROM pg_catalog.pg_proc p
  WHERE p.pronamespace = 'private'::regnamespace
    AND p.proname LIKE 'nt_api_secdef_impl_%'
    AND p.prosecdef
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE');

  IF v_target_count <> 111 THEN
    RAISE EXCEPTION 'Post-migration check failed: expected 111 private implementations, found %.', v_target_count;
  END IF;
END
$migration$;
