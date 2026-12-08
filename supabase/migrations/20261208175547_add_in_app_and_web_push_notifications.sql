create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  notification_type text not null check (notification_type in ('new_bet', 'new_prediction')),
  title text not null,
  body text not null,
  reference_type text not null check (reference_type in ('bet', 'prediction')),
  reference_id uuid not null,
  read_at timestamptz,
  push_sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists user_notifications_user_created_idx
  on public.user_notifications(user_id, created_at desc);
create index if not exists user_notifications_unread_idx
  on public.user_notifications(user_id) where read_at is null;

create table if not exists public.notification_settings (
  id integer primary key check (id = 1),
  vapid_public_key text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  user_agent text,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions(user_id) where enabled = true;

alter table public.user_notifications enable row level security;
alter table public.notification_settings enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "Users read their own notifications" on public.user_notifications;
create policy "Users read their own notifications"
  on public.user_notifications for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users mark their own notifications read" on public.user_notifications;
create policy "Users mark their own notifications read"
  on public.user_notifications for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Authenticated users read push config" on public.notification_settings;
create policy "Authenticated users read push config"
  on public.notification_settings for select to authenticated using (true);

revoke all on table public.user_notifications from anon, authenticated;
grant select on table public.user_notifications to authenticated;
grant update (read_at) on table public.user_notifications to authenticated;

revoke all on table public.notification_settings from anon, authenticated;
grant select on table public.notification_settings to authenticated;

revoke all on table public.push_subscriptions from anon, authenticated;
grant all on table public.user_notifications to service_role;
grant all on table public.notification_settings to service_role;
grant all on table public.push_subscriptions to service_role;

create or replace function public.nt_store_push_config(
  p_private_jwk jsonb,
  p_public_key text,
  p_service_key text,
  p_project_url text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_secret_id uuid;
begin
  if p_private_jwk is null
     or nullif(trim(p_public_key), '') is null
     or nullif(trim(p_service_key), '') is null
     or nullif(trim(p_project_url), '') is null then
    raise exception 'Configurazione notifiche incompleta.';
  end if;

  select id into v_secret_id
  from vault.secrets
  where name = 'nostratopus_vapid_private_jwk'
  limit 1;

  if v_secret_id is null then
    perform vault.create_secret(
      p_private_jwk::text,
      'nostratopus_vapid_private_jwk',
      'Chiave privata VAPID per le notifiche push di NostraTopus'
    );
  else
    perform vault.update_secret(
      v_secret_id,
      p_private_jwk::text,
      'nostratopus_vapid_private_jwk',
      'Chiave privata VAPID per le notifiche push di NostraTopus'
    );
  end if;

  select id into v_secret_id
  from vault.secrets
  where name = 'nostratopus_supabase_secret_key'
  limit 1;

  if v_secret_id is null then
    perform vault.create_secret(
      p_service_key,
      'nostratopus_supabase_secret_key',
      'Chiave server usata dal webhook interno delle notifiche'
    );
  else
    perform vault.update_secret(
      v_secret_id,
      p_service_key,
      'nostratopus_supabase_secret_key',
      'Chiave server usata dal webhook interno delle notifiche'
    );
  end if;

  select id into v_secret_id
  from vault.secrets
  where name = 'nostratopus_supabase_url'
  limit 1;

  if v_secret_id is null then
    perform vault.create_secret(
      rtrim(p_project_url, '/'),
      'nostratopus_supabase_url',
      'URL del progetto Supabase per il webhook push'
    );
  else
    perform vault.update_secret(
      v_secret_id,
      rtrim(p_project_url, '/'),
      'nostratopus_supabase_url',
      'URL del progetto Supabase per il webhook push'
    );
  end if;

  insert into public.notification_settings (id, vapid_public_key, updated_at)
  values (1, p_public_key, now())
  on conflict (id) do update
    set vapid_public_key = excluded.vapid_public_key,
        updated_at = now();
end;
$function$;

create or replace function public.nt_get_push_vapid_private()
returns jsonb
language sql
security definer
set search_path to ''
as $function$
  select decrypted_secret::jsonb
  from vault.decrypted_secrets
  where name = 'nostratopus_vapid_private_jwk'
  limit 1;
$function$;

revoke all on function public.nt_store_push_config(jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.nt_store_push_config(jsonb, text, text, text) to service_role;
revoke all on function public.nt_get_push_vapid_private() from public, anon, authenticated;
grant execute on function public.nt_get_push_vapid_private() to service_role;

create or replace function private.notify_new_bet()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if new.status = 'open' then
    insert into public.user_notifications (
      user_id, notification_type, title, body, reference_type, reference_id
    )
    select
      p.id,
      'new_bet',
      'Nuova scommessa',
      'È stata pubblicata una nuova scommessa: ' || new.title,
      'bet',
      new.id
    from public.profiles p
    where p.id is distinct from new.created_by;
  end if;
  return new;
end;
$function$;

create or replace function private.notify_new_prediction()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_was_published boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_was_published := coalesce(old.published, false);
  end if;

  if new.published = true and v_was_published = false then
    insert into public.user_notifications (
      user_id, notification_type, title, body, reference_type, reference_id
    )
    select
      p.id,
      'new_prediction',
      'Nuova previsione',
      'È disponibile una nuova previsione: ' || new.title,
      'prediction',
      new.id
    from public.profiles p
    where p.id is distinct from new.created_by;
  end if;
  return new;
end;
$function$;

create or replace function private.dispatch_user_notification_push()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_project_url text;
  v_secret_key text;
begin
  select decrypted_secret into v_project_url
  from vault.decrypted_secrets
  where name = 'nostratopus_supabase_url'
  limit 1;

  select decrypted_secret into v_secret_key
  from vault.decrypted_secrets
  where name = 'nostratopus_supabase_secret_key'
  limit 1;

  if nullif(v_project_url, '') is null or nullif(v_secret_key, '') is null then
    return new;
  end if;

  perform net.http_post(
    url := rtrim(v_project_url, '/') || '/functions/v1/nostratopus-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', v_secret_key,
      'Authorization', 'Bearer ' || v_secret_key
    ),
    body := jsonb_build_object('notification_id', new.id),
    timeout_milliseconds := 5000
  );

  return new;
end;
$function$;

drop trigger if exists notify_users_after_new_bet on public.betting_questions;
create trigger notify_users_after_new_bet
  after insert on public.betting_questions
  for each row execute function private.notify_new_bet();

drop trigger if exists notify_users_after_new_prediction on public.questions;
create trigger notify_users_after_new_prediction
  after insert or update of published on public.questions
  for each row execute function private.notify_new_prediction();

drop trigger if exists dispatch_push_after_notification on public.user_notifications;
create trigger dispatch_push_after_notification
  after insert on public.user_notifications
  for each row execute function private.dispatch_user_notification_push();

do $publication$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'user_notifications'
     ) then
    execute 'alter publication supabase_realtime add table public.user_notifications';
  end if;
end;
$publication$;
