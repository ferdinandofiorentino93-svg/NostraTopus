create table if not exists public.collectible_asset_signed_url_cache (
  asset_path text not null,
  cache_scope text not null,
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
  'Server-only cache of short-lived signed image URLs. Assets in universally readable pack/ and fighter/ folders use the shared scope; ownership-protected card art uses a per-user scope. The Edge Function rechecks every caller through Storage RLS before returning any cached URL.';
