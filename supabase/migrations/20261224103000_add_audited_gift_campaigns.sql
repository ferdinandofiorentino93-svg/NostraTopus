create table if not exists private.nostratopus_gift_campaigns (
  id uuid primary key default gen_random_uuid(),
  campaign_key text not null unique,
  sender_label text not null,
  notification_title text not null,
  notification_body text not null,
  pack_credits_per_user integer not null check (pack_credits_per_user >= 0),
  omega_cards_per_user integer not null check (omega_cards_per_user >= 0),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists private.nostratopus_gift_campaign_recipients (
  campaign_id uuid not null references private.nostratopus_gift_campaigns(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  pack_credits_awarded integer not null default 0 check (pack_credits_awarded >= 0),
  omega_card_id uuid references public.collectible_cards(id) on delete set null,
  notification_id uuid references public.user_notifications(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (campaign_id, user_id)
);

revoke all on table private.nostratopus_gift_campaigns from public, anon, authenticated;
revoke all on table private.nostratopus_gift_campaign_recipients from public, anon, authenticated;
grant all on table private.nostratopus_gift_campaigns to service_role;
grant all on table private.nostratopus_gift_campaign_recipients to service_role;
