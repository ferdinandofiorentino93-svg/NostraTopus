-- Resume auction countdowns from the actual reopening instant.
-- This matters when an expiring manual maintenance window overlaps the nightly closure.

create or replace function private.sync_collectible_auction_timers()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_maintenance boolean := false;
  v_affected integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(913202612, 1);

  v_maintenance := private.site_is_in_maintenance(v_now);

  if v_maintenance then
    update public.collectible_auctions
    set maintenance_paused_remaining_seconds =
          greatest(0, pg_catalog.ceil(extract(epoch from (ends_at - v_now))))::bigint,
        maintenance_paused_at = v_now
    where status = 'active'
      and maintenance_paused_remaining_seconds is null;
  else
    update public.collectible_auctions
    set ends_at = v_now + pg_catalog.make_interval(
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
