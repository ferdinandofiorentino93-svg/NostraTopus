-- Resume auction deadlines from the planned end of timed maintenance,
-- even when no request happens at the exact maintenance end timestamp.

create or replace function private.sync_collectible_auction_timers()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_maintenance_enabled boolean := false;
  v_maintenance_ends_at timestamptz;
  v_maintenance boolean := false;
  v_resume_at timestamptz;
  v_affected integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(913202612, 1);

  select
    coalesce(control.maintenance_enabled, false),
    control.maintenance_ends_at
  into v_maintenance_enabled, v_maintenance_ends_at
  from private.site_access_control control
  where control.id is true;

  v_maintenance := v_maintenance_enabled
    and (
      v_maintenance_ends_at is null
      or v_maintenance_ends_at > v_now
    );

  -- Manual reopening resumes immediately. For timed maintenance, anchor the
  -- restored deadline to the configured maintenance_ends_at timestamp.
  v_resume_at := case
    when v_maintenance_enabled
      and v_maintenance_ends_at is not null
      and v_maintenance_ends_at <= v_now
    then v_maintenance_ends_at
    else v_now
  end;

  if v_maintenance then
    update public.collectible_auctions
    set maintenance_paused_remaining_seconds =
          greatest(0, pg_catalog.ceil(extract(epoch from (ends_at - v_now))))::bigint,
        maintenance_paused_at = v_now
    where status = 'active'
      and maintenance_paused_remaining_seconds is null;
  else
    update public.collectible_auctions
    set ends_at = v_resume_at + pg_catalog.make_interval(
          secs => maintenance_paused_remaining_seconds::double precision
        ),
        maintenance_paused_remaining_seconds = null,
        maintenance_paused_at = null
    where status = 'active'
      and maintenance_paused_remaining_seconds is not null;
  end if;

  get diagnostics v_affected = row_count;
  return v_affected;
end;
$function$;
