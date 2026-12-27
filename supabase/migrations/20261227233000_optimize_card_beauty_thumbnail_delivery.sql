-- Keep card beauty voting lightweight: expose only the small thumbnails
-- of the eight cards participating in the active global duel batch.
-- This avoids downloading the full encrypted Q4 archive just to vote.

create or replace function public.can_read_active_card_beauty_thumbnail(
  p_object_name text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    auth.uid() is not null
    and exists (
      select 1
      from public.card_beauty_multiplayer_state s
      join public.card_beauty_multiplayer_duels d
        on d.tournament_id = s.tournament_id
       and d.round_number = s.round_number
       and d.batch_number = s.batch_number
       and d.status = 'active'
      join public.collectible_cards c
        on c.id = d.card_a_id
        or c.id = d.card_b_id
      where s.singleton = true
        and s.status = 'active'
        and pg_catalog.lower(pg_catalog.btrim(c.rarity_key)) <> 'forbidden'
        and p_object_name = 'thumbs/' || c.storage_path
    );
$function$;

revoke all on function public.can_read_active_card_beauty_thumbnail(text)
  from public, anon, authenticated;
grant execute on function public.can_read_active_card_beauty_thumbnail(text)
  to authenticated;

drop policy if exists "Signed-in users can read active card beauty thumbnails"
  on storage.objects;
create policy "Signed-in users can read active card beauty thumbnails"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'collectible-cards'
    and (storage.foldername(name))[1] = 'thumbs'
    and public.can_read_active_card_beauty_thumbnail(name)
  );
