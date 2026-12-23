ALTER TABLE public.collectible_pack_settings
  ALTER COLUMN game_image_quality SET DEFAULT 'q4';

UPDATE public.collectible_pack_settings
SET game_image_quality = 'q4',
    updated_at = now()
WHERE game_image_quality IS DISTINCT FROM 'q4';

ALTER TABLE public.collectible_pack_settings
  DROP CONSTRAINT IF EXISTS collectible_pack_settings_game_image_quality_check;

ALTER TABLE public.collectible_pack_settings
  ADD CONSTRAINT collectible_pack_settings_game_image_quality_check
  CHECK (game_image_quality = 'q4');

-- Bingo reveals are public to signed-in players. Grant image access only to
-- the Q4 cards whose public numbers have actually been revealed in an open round.
DROP POLICY IF EXISTS "Signed-in users can read authorized Q4 game images"
  ON storage.objects;

CREATE POLICY "Signed-in users can read authorized Q4 game images"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'collectible-cards'
  AND (storage.foldername(name))[1] = 'game-q4'
  AND (
    (SELECT public.is_admin())
    OR EXISTS (
      SELECT 1
      FROM public.latest_special_find sf
      WHERE sf.singleton = true
        AND ('game-q4/' || sf.storage_path) = storage.objects.name
    )
    OR EXISTS (
      SELECT 1
      FROM public.collectible_cards c
      JOIN public.user_collectible_cards own ON own.card_id = c.id
      WHERE ('game-q4/' || c.storage_path) = storage.objects.name
        AND own.user_id = (SELECT auth.uid())
        AND own.quantity > 0
    )
    OR EXISTS (
      SELECT 1
      FROM public.collectible_cards c
      WHERE ('game-q4/' || c.storage_path) = storage.objects.name
        AND (
          (c.game_type = 'troop' AND c.rarity_key = 'profetica')
          OR c.game_type = 'commander'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.collectible_cards c
      JOIN public.bingo_rounds r
        ON c.public_number = ANY(COALESCE(r.drawn_numbers, ARRAY[]::smallint[]))
      WHERE ('game-q4/' || c.storage_path) = storage.objects.name
        AND r.status = 'open'
    )
    OR (
      EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id = (SELECT auth.uid())
          AND lower(btrim(p.username)) = 'vullex'
      )
      AND EXISTS (
        SELECT 1
        FROM public.collectible_cards c
        WHERE ('game-q4/' || c.storage_path) = storage.objects.name
          AND c.rarity_key IS DISTINCT FROM 'forbidden'
      )
    )
  )
);
