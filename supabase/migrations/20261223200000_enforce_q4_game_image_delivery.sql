ALTER TABLE public.collectible_pack_settings
  ALTER COLUMN game_image_quality SET DEFAULT 'q4';

UPDATE public.collectible_pack_settings
SET game_image_quality = 'q4',
    updated_at = now()
WHERE id = 1
  AND game_image_quality IS DISTINCT FROM 'q4';

ALTER TABLE public.collectible_pack_settings
  DROP CONSTRAINT IF EXISTS collectible_pack_settings_game_image_quality_check;

ALTER TABLE public.collectible_pack_settings
  ADD CONSTRAINT collectible_pack_settings_game_image_quality_check
  CHECK (game_image_quality = 'q4');
