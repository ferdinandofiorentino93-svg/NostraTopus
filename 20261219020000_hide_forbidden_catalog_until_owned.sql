-- Hide the Forbidden card metadata until the player legitimately owns it.
-- Standard collectible cards remain visible to all authenticated players.
-- Admin catalog access remains unchanged.

drop policy if exists "Signed-in players can view collectible cards"
  on public.collectible_cards;

create policy "Signed-in players can view collectible cards"
  on public.collectible_cards
  for select
  to authenticated
  using (
    rarity_key is distinct from 'forbidden'
    or (select public.is_admin())
    or exists (
      select 1
      from public.user_collectible_cards own
      where own.card_id = collectible_cards.id
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
  );
