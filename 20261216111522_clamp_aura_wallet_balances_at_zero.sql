CREATE OR REPLACE FUNCTION private.clamp_aura_wallet_balance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.balance < 0 THEN
    NEW.balance := 0;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.clamp_aura_wallet_balance() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS bet_wallets_clamp_negative_balance
  ON public.bet_wallets;

CREATE TRIGGER bet_wallets_clamp_negative_balance
BEFORE INSERT OR UPDATE ON public.bet_wallets
FOR EACH ROW
EXECUTE FUNCTION private.clamp_aura_wallet_balance();

-- Normalize any legacy negative wallets. The existing CHECK constraint
-- already prevents them, but the update makes this migration self-healing
-- if legacy data was inserted while constraints were previously disabled.
UPDATE public.bet_wallets
SET balance = 0,
    updated_at = pg_catalog.now()
WHERE balance < 0;

-- Keep the invariant explicit at table level too.
DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.bet_wallets'::regclass
      AND conname = 'bet_wallets_balance_check'
  ) THEN
    ALTER TABLE public.bet_wallets
      ADD CONSTRAINT bet_wallets_balance_check CHECK (balance >= 0);
  END IF;
END;
$guard$;
