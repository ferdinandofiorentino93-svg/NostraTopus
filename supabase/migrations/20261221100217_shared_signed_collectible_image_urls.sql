create table if not exists public.collectible_asset_signed_url_cache (
  asset_path text not null,
  cache_scope text not null check (cache_scope in ('shared', 'market')),
  signed_url text not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (asset_path, cache_scope)
);

alter table public.collectible_asset_signed_url_cache enable row level security;

revoke all on table public.collectible_asset_signed_url_cache from public, anon, authenticated;
grant all on table public.collectible_asset_signed_url_cache to service_role;

create index if not exists collectible_asset_signed_url_cache_expires_at_idx
  on public.collectible_asset_signed_url_cache (expires_at);

comment on table public.collectible_asset_signed_url_cache is
  'Server-only cache of short-lived signed image URLs. Universally readable assets and ownership-protected card images use one shared URL per path after the caller passes Storage RLS; currently listed marketplace assets use a separate shared scope after active-listing verification. Signed URLs are bearer credentials: anyone who obtains one can use it, and CDN-cached bytes may remain available beyond token expiry.';
