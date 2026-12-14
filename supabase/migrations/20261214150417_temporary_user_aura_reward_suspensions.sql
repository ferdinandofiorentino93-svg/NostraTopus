CREATE TABLE IF NOT EXISTS private.user_aura_reward_blocks (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_until timestamptz NOT NULL,
  internal_reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

ALTER TABLE private.user_aura_reward_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.user_aura_reward_blocks FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.suppress_temporary_aura_reward()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.amount <= 0 THEN
    RETURN NEW;
  END IF;

  -- Refunds restore a prior stake or held balance; they are not new earnings.
  IF NEW.transaction_type IN ('refund', 'dignita_refund', 'market_bid_refund', 'bingo_refund') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.user_aura_reward_blocks b
    WHERE b.user_id = NEW.user_id
      AND b.blocked_until > pg_catalog.now()
  ) THEN
    -- Reward-producing routines credit the wallet before writing the ledger.
    -- Reverse that credit and omit the positive ledger entry so the UI does
    -- not display an Aura reward that the player did not actually receive.
    UPDATE public.bet_wallets
    SET balance = GREATEST(0, balance - NEW.amount),
        updated_at = pg_catalog.now()
    WHERE user_id = NEW.user_id;

    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.suppress_temporary_aura_reward() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS suppress_temporary_aura_rewards ON public.bet_transactions;
CREATE TRIGGER suppress_temporary_aura_rewards
BEFORE INSERT ON public.bet_transactions
FOR EACH ROW
EXECUTE FUNCTION private.suppress_temporary_aura_reward();

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_notification_type_check;
ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_notification_type_check
  CHECK (notification_type = ANY (ARRAY[
    'new_bet','new_prediction','ability_attack','wheel_reward','challenge','bingo_result','account_notice'
  ]::text[]));

ALTER TABLE public.user_notifications
  DROP CONSTRAINT IF EXISTS user_notifications_reference_type_check;
ALTER TABLE public.user_notifications
  ADD CONSTRAINT user_notifications_reference_type_check
  CHECK (reference_type = ANY (ARRAY[
    'bet','prediction','ability_attack','wheel','challenge','bingo','account_notice'
  ]::text[]));

DO $suspension$
DECLARE
  v_user_id uuid;
  v_until timestamptz := pg_catalog.now() + interval '3 days';
  v_until_rome text;
BEGIN
  SELECT p.id
  INTO v_user_id
  FROM public.profiles p
  WHERE lower(coalesce(p.username, '')) = 'andre sburrazio'
     OR lower(coalesce(p.display_name, '')) = 'andre sburrazio'
  ORDER BY (lower(coalesce(p.username, '')) = 'andre sburrazio') DESC
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Profilo Andre Sburrazio non trovato.';
  END IF;

  INSERT INTO private.collectible_pack_action_blocks (
    user_id, action_key, blocked_until, internal_reason, created_at
  )
  VALUES (
    v_user_id, 'collectible_pack_open', v_until,
    'temporary_account_verification', pg_catalog.now()
  )
  ON CONFLICT (user_id, action_key) DO UPDATE
    SET blocked_until = EXCLUDED.blocked_until,
        internal_reason = EXCLUDED.internal_reason,
        created_at = pg_catalog.now();

  INSERT INTO private.user_aura_reward_blocks (
    user_id, blocked_until, internal_reason, created_at
  )
  VALUES (
    v_user_id, v_until, 'temporary_account_verification', pg_catalog.now()
  )
  ON CONFLICT (user_id) DO UPDATE
    SET blocked_until = EXCLUDED.blocked_until,
        internal_reason = EXCLUDED.internal_reason,
        created_at = pg_catalog.now();

  v_until_rome := pg_catalog.to_char(
    v_until AT TIME ZONE 'Europe/Rome',
    'DD/MM/YYYY "alle" HH24:MI'
  );

  INSERT INTO public.user_notifications (
    user_id, notification_type, title, body, reference_type, reference_id
  )
  VALUES (
    v_user_id,
    'account_notice',
    'Verifica dell’account in corso',
    'Per i prossimi 3 giorni, le sbustate e l’accredito di Aura sono temporaneamente sospesi mentre verifichiamo che l’account sia utilizzato da un essere umano e non da un bot. Puoi continuare a giocare normalmente, ma fino al ' || v_until_rome || ' (ora italiana) non potrai aprire bustine né ricevere premi in Aura.',
    'account_notice',
    pg_catalog.gen_random_uuid()
  );
END;
$suspension$;
