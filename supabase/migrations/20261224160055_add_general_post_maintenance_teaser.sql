create table if not exists private.nostratopus_launch_teaser_campaigns (
  campaign_key text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists private.nostratopus_launch_teaser_views (
  campaign_key text not null references private.nostratopus_launch_teaser_campaigns(campaign_key) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seen_at timestamptz not null default clock_timestamp(),
  primary key (campaign_key, user_id)
);

alter table private.nostratopus_launch_teaser_campaigns enable row level security;
alter table private.nostratopus_launch_teaser_views enable row level security;
revoke all on table private.nostratopus_launch_teaser_campaigns from anon, authenticated;
revoke all on table private.nostratopus_launch_teaser_views from anon, authenticated;

insert into private.nostratopus_launch_teaser_campaigns (campaign_key, enabled)
values ('general_post_maintenance_2026', false)
on conflict (campaign_key) do nothing;

create or replace function public.nostratopus_claim_launch_teaser()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_inserted integer := 0;
begin
  if v_user_id is null or not coalesce(private.nostratopus_access_allowed(), false) then
    return jsonb_build_object('show', false);
  end if;

  insert into private.nostratopus_launch_teaser_views (campaign_key, user_id)
  select 'general_post_maintenance_2026', v_user_id
  where exists (
    select 1
    from private.nostratopus_launch_teaser_campaigns as campaign
    where campaign.campaign_key = 'general_post_maintenance_2026'
      and campaign.enabled is true
  )
  on conflict (campaign_key, user_id) do nothing;

  get diagnostics v_inserted = row_count;
  return jsonb_build_object('show', v_inserted = 1);
end;
$function$;

create or replace function public.nostratopus_admin_get_launch_teaser_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enabled boolean;
  v_updated_at timestamptz;
  v_viewer_count bigint;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.'
      using errcode = '42501';
  end if;

  select campaign.enabled, campaign.updated_at
    into v_enabled, v_updated_at
  from private.nostratopus_launch_teaser_campaigns as campaign
  where campaign.campaign_key = 'general_post_maintenance_2026';

  select count(*) into v_viewer_count
  from private.nostratopus_launch_teaser_views as views
  where views.campaign_key = 'general_post_maintenance_2026';

  return jsonb_build_object(
    'campaign_key', 'general_post_maintenance_2026',
    'enabled', coalesce(v_enabled, false),
    'viewer_count', coalesce(v_viewer_count, 0),
    'updated_at', v_updated_at
  );
end;
$function$;

create or replace function public.nostratopus_admin_set_launch_teaser_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enabled boolean;
  v_updated_at timestamptz;
  v_viewer_count bigint;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.'
      using errcode = '42501';
  end if;

  insert into private.nostratopus_launch_teaser_campaigns (
    campaign_key, enabled, updated_at, updated_by
  )
  values (
    'general_post_maintenance_2026',
    coalesce(p_enabled, false),
    clock_timestamp(),
    auth.uid()
  )
  on conflict (campaign_key) do update
    set enabled = excluded.enabled,
        updated_at = excluded.updated_at,
        updated_by = excluded.updated_by
  returning enabled, updated_at into v_enabled, v_updated_at;

  select count(*) into v_viewer_count
  from private.nostratopus_launch_teaser_views as views
  where views.campaign_key = 'general_post_maintenance_2026';

  return jsonb_build_object(
    'campaign_key', 'general_post_maintenance_2026',
    'enabled', v_enabled,
    'viewer_count', coalesce(v_viewer_count, 0),
    'updated_at', v_updated_at
  );
end;
$function$;

revoke all on function public.nostratopus_claim_launch_teaser() from public, anon;
revoke all on function public.nostratopus_admin_get_launch_teaser_status() from public, anon;
revoke all on function public.nostratopus_admin_set_launch_teaser_enabled(boolean) from public, anon;
grant execute on function public.nostratopus_claim_launch_teaser() to authenticated;
grant execute on function public.nostratopus_admin_get_launch_teaser_status() to authenticated;
grant execute on function public.nostratopus_admin_set_launch_teaser_enabled(boolean) to authenticated;
