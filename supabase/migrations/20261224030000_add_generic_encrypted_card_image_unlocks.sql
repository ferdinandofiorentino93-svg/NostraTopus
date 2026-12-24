-- Generic, per-card one-time unlocks for all NostraTopus card-image surfaces.
-- Decryption keys remain server-only; only hashed, short-lived one-use tokens are persisted.
create table if not exists public.nostratopus_card_image_unlock_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete restrict,
  card_id uuid not null references public.collectible_cards(id) on delete restrict,
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists nostratopus_card_image_unlock_tokens_user_expiry_idx
  on public.nostratopus_card_image_unlock_tokens(user_id, expires_at);

create index if not exists nostratopus_card_image_unlock_tokens_pack_card_idx
  on public.nostratopus_card_image_unlock_tokens(pack_id, card_id);

alter table public.nostratopus_card_image_unlock_tokens enable row level security;

revoke all on table public.nostratopus_card_image_unlock_tokens from public, anon, authenticated;
grant all on table public.nostratopus_card_image_unlock_tokens to service_role;
