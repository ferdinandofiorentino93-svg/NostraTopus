alter table public.collectible_pack_settings
  drop constraint if exists collectible_pack_settings_game_image_quality_check;

alter table public.collectible_pack_settings
  add constraint collectible_pack_settings_game_image_quality_check
  check (game_image_quality in ('q50', 'q10', 'q4'));

drop policy if exists "Signed-in users can read authorized Q4 game images" on storage.objects;

create policy "Signed-in users can read authorized Q4 game images"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'game-q4'
  and (
    (select is_admin())
    or exists (
      select 1
      from latest_special_find sf
      where sf.singleton = true
        and ('game-q4/' || sf.storage_path) = objects.name
    )
    or exists (
      select 1
      from collectible_cards c
      join user_collectible_cards own on own.card_id = c.id
      where ('game-q4/' || c.storage_path) = objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
    or exists (
      select 1
      from collectible_cards c
      where ('game-q4/' || c.storage_path) = objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
        )
    )
    or (
      exists (
        select 1
        from profiles p
        where p.id = (select auth.uid())
          and lower(btrim(p.username)) = 'vullex'
      )
      and exists (
        select 1
        from collectible_cards c
        where ('game-q4/' || c.storage_path) = objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);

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
        or objects.name like 'game-q4/%'
      );
end;
$function$;

revoke all on function public.admin_list_game_image_variants(text[]) from public;
revoke all on function public.admin_list_game_image_variants(text[]) from anon;
grant execute on function public.admin_list_game_image_variants(text[]) to authenticated;
