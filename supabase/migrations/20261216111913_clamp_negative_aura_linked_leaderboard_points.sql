-- Aura-related leaderboard totals must never become negative.
-- Normalize any legacy negative values first.
UPDATE public.leaderboard
SET total_points = 0
WHERE total_points < 0;

CREATE OR REPLACE FUNCTION private.sync_bet_wallet_to_leaderboard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_delta integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_user_id := NEW.user_id;
    v_delta := NEW.balance;
  ELSIF TG_OP = 'DELETE' THEN
    v_user_id := OLD.user_id;
    v_delta := -OLD.balance;
  ELSE
    v_user_id := NEW.user_id;
    v_delta := NEW.balance - OLD.balance;
  END IF;

  UPDATE public.leaderboard
  SET total_points = pg_catalog.greatest(0, total_points + v_delta)
  WHERE user_id = v_user_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.leaderboard'::regclass
      AND conname = 'leaderboard_total_points_nonnegative'
      AND contype = 'c'
  ) THEN
    ALTER TABLE public.leaderboard
      ADD CONSTRAINT leaderboard_total_points_nonnegative
      CHECK (total_points >= 0);
  END IF;
END;
$$;

ALTER TABLE public.leaderboard
  VALIDATE CONSTRAINT leaderboard_total_points_nonnegative;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.leaderboard WHERE total_points < 0) THEN
    RAISE EXCEPTION 'Esistono ancora valori negativi nella classifica collegata ad Aura.';
  END IF;
END;
$$;
