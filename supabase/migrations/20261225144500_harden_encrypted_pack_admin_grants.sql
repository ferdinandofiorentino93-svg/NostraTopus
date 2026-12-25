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

  insert into private.nostratopus_encrypted_card_pack_downloads as downloads (
    user_id, pack_id, additional_downloads, last_granted_at, last_granted_by
  )
  values (p_user_id, v_pack_id, 1, pg_catalog.clock_timestamp(), auth.uid())
  on conflict (user_id, pack_id) do update
    set additional_downloads = downloads.additional_downloads + 1,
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
