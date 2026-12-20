-- Restrict the base collectible catalogue to administrators, Vullex's
-- dedicated read-only preview, and cards already owned by the signed-in player.
-- Personal quantities remain in user_collectible_cards and are not modified.
-- Pack opening continues through SECURITY DEFINER server functions, which
-- select from collectible_cards and return only the cards just drawn.

drop policy if exists "Signed-in players can view collectible cards"
  on public.collectible_cards;

create policy "Players can view owned cards and authorized previews"
  on public.collectible_cards
  for select
  to authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1
      from public.profiles p
      where p.id = (select auth.uid())
        and lower(btrim(p.username)) = 'vullex'
    )
    or exists (
      select 1
      from public.user_collectible_cards own
      where own.card_id = collectible_cards.id
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
  );
