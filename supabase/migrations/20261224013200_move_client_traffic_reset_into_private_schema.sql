create or replace function private.nostratopus_admin_client_traffic_reset_impl()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_epoch uuid;
  v_reset_at timestamptz;
  v_deleted bigint;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.'
      using errcode = '42501';
  end if;

  update private.nostratopus_client_traffic_control as control
  set epoch = gen_random_uuid(),
      reset_at = clock_timestamp(),
      reset_by = auth.uid()
  where control.id is true
  returning control.epoch, control.reset_at
    into v_epoch, v_reset_at;

  delete from public.nostratopus_client_traffic;

  get diagnostics v_deleted = row_count;
  return jsonb_build_object(
    'ok', true,
    'epoch', v_epoch,
    'reset_at', v_reset_at,
    'deleted_rows', v_deleted
  );
end;
$function$;

revoke all on function private.nostratopus_admin_client_traffic_reset_impl() from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.nostratopus_admin_client_traffic_reset_impl() to authenticated;

create or replace function public.nostratopus_admin_client_traffic_reset()
returns jsonb
language sql
security invoker
set search_path = pg_catalog
as $function$
  select private.nostratopus_admin_client_traffic_reset_impl();
$function$;

revoke all on function public.nostratopus_admin_client_traffic_reset() from public, anon;
grant execute on function public.nostratopus_admin_client_traffic_reset() to authenticated;
