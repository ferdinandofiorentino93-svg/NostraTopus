-- During site maintenance, unauthenticated visitors must be blocked too.
-- Keep the configured administrator bypass and automatic scheduled reopening.

create or replace function private.nostratopus_access_allowed()
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
    (
      select
        not (
          coalesce(control.maintenance_enabled, false)
          and (
            control.maintenance_ends_at is null
            or control.maintenance_ends_at > statement_timestamp()
          )
        )
        or (
          auth.uid() is not null
          and auth.uid() = control.bypass_user_id
        )
      from private.site_access_control as control
      where control.id is true
    ),
    true
  );
$function$;
