-- Make collectible card images private.
-- Authenticated players can sign only their own card art; admins can access
-- the full archive. Pack cover, fighter sprites, and the latest Special reveal
-- remain visible to signed-in users because those are app-wide assets.

update storage.buckets
set public = false
where id = 'collectible-cards';

drop policy if exists "Signed-in users can read authorized collectible assets" on storage.objects;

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
  )
);

do $$
begin
  if not exists (
    select 1
    from storage.buckets
    where id = 'collectible-cards'
      and public = false
  ) then
    raise exception 'Il bucket collectible-cards non risulta privato.';
  end if;
end;
$$;