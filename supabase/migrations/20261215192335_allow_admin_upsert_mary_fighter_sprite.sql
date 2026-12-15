-- Allow admins to replace only Mary Holmes's Fighter spritesheet in Storage.
-- Upsert requires SELECT and UPDATE in addition to the existing INSERT policy.
create policy "Admins can read Mary Fighter sprite for upsert"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and name = 'fighter/mary-holmes-spritesheet-4x4.png'
  and (select public.is_admin())
);

create policy "Admins can update Mary Fighter sprite"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'collectible-cards'
  and name = 'fighter/mary-holmes-spritesheet-4x4.png'
  and (select public.is_admin())
)
with check (
  bucket_id = 'collectible-cards'
  and name = 'fighter/mary-holmes-spritesheet-4x4.png'
  and (select public.is_admin())
);
