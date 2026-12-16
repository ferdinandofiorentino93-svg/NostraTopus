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
  SET total_points = GREATEST(0, total_points + v_delta)
  WHERE user_id = v_user_id;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;
