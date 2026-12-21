-- Vullex can preview all non-Forbidden compact TCG art while using the authorized Testing mode.
drop policy if exists "Signed-in users can read compact Topoloni Goat thumbnails"
  on storage.objects;

create policy "Signed-in users can read compact Topoloni Goat thumbnails"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'goat-thumbs'
  and (
    (select public.is_admin())
    or exists (
      select 1
      from public.collectible_cards c
      where ('goat-thumbs/' || c.storage_path) = storage.objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
          or exists (
            select 1
            from public.user_collectible_cards own
            where own.card_id = c.id
              and own.user_id = (select auth.uid())
              and own.quantity > 0
          )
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
        where ('goat-thumbs/' || c.storage_path) = storage.objects.name
          and c.rarity_key is distinct from 'forbidden'
          and c.game_type in ('troop','spell','event','commander')
      )
    )
  )
);
