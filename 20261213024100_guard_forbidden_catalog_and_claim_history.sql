-- Keep one Forbidden catalog entry and retain the one-time claim if its
-- original finder later deletes their account.

create unique index if not exists collectible_cards_forbidden_singleton_idx
  on public.collectible_cards (rarity_key)
  where rarity_key = 'forbidden';

alter table public.collectible_forbidden_claim
  alter column claimed_by drop not null;

alter table public.collectible_forbidden_claim
  drop constraint if exists collectible_forbidden_claim_claimed_by_fkey;

alter table public.collectible_forbidden_claim
  add constraint collectible_forbidden_claim_claimed_by_fkey
  foreign key (claimed_by) references public.profiles(id) on delete set null;
