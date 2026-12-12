-- Supabase secret API keys are not JWTs. For pg_net webhooks send
-- the secret key only in apikey; do not put it in Authorization: Bearer.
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
      'apikey', v_secret_key
    ),
    body := jsonb_build_object('notification_id', new.id),
    timeout_milliseconds := 5000
  );

  return new;
end;
$function$;
