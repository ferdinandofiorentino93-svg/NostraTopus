create table if not exists private.nostratopus_encrypted_card_pack_downloads (
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete cascade,
  downloaded_at timestamptz,
  pending_token_hash text,
  pending_expires_at timestamptz,
  additional_downloads integer not null default 0 check (additional_downloads >= 0),
  last_attempt_at timestamptz,
  last_granted_at timestamptz,
  last_granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, pack_id),
  check ((pending_token_hash is null) = (pending_expires_at is null))
);

revoke all on table private.nostratopus_encrypted_card_pack_downloads from public, anon, authenticated;

create or replace function public.claim_encrypted_card_pack_download(p_pack_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_row private.nostratopus_encrypted_card_pack_downloads%rowtype;
  v_token text;
  v_status text;
begin
  if v_user_id is null then
    raise exception 'Sessione non valida.' using errcode = '28000';
  end if;
  if p_pack_id is null then
    raise exception 'Pacchetto non valido.' using errcode = '22023';
  end if;

  insert into private.nostratopus_encrypted_card_pack_downloads (user_id, pack_id)
  values (v_user_id, p_pack_id)
  on conflict (user_id, pack_id) do nothing;

  select * into v_row
  from private.nostratopus_encrypted_card_pack_downloads
  where user_id = v_user_id and pack_id = p_pack_id
  for update;

  if v_row.pending_expires_at is not null
     and v_row.pending_expires_at > pg_catalog.clock_timestamp() then
    return pg_catalog.jsonb_build_object('allowed', false, 'status', 'pending');
  end if;

  if v_row.downloaded_at is not null then
    if v_row.additional_downloads <= 0 then
      return pg_catalog.jsonb_build_object('allowed', false, 'status', 'already_downloaded');
    end if;
    update private.nostratopus_encrypted_card_pack_downloads
    set additional_downloads = additional_downloads - 1
    where user_id = v_user_id and pack_id = p_pack_id;
    v_status := 'admin_grant';
  else
    v_status := 'first_download';
  end if;

  v_token := pg_catalog.gen_random_uuid()::text;
  update private.nostratopus_encrypted_card_pack_downloads
  set pending_token_hash = pg_catalog.encode(extensions.digest(v_token, 'sha256'), 'hex'),
      pending_expires_at = pg_catalog.clock_timestamp() + interval '15 minutes',
      last_attempt_at = pg_catalog.clock_timestamp(),
      updated_at = pg_catalog.clock_timestamp()
  where user_id = v_user_id and pack_id = p_pack_id;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'status', v_status,
    'download_token', v_token
  );
end;
$function$;

create or replace function public.complete_encrypted_card_pack_download(
  p_pack_id uuid,
  p_download_token text
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_updated integer;
begin
  if v_user_id is null then
    raise exception 'Sessione non valida.' using errcode = '28000';
  end if;
  if p_pack_id is null or p_download_token is null or length(p_download_token) > 128 then
    return false;
  end if;

  update private.nostratopus_encrypted_card_pack_downloads
  set downloaded_at = pg_catalog.clock_timestamp(),
      pending_token_hash = null,
      pending_expires_at = null,
      updated_at = pg_catalog.clock_timestamp()
  where user_id = v_user_id
    and pack_id = p_pack_id
    and pending_token_hash = pg_catalog.encode(extensions.digest(p_download_token, 'sha256'), 'hex')
    and pending_expires_at > pg_catalog.clock_timestamp();

  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$function$;

create or replace function public.nostratopus_admin_grant_encrypted_card_pack_download(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_pack_id uuid;
  v_username text;
  v_remaining integer;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'Seleziona un utente valido.' using errcode = '22023';
  end if;

  select id into v_pack_id
  from public.nostratopus_encrypted_card_packs
  where is_active is true
  order by created_at desc
  limit 1;

  if v_pack_id is null then
    raise exception 'Non è disponibile un pacchetto cifrato attivo.';
  end if;

  select username into v_username
  from public.profiles
  where id = p_user_id;

  if v_username is null then
    raise exception 'Utente non trovato.' using errcode = '22023';
  end if;

  insert into private.nostratopus_encrypted_card_pack_downloads (
    user_id, pack_id, additional_downloads, last_granted_at, last_granted_by
  )
  values (p_user_id, v_pack_id, 1, pg_catalog.clock_timestamp(), auth.uid())
  on conflict (user_id, pack_id) do update
    set additional_downloads = private.nostratopus_encrypted_card_pack_downloads.additional_downloads + 1,
        last_granted_at = pg_catalog.clock_timestamp(),
        last_granted_by = auth.uid(),
        updated_at = pg_catalog.clock_timestamp()
  returning additional_downloads into v_remaining;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'username', v_username,
    'additional_downloads', v_remaining
  );
end;
$function$;

create or replace function public.nostratopus_admin_get_encrypted_card_pack_downloads()
returns table (
  user_id uuid,
  username text,
  downloaded_at timestamptz,
  additional_downloads integer,
  pending_expires_at timestamptz
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_pack_id uuid;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Accesso riservato all''amministratore.' using errcode = '42501';
  end if;

  select id into v_pack_id
  from public.nostratopus_encrypted_card_packs
  where is_active is true
  order by created_at desc
  limit 1;

  return query
    select p.id, p.username, d.downloaded_at,
           coalesce(d.additional_downloads, 0),
           d.pending_expires_at
    from public.profiles p
    left join private.nostratopus_encrypted_card_pack_downloads d
      on d.user_id = p.id and d.pack_id = v_pack_id
    order by p.username;
end;
$function$;

revoke all on function public.claim_encrypted_card_pack_download(uuid) from public, anon;
revoke all on function public.complete_encrypted_card_pack_download(uuid, text) from public, anon;
revoke all on function public.nostratopus_admin_grant_encrypted_card_pack_download(uuid) from public, anon;
revoke all on function public.nostratopus_admin_get_encrypted_card_pack_downloads() from public, anon;

grant execute on function public.claim_encrypted_card_pack_download(uuid) to authenticated;
grant execute on function public.complete_encrypted_card_pack_download(uuid, text) to authenticated;
grant execute on function public.nostratopus_admin_grant_encrypted_card_pack_download(uuid) to authenticated;
grant execute on function public.nostratopus_admin_get_encrypted_card_pack_downloads() to authenticated;
