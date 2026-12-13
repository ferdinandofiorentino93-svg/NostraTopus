-- Permit explicit, auditable administrator-initiated Aura balance corrections.
alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;

alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome'::text,
    'wager'::text,
    'payout'::text,
    'refund'::text,
    'ability_purchase'::text,
    'dignita_refund'::text,
    'wheel_reward'::text,
    'wheel_gift'::text,
    'challenge_game'::text,
    'challenge_reward'::text,
    'card_burn'::text,
    'market_bid'::text,
    'market_bid_refund'::text,
    'market_sale'::text,
    'bingo_entry'::text,
    'bingo_prize'::text,
    'bingo_refund'::text,
    'collectible_pack_purchase'::text,
    'admin_adjustment'::text
  ]));
