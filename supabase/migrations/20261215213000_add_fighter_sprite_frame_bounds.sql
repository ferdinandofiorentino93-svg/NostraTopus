alter table public.fighter_sprite_assets
  add column if not exists frame_bounds jsonb not null default '[]'::jsonb;