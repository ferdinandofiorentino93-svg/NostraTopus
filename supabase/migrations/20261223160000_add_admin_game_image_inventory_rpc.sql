create or replace function public.admin_list_game_image_variants(requested_paths text[])
returns table(asset_path text)
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $function$
begin
  if not public.is_admin() then
    raise exception 'Accesso riservato all''amministratore.'
      using errcode = '42501';
  end if;

  if coalesce(cardinality(requested_paths), 0) > 500 then
    raise exception 'Elenco immagini troppo ampio.'
      using errcode = '22023';
  end if;

  return query
    select objects.name
    from storage.objects as objects
    where objects.bucket_id = 'collectible-cards'
      and objects.name = any(coalesce(requested_paths, array[]::text[]))
      and (
        objects.name like 'game/%'
        or objects.name like 'game-q10/%'
      );
end;
$function$;

revoke all on function public.admin_list_game_image_variants(text[]) from public;
revoke all on function public.admin_list_game_image_variants(text[]) from anon;
grant execute on function public.admin_list_game_image_variants(text[]) to authenticated;
