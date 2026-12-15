create table if not exists public.fighter_sprite_assets (
  id uuid primary key default gen_random_uuid(),
  character_key text not null,
  character_name text not null,
  animation_key text not null,
  animation_name text not null,
  storage_path text not null unique,
  layout text not null check (layout in ('static', 'horizontal', 'grid')),
  columns integer not null check (columns between 1 and 64),
  rows integer not null check (rows between 1 and 64),
  frame_count integer not null check (frame_count between 1 and 4096),
  image_width integer not null check (image_width between 1 and 20000),
  image_height integer not null check (image_height between 1 and 20000),
  frame_width integer not null check (frame_width between 1 and 20000),
  frame_height integer not null check (frame_height between 1 and 20000),
  content_type text not null check (content_type in ('image/png', 'image/webp', 'image/jpeg')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  constraint fighter_sprite_asset_character_animation_unique unique (character_key, animation_key),
  constraint fighter_sprite_asset_grid_dimensions check (
    image_width = frame_width * columns
    and image_height = frame_height * rows
    and frame_count <= columns * rows
  ),
  constraint fighter_sprite_asset_static_layout check (
    layout <> 'static' or (columns = 1 and rows = 1 and frame_count = 1)
  ),
  constraint fighter_sprite_asset_horizontal_layout check (
    layout <> 'horizontal' or rows = 1
  )
);

alter table public.fighter_sprite_assets enable row level security;

grant select on public.fighter_sprite_assets to anon, authenticated;
grant insert, update, delete on public.fighter_sprite_assets to authenticated;

create policy "Fighter sprite assets are publicly readable"
on public.fighter_sprite_assets
for select
to anon, authenticated
using (true);

create policy "Admins manage fighter sprite assets"
on public.fighter_sprite_assets
for all
to authenticated
using ((select public.is_admin()))
with check ((select public.is_admin()));

create policy "Admins can read fighter sprite assets for upsert"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'fighter'
  and (select public.is_admin())
);

create policy "Admins can update fighter sprite assets"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'fighter'
  and (select public.is_admin())
)
with check (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'fighter'
  and (select public.is_admin())
);
