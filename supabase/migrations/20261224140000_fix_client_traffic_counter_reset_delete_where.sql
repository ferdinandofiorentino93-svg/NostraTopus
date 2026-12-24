-- PostgreSQL/Supabase requires an explicit WHERE clause for DELETE.
-- The reset is intentionally global for this local client-traffic counter,
-- and remains protected by the administrator check.

CREATE OR REPLACE FUNCTION public.nostratopus_admin_client_traffic_reset()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_epoch uuid;
  v_reset_at timestamptz;
  v_deleted bigint;
BEGIN
  IF NOT coalesce(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Accesso riservato all''amministratore.'
      USING errcode = '42501';
  END IF;

  UPDATE private.nostratopus_client_traffic_control AS control
  SET epoch = gen_random_uuid(),
      reset_at = clock_timestamp(),
      reset_by = auth.uid()
  WHERE control.id IS TRUE
  RETURNING control.epoch, control.reset_at
    INTO v_epoch, v_reset_at;

  IF v_epoch IS NULL OR v_reset_at IS NULL THEN
    RAISE EXCEPTION 'Configurazione del contatore non disponibile; azzeramento annullato.';
  END IF;

  DELETE FROM public.nostratopus_client_traffic
  WHERE true;

  GET DIAGNOSTICS v_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'epoch', v_epoch,
    'reset_at', v_reset_at,
    'deleted_rows', v_deleted
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.nostratopus_admin_client_traffic_reset() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.nostratopus_admin_client_traffic_reset() TO authenticated;
