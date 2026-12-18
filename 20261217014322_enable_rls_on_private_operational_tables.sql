-- Private operational tables are accessed only through SECURITY DEFINER
-- routines owned by postgres. Keep direct table grants restricted to postgres.
-- Enable RLS as defense in depth, without FORCE RLS: the trusted routines must
-- retain owner-level access to their internal tables.

alter table private.bingo_draw_progress
  enable row level security;

alter table private.collectible_bonus_pack_credits
  enable row level security;
