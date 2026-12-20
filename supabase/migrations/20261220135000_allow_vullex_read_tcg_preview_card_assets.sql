-- Allow the dedicated TCG preview account to read every non-Forbidden card image.
-- This mirrors the existing card-row preview access and does not grant writes or bucket listing.
drop policy if exists "Signed-in users can read authorized collectible assets" on storage.objects;

create policy "Signed-in users can read authorized collectible assets"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (
    (select is_admin())
    or name like 'pack/%'
    or name like 'fighter/%'
    or exists (
      select 1
      from latest_special_find sf
      where sf.singleton = true
        and sf.storage_path = objects.name
    )
    or exists (
      select 1
      from collectible_cards c
      join user_collectible_cards own on own.card_id = c.id
      where c.storage_path = objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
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
        where c.storage_path = objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);
