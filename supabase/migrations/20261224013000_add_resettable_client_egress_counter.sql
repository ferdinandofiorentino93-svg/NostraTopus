create table if not exists private.nostratopus_client_traffic_control (
  id boolean primary key default true check (id is true),
  epoch uuid not null default gen_random_uuid(),
  reset_at timestamptz not null default now(),
  reset_by uuid references auth.users(id) on delete set null
);

alter table private.nostratopus_client_traffic_control enable row level security;
revoke all on table private.nostratopus_client_traffic_control from public, anon, authenticated;

insert into private.nostratopus_client_traffic_control (id)
values (true)
on conflict (id) do nothing;

create or replace function public.nostratopus_client_traffic_epoch()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private, auth
as $function$
declare
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per leggere lo stato del contatore.'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'epoch', control.epoch,
    'reset_at', control.reset_at
  )
  into v_result
  from private.nostratopus_client_traffic_control as control
  where control.id is true;

  return v_result;
end;
$function$;

revoke all on function public.nostratopus_client_traffic_epoch() from public, anon;
grant execute on function public.nostratopus_client_traffic_epoch() to authenticated;

create or replace function public.nostratopus_submit_client_traffic(
  p_epoch uuid,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
as $function$
declare
  v_user_id uuid := auth.uid();
  v_epoch uuid;
  v_reset_at timestamptz;
  v_written integer := 0;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per registrare il traffico.'
      using errcode = '42501';
  end if;

  if p_rows is null
     or jsonb_typeof(p_rows) <> 'array'
     or jsonb_array_length(p_rows) > 500 then
    raise exception 'Batch del contatore non valido.'
      using errcode = '22023';
  end if;

  select control.epoch, control.reset_at
    into v_epoch, v_reset_at
  from private.nostratopus_client_traffic_control as control
  where control.id is true
  for share;

  if p_epoch is distinct from v_epoch then
    return jsonb_build_object('ok', false, 'stale_epoch', true);
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as item(
      device_id uuid,
      tab_id uuid,
      hour_start timestamptz,
      service text,
      direction text,
      source text,
      bytes bigint,
      request_count bigint
    )
    where item.device_id is null
       or item.tab_id is null
       or item.hour_start is null
       or item.service not in ('database', 'storage', 'auth', 'functions', 'realtime', 'other')
       or item.direction not in ('download', 'upload')
       or item.source not in ('api', 'image')
       or item.bytes is null or item.bytes < 0 or item.bytes > 1000000000000
       or item.request_count is null or item.request_count < 0 or item.request_count > 1000000000
  ) then
    raise exception 'Una o più misurazioni del contatore non sono valide.'
      using errcode = '22023';
  end if;

  insert into public.nostratopus_client_traffic (
    user_id, device_id, tab_id, hour_start, service, direction, source,
    bytes, request_count, updated_at
  )
  select
    v_user_id,
    item.device_id,
    item.tab_id,
    item.hour_start,
    item.service,
    item.direction,
    item.source,
    item.bytes,
    item.request_count,
    clock_timestamp()
  from jsonb_to_recordset(p_rows) as item(
    device_id uuid,
    tab_id uuid,
    hour_start timestamptz,
    service text,
    direction text,
    source text,
    bytes bigint,
    request_count bigint
  )
  on conflict (user_id, device_id, tab_id, hour_start, service, direction, source)
  do update set
    bytes = excluded.bytes,
    request_count = excluded.request_count,
    updated_at = excluded.updated_at;

  get diagnostics v_written = row_count;
  return jsonb_build_object('ok', true, 'written', v_written, 'epoch', v_epoch);
end;
$function$;

revoke all on function public.nostratopus_submit_client_traffic(uuid, jsonb) from public, anon;
grant execute on function public.nostratopus_submit_client_traffic(uuid, jsonb) to authenticated;

create or replace function public.nostratopus_admin_client_traffic_reset()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private, auth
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

revoke all on function public.nostratopus_admin_client_traffic_reset() from public, anon;
grant execute on function public.nostratopus_admin_client_traffic_reset() to authenticated;

-- The client counter must submit data through the epoch-aware RPC. This makes
-- queued measurements from before an administrative reset impossible to replay.
revoke insert, update, delete on public.nostratopus_client_traffic from anon, authenticated;
grant select on public.nostratopus_client_traffic to authenticated;
