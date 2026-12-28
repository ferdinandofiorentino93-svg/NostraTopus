-- Let Bera and KumaLibre access NostraTopus from 06:00 during nightly maintenance.
-- The global nightly window remains 01:00-08:00 Europe/Rome for everyone else.
-- Manual maintenance (maintenance_enabled) is intentionally unaffected.

create table if not exists private.site_maintenance_user_exceptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nightly_maintenance_ends_at time without time zone not null default time '06:00',
  note text,
  created_at timestamptz not null default pg_catalog.statement_timestamp(),
  updated_at timestamptz not null default pg_catalog.statement_timestamp()
);

alter table private.site_maintenance_user_exceptions enable row level security;

revoke all on table private.site_maintenance_user_exceptions from public, anon, authenticated;

insert into private.site_maintenance_user_exceptions (
  user_id,
  nightly_maintenance_ends_at,
  note
)
select
  profile.id,
  time '06:00',
  'Manutenzione notturna terminata alle 06:00 Europe/Rome su richiesta amministratore.'
from public.profiles as profile
where lower(profile.username) in ('bera', 'kumalibre')
on conflict (user_id) do update
set
  nightly_maintenance_ends_at = excluded.nightly_maintenance_ends_at,
  note = excluded.note,
  updated_at = pg_catalog.statement_timestamp();

create or replace function private.site_is_in_maintenance(
  p_at timestamptz default pg_catalog.statement_timestamp()
)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
    (
      select
        (
          coalesce(control.maintenance_enabled, false)
          and (
            control.maintenance_ends_at is null
            or control.maintenance_ends_at > coalesce(p_at, pg_catalog.statement_timestamp())
          )
        )
        or (
          coalesce(control.nightly_maintenance_enabled, true)
          and (coalesce(p_at, pg_catalog.statement_timestamp()) at time zone 'Europe/Rome')::time >= time '01:00'
          and (coalesce(p_at, pg_catalog.statement_timestamp()) at time zone 'Europe/Rome')::time < time '08:00'
          and not exists (
            select 1
            from private.site_maintenance_user_exceptions as exception
            where exception.user_id = auth.uid()
              and (coalesce(p_at, pg_catalog.statement_timestamp()) at time zone 'Europe/Rome')::time
                >= exception.nightly_maintenance_ends_at
          )
        )
      from private.site_access_control as control
      where control.id is true
    ),
    false
  );
$function$;
