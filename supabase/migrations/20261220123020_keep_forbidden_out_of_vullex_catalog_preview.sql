-- Keep Vullex's catalogue preview aligned with the existing Storage rule:
-- Forbidden metadata is not exposed through preview unless Vullex owns it.
drop policy if exists "Players can view owned cards and authorized previews"
  on public.collectible_cards;

create policy "Players can view owned cards and authorized previews"
  on public.collectible_cards
  for select
  to authenticated
  using (
    (select public.is_admin())
    or (
      collectible_cards.rarity_key is distinct from 'forbidden'
      and exists (
        select 1
        from public.profiles p
        where p.id = (select auth.uid())
          and lower(btrim(p.username)) = 'vullex'
      )
    )
    or exists (
      select 1
      from public.user_collectible_cards own
      where own.card_id = collectible_cards.id
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
  );
