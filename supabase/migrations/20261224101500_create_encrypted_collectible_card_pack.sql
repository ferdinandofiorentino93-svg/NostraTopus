-- Private encrypted Q4 card-pack storage and server-only decryption keys.
create table if not exists public.nostratopus_encrypted_card_packs (
  id uuid primary key default gen_random_uuid(),
  object_path text not null unique,
  format_version integer not null default 1 check (format_version = 1),
  algorithm text not null default 'AES-256-GCM',
  card_count integer not null check (card_count > 0),
  size_bytes bigint not null check (size_bytes > 0),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  is_active boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists nostratopus_one_active_encrypted_card_pack
  on public.nostratopus_encrypted_card_packs (is_active)
  where is_active = true;

create table if not exists public.nostratopus_encrypted_card_image_keys (
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete cascade,
  card_id uuid not null references public.collectible_cards(id) on delete cascade,
  key_b64 text not null,
  created_at timestamptz not null default now(),
  primary key (pack_id, card_id)
);

create table if not exists public.nostratopus_pack_build_tokens (
  id smallint primary key check (id = 1),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

alter table public.nostratopus_encrypted_card_packs enable row level security;
alter table public.nostratopus_encrypted_card_image_keys enable row level security;
alter table public.nostratopus_pack_build_tokens enable row level security;

revoke all on table public.nostratopus_encrypted_card_packs from public, anon, authenticated;
revoke all on table public.nostratopus_encrypted_card_image_keys from public, anon, authenticated;
revoke all on table public.nostratopus_pack_build_tokens from public, anon, authenticated;

grant all on table public.nostratopus_encrypted_card_packs to service_role;
grant all on table public.nostratopus_encrypted_card_image_keys to service_role;
grant all on table public.nostratopus_pack_build_tokens to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'collectible-card-packs',
  'collectible-card-packs',
  false,
  31457280,
  array['application/octet-stream']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
