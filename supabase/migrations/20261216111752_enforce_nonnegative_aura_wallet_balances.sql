-- Aura wallets must never hold a negative balance.
-- Repair any legacy negative rows before validating the database guard.
UPDATE public.bet_wallets
SET balance = 0,
    updated_at = pg_catalog.now()
WHERE balance < 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.bet_wallets'::regclass
      AND conname = 'bet_wallets_balance_check'
      AND contype = 'c'
  ) THEN
    ALTER TABLE public.bet_wallets
      ADD CONSTRAINT bet_wallets_balance_check CHECK (balance >= 0);
  END IF;
END;
$$;

ALTER TABLE public.bet_wallets
  VALIDATE CONSTRAINT bet_wallets_balance_check;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.bet_wallets WHERE balance < 0) THEN
    RAISE EXCEPTION 'Esistono ancora portafogli Aura con saldo negativo.';
  END IF;
END;
$$;
