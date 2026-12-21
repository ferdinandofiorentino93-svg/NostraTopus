-- Make only the 18 troop Profetiche and the 10 Commander preview thumbnails visible to every signed-in player.
drop policy if exists "Signed-in users can read authorized collectible thumbnails"
  on storage.objects;

create policy "Signed-in users can read authorized collectible thumbnails"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'thumbs'
  and (
    (select public.is_admin())
    or exists (
      select 1
      from public.latest_special_find sf
      where sf.singleton = true
        and ('thumbs/' || sf.storage_path) = storage.objects.name
    )
    or exists (
      select 1
      from public.collectible_cards c
      join public.user_collectible_cards own on own.card_id = c.id
      where ('thumbs/' || c.storage_path) = storage.objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
    or exists (
      select 1
      from public.collectible_cards c
      where ('thumbs/' || c.storage_path) = storage.objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
        )
    )
    or (
      exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and lower(btrim(p.username)) = 'vullex'
      )
      and exists (
        select 1
        from public.collectible_cards c
        where ('thumbs/' || c.storage_path) = storage.objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);
