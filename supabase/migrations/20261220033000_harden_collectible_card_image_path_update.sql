grant update (storage_path) on public.latest_special_find to authenticated;

drop policy if exists "Admins update latest Special find storage path"
  on public.latest_special_find;
create policy "Admins update latest Special find storage path"
  on public.latest_special_find
  for update
  to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create or replace function public.update_collectible_card_storage_path(
  p_card_id uuid,
  p_storage_path text
)
returns text
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_old_path text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Solo un amministratore può aggiornare il percorso di un''immagine.'
      using errcode = '42501';
  end if;

  if p_storage_path is null or pg_catalog.btrim(p_storage_path) = '' then
    raise exception 'Il nuovo percorso dell''immagine non è valido.';
  end if;

  if not exists (
    select 1
    from storage.objects
    where bucket_id = 'collectible-cards'
      and name = p_storage_path
  ) then
    raise exception 'L''immagine ottimizzata non è presente nello spazio di archiviazione.';
  end if;

  select storage_path
    into v_old_path
  from public.collectible_cards
  where id = p_card_id
  for update;

  if not found then
    raise exception 'Carta non trovata.';
  end if;

  update public.collectible_cards
  set storage_path = p_storage_path,
      updated_at = pg_catalog.now()
  where id = p_card_id;

  update public.latest_special_find
  set storage_path = p_storage_path
  where storage_path = v_old_path;

  return v_old_path;
end;
$function$;

revoke all on function public.update_collectible_card_storage_path(uuid, text)
  from public, anon, authenticated;
grant execute on function public.update_collectible_card_storage_path(uuid, text)
  to authenticated;
