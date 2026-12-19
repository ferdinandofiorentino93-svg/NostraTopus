-- Reuse the same authorization rules while avoiding duplicate permissive SELECT policies.

-- collectible_cards: merge admin visibility into the signed-in read policy.
DROP POLICY "Admins manage collectible cards" ON public.collectible_cards;
DROP POLICY "Signed-in players can view collectible cards" ON public.collectible_cards;

CREATE POLICY "Signed-in players can view collectible cards"
ON public.collectible_cards
FOR SELECT
TO authenticated
USING (
  rarity_key IS DISTINCT FROM 'forbidden'
  OR (SELECT public.is_admin())
  OR EXISTS (
    SELECT 1
    FROM public.user_collectible_cards own
    WHERE own.card_id = collectible_cards.id
      AND own.user_id = (SELECT auth.uid())
      AND own.quantity > 0
  )
);

CREATE POLICY "Admins insert collectible cards"
ON public.collectible_cards
FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update collectible cards"
ON public.collectible_cards
FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete collectible cards"
ON public.collectible_cards
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin()));

-- collectible_pack_settings: authenticated SELECT is already open to all signed-in users.
DROP POLICY "Admins manage collectible pack settings" ON public.collectible_pack_settings;

CREATE POLICY "Admins insert collectible pack settings"
ON public.collectible_pack_settings
FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update collectible pack settings"
ON public.collectible_pack_settings
FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete collectible pack settings"
ON public.collectible_pack_settings
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin()));

-- fighter_sprite_assets: the existing public SELECT policy already includes admins.
DROP POLICY "Admins manage fighter sprite assets" ON public.fighter_sprite_assets;

CREATE POLICY "Admins insert fighter sprite assets"
ON public.fighter_sprite_assets
FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update fighter sprite assets"
ON public.fighter_sprite_assets
FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete fighter sprite assets"
ON public.fighter_sprite_assets
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin()));

-- question_solutions: explicitly preserve admin visibility in the existing player SELECT policy.
DROP POLICY "Completed published solutions are visible to signed-in players" ON public.question_solutions;
DROP POLICY "Only admins can view or manage solutions" ON public.question_solutions;

CREATE POLICY "Completed published solutions are visible to signed-in players"
ON public.question_solutions
FOR SELECT
TO authenticated
USING (
  (SELECT public.is_admin())
  OR EXISTS (
    SELECT 1
    FROM public.questions q
    WHERE q.id = question_solutions.question_id
      AND q.published IS TRUE
      AND q.closes_at IS NOT NULL
      AND q.closes_at <= now()
  )
);

CREATE POLICY "Admins insert question solutions"
ON public.question_solutions
FOR INSERT
TO authenticated
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins update question solutions"
ON public.question_solutions
FOR UPDATE
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

CREATE POLICY "Admins delete question solutions"
ON public.question_solutions
FOR DELETE
TO authenticated
USING ((SELECT public.is_admin()));

-- Evaluate auth.uid() once per statement in these RLS predicates.
DROP POLICY "community_recommendation_votes_own_read" ON public.community_recommendation_votes;
CREATE POLICY "community_recommendation_votes_own_read"
ON public.community_recommendation_votes
FOR SELECT
TO authenticated
USING ((SELECT auth.uid()) = user_id);

DROP POLICY "Players see their own wheel spins and admins see all" ON public.wheel_spins;
CREATE POLICY "Players see their own wheel spins and admins see all"
ON public.wheel_spins
FOR SELECT
TO authenticated
USING (
  user_id = (SELECT auth.uid())
  OR (SELECT public.is_admin())
);

-- Keep the more frequently used identical index; remove only the redundant copy.
DROP INDEX public.user_abilities_macumba_target_idx;
