create table if not exists public.nostratopus_client_traffic (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  tab_id uuid not null,
  hour_start timestamptz not null,
  service text not null check (service in ('database', 'storage', 'auth', 'functions', 'realtime', 'other')),
  direction text not null check (direction in ('download', 'upload')),
  source text not null check (source in ('api', 'image')),
  bytes bigint not null default 0 check (bytes >= 0 and bytes <= 1000000000000),
  request_count bigint not null default 0 check (request_count >= 0 and request_count <= 1000000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id, tab_id, hour_start, service, direction, source)
);

create index if not exists nostratopus_client_traffic_hour_idx
  on public.nostratopus_client_traffic (hour_start, service, direction, source);

alter table public.nostratopus_client_traffic enable row level security;

revoke all on table public.nostratopus_client_traffic from anon;
grant select, insert, update on table public.nostratopus_client_traffic to authenticated;

drop policy if exists "Users read own traffic or admins read all" on public.nostratopus_client_traffic;
create policy "Users read own traffic or admins read all"
  on public.nostratopus_client_traffic
  for select
  to authenticated
  using ((select auth.uid()) = user_id or (select public.is_admin()));

drop policy if exists "Users insert own traffic" on public.nostratopus_client_traffic;
create policy "Users insert own traffic"
  on public.nostratopus_client_traffic
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users update own traffic" on public.nostratopus_client_traffic;
create policy "Users update own traffic"
  on public.nostratopus_client_traffic
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create or replace function public.nostratopus_admin_client_traffic_summary(
  p_start timestamptz,
  p_end timestamptz
)
returns table (
  hour_start timestamptz,
  service text,
  direction text,
  source text,
  total_bytes bigint,
  request_count bigint,
  active_users bigint
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $function$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.'
      using errcode = '42501';
  end if;

  if p_start is null or p_end is null or p_end <= p_start or p_end - p_start > interval '31 days' then
    raise exception 'Intervallo non valido: massimo 31 giorni.'
      using errcode = '22023';
  end if;

  return query
    select
      date_trunc('hour', traffic.hour_start) as hour_start,
      traffic.service,
      traffic.direction,
      traffic.source,
      sum(traffic.bytes)::bigint as total_bytes,
      sum(traffic.request_count)::bigint as request_count,
      count(distinct traffic.user_id)::bigint as active_users
    from public.nostratopus_client_traffic as traffic
    where traffic.hour_start >= p_start
      and traffic.hour_start < p_end
    group by 1, 2, 3, 4
    order by 1, 2, 3, 4;
end;
$function$;

revoke all on function public.nostratopus_admin_client_traffic_summary(timestamptz, timestamptz) from public;
revoke all on function public.nostratopus_admin_client_traffic_summary(timestamptz, timestamptz) from anon;
grant execute on function public.nostratopus_admin_client_traffic_summary(timestamptz, timestamptz) to authenticated;

-- The Management API Egress meter is unavailable for this organization.
-- Stop its hourly failed polling now that the device-side monitor replaces it.
do $disable_old_monitor$
declare
  existing_job record;
begin
  for existing_job in
    select jobid
    from cron.job
    where command ilike '%enqueue_nostratopus_egress_monitor%'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;
end;
$disable_old_monitor$;

-- Retain 90 days of shared device measurements.
do $traffic_retention$
declare
  existing_job record;
begin
  for existing_job in
    select jobid
    from cron.job
    where jobname = 'nostratopus-client-traffic-retention'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;

  perform cron.schedule(
    'nostratopus-client-traffic-retention',
    '17 4 * * *',
    'delete from public.nostratopus_client_traffic where hour_start < now() - interval ''90 days'''
  );
end;
$traffic_retention$;
