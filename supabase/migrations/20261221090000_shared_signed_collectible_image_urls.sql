create table if not exists public.collectible_asset_signed_url_cache (
  asset_path text primary key,
  signed_url text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.collectible_asset_signed_url_cache enable row level security;

revoke all on table public.collectible_asset_signed_url_cache from public, anon, authenticated;
grant all on table public.collectible_asset_signed_url_cache to service_role;

create index if not exists collectible_asset_signed_url_cache_expires_at_idx
  on public.collectible_asset_signed_url_cache (expires_at);

comment on table public.collectible_asset_signed_url_cache is
  'Server-only cache for short-lived signed URLs of assets readable by every authenticated user (shared pack/fighter assets and the currently featured card only). Private collectible card images must never be stored here. The Edge Function checks each caller through Storage RLS before returning a shared URL.';
