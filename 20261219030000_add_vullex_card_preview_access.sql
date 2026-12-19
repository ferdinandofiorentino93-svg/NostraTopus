-- Permit only Vullex to preview all non-Forbidden collectible card artwork.
-- The personal collection and all existing asset permissions remain unchanged.

drop policy if exists "Signed-in users can read authorized collectible assets"
  on storage.objects;

create policy "Signed-in users can read authorized collectible assets"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (
    (select public.is_admin())
    or name like 'pack/%'
    or name like 'fighter/%'
    or exists (
      select 1
      from public.latest_special_find sf
      where sf.singleton = true
        and sf.storage_path = storage.objects.name
    )
    or exists (
      select 1
      from public.collectible_cards c
      join public.user_collectible_cards own
        on own.card_id = c.id
      where c.storage_path = storage.objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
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
        where c.storage_path = storage.objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);
