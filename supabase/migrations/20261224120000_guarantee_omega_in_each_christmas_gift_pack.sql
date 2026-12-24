-- The five Christmas gift credits are five real packs, each with one guaranteed Omega.
-- The previously assigned standalone Omega is reversed. Packs already opened before this
-- correction are repaired in their original five-card receipt and in the owner's collection.

ALTER TABLE private.collectible_free_standard_pack_credits
  ADD COLUMN IF NOT EXISTS guaranteed_rarity text,
  ADD COLUMN IF NOT EXISTS guaranteed_card_id uuid
    REFERENCES public.collectible_cards(id) ON DELETE SET NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint
    WHERE conrelid = 'private.collectible_free_standard_pack_credits'::regclass
      AND conname = 'collectible_free_standard_pack_credits_guaranteed_rarity_check'
  ) THEN
    ALTER TABLE private.collectible_free_standard_pack_credits
      ADD CONSTRAINT collectible_free_standard_pack_credits_guaranteed_rarity_check
      CHECK (guaranteed_rarity IS NULL OR guaranteed_rarity = 'omega');
  END IF;
END;
$constraint$;

ALTER TABLE private.nostratopus_gift_campaign_recipients
  ADD COLUMN IF NOT EXISTS direct_omega_removed_at timestamptz;

UPDATE private.collectible_free_standard_pack_credits
SET guaranteed_rarity = 'omega'
WHERE sender_label = 'Da Massimo Boldi, buon natale'
  AND guaranteed_rarity IS DISTINCT FROM 'omega';

DO $patch$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_18532()'::pg_catalog.regprocedure
  );

  IF pg_catalog.strpos(v_definition, 'v_gift_guaranteed_rarity') = 0 THEN
    v_old := $old$  v_gift_free_credit_id uuid;$old$;
    v_new := $new$  v_gift_free_credit_id uuid;
  v_gift_guaranteed_rarity text;
  v_guaranteed_omega_slot integer := NULL;
  v_guaranteed_omega_card_id uuid;$new$;
    IF pg_catalog.strpos(v_definition, v_old) = 0 THEN
      RAISE EXCEPTION 'Patch bustine: dichiarazione credito regalo non trovata.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);

    v_old := $old$    select g.id
      into v_gift_free_credit_id
    from private.collectible_free_standard_pack_credits g
    where g.user_id = v_user_id
      and g.redeemed_at is null
    order by g.created_at, g.id
    limit 1
    for update skip locked;$old$;
    v_new := $new$    select g.id, g.guaranteed_rarity
      into v_gift_free_credit_id, v_gift_guaranteed_rarity
    from private.collectible_free_standard_pack_credits g
    where g.user_id = v_user_id
      and g.redeemed_at is null
    order by
      case when g.guaranteed_rarity = 'omega' then 0 else 1 end,
      g.created_at, g.id
    limit 1
    for update skip locked;$new$;
    IF pg_catalog.strpos(v_definition, v_old) = 0 THEN
      RAISE EXCEPTION 'Patch bustine: selezione credito regalo non trovata.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);

    v_old := $old$      update private.collectible_free_standard_pack_credits
      set redeemed_at = pg_catalog.now()
      where id = v_gift_free_credit_id;
      v_is_free := true;$old$;
    v_new := $new$      update private.collectible_free_standard_pack_credits
      set redeemed_at = pg_catalog.now()
      where id = v_gift_free_credit_id;
      if v_gift_guaranteed_rarity = 'omega' then
        v_guaranteed_omega_slot :=
          1 + pg_catalog.floor(pg_catalog.random() * 5)::integer;
      end if;
      v_is_free := true;$new$;
    IF pg_catalog.strpos(v_definition, v_old) = 0 THEN
      RAISE EXCEPTION 'Patch bustine: consumo credito regalo non trovato.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);

    v_old := $old$    v_card_id := public.draw_collectible_card_by_pull_rate(
      true, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)
    );$old$;
    v_new := $new$    IF v_iteration = v_guaranteed_omega_slot THEN
      SELECT c.id
        INTO v_card_id
      FROM public.collectible_cards c
      JOIN public.nostratopus_encrypted_card_image_keys k
        ON k.card_id = c.id
      JOIN public.nostratopus_encrypted_card_packs encrypted_pack
        ON encrypted_pack.id = k.pack_id
       AND encrypted_pack.is_active IS TRUE
      WHERE c.rarity_key = 'omega'
        AND c.storage_path IS NOT NULL
        AND pg_catalog.btrim(c.storage_path) <> ''
      ORDER BY pg_catalog.random()
      LIMIT 1;

      IF v_card_id IS NULL THEN
        RAISE EXCEPTION 'Non ci sono carte Omega con immagine cifrata disponibili. Nessuna bustina è stata consumata.'
          USING errcode = 'P0001';
      END IF;
      v_guaranteed_omega_card_id := v_card_id;
    ELSE
      v_card_id := public.draw_collectible_card_by_pull_rate(
        true, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)
      );
    END IF;$new$;
    IF pg_catalog.strpos(v_definition, v_old) = 0 THEN
      RAISE EXCEPTION 'Patch bustine: ciclo di estrazione carte non trovato.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);

    v_old := $old$  IF v_force_special_guarantee THEN$old$;
    v_new := $new$  IF v_gift_guaranteed_rarity = 'omega' THEN
    IF v_guaranteed_omega_card_id IS NULL THEN
      RAISE EXCEPTION 'La bustina regalo non contiene la Omega garantita.'
        USING errcode = 'P0001';
    END IF;

    UPDATE private.collectible_free_standard_pack_credits
    SET guaranteed_card_id = v_guaranteed_omega_card_id
    WHERE id = v_gift_free_credit_id
      AND guaranteed_card_id IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'La garanzia Omega della bustina non è stata registrata.'
        USING errcode = 'P0001';
    END IF;
  END IF;

  IF v_force_special_guarantee THEN$new$;
    IF pg_catalog.strpos(v_definition, v_old) = 0 THEN
      RAISE EXCEPTION 'Patch bustine: punto di verifica post-estrazione non trovato.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_old, v_new);

    EXECUTE v_definition;
  ELSE
    IF pg_catalog.strpos(v_definition, 'v_guaranteed_omega_card_id') = 0
       OR pg_catalog.strpos(v_definition, 'v_iteration = v_guaranteed_omega_slot') = 0 THEN
      RAISE EXCEPTION 'Patch bustine: la funzione contiene una versione incompleta della garanzia Omega.';
    END IF;
  END IF;
END;
$patch$;

DO $remove_direct$
DECLARE
  v_award record;
BEGIN
  FOR v_award IN
    SELECT r.campaign_id, r.user_id, r.omega_card_id
    FROM private.nostratopus_gift_campaign_recipients r
    JOIN private.nostratopus_gift_campaigns c ON c.id = r.campaign_id
    WHERE c.campaign_key = 'natale-2026-massimo-boldi'
      AND r.omega_card_id IS NOT NULL
      AND r.direct_omega_removed_at IS NULL
    ORDER BY r.user_id
  LOOP
    UPDATE public.user_collectible_cards
    SET quantity = quantity - 1,
        last_obtained_at = pg_catalog.now()
    WHERE user_id = v_award.user_id
      AND card_id = v_award.omega_card_id
      AND quantity > 1;

    IF NOT FOUND THEN
      DELETE FROM public.user_collectible_cards
      WHERE user_id = v_award.user_id
        AND card_id = v_award.omega_card_id
        AND quantity = 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Non è stato possibile rimuovere l''Omega assegnata separatamente per l''utente %.', v_award.user_id;
      END IF;
    END IF;

    UPDATE private.nostratopus_gift_campaign_recipients
    SET direct_omega_removed_at = pg_catalog.now()
    WHERE campaign_id = v_award.campaign_id
      AND user_id = v_award.user_id;
  END LOOP;
END;
$remove_direct$;

DO $repair_opened$
DECLARE
  v_credit record;
  v_omega_id uuid;
  v_old_card_id uuid;
  v_slot smallint;
  v_used_omega_ids uuid[] := ARRAY[]::uuid[];
  v_expected integer;
  v_processed integer := 0;
BEGIN
  SELECT pg_catalog.count(*)::integer
    INTO v_expected
  FROM private.collectible_free_standard_pack_credits
  WHERE sender_label = 'Da Massimo Boldi, buon natale'
    AND redeemed_at IS NOT NULL
    AND guaranteed_card_id IS NULL;

  FOR v_credit IN
    SELECT
      g.id AS credit_id,
      g.user_id,
      g.redeemed_at,
      r.id AS receipt_id
    FROM private.collectible_free_standard_pack_credits g
    JOIN public.nostratopus_pack_open_receipts r
      ON r.user_id = g.user_id
     AND r.created_at = g.redeemed_at
     AND r.card_count = 5
    WHERE g.sender_label = 'Da Massimo Boldi, buon natale'
      AND g.redeemed_at IS NOT NULL
      AND g.guaranteed_card_id IS NULL
    ORDER BY g.redeemed_at, g.id
  LOOP
    SELECT c.id
      INTO v_omega_id
    FROM public.collectible_cards c
    JOIN public.nostratopus_encrypted_card_image_keys k
      ON k.card_id = c.id
    JOIN public.nostratopus_encrypted_card_packs encrypted_pack
      ON encrypted_pack.id = k.pack_id
     AND encrypted_pack.is_active IS TRUE
    WHERE c.rarity_key = 'omega'
      AND c.storage_path IS NOT NULL
      AND pg_catalog.btrim(c.storage_path) <> ''
      AND NOT (c.id = ANY(v_used_omega_ids))
    ORDER BY pg_catalog.random()
    LIMIT 1;

    IF v_omega_id IS NULL THEN
      RAISE EXCEPTION 'Non sono disponibili cinque Omega cifrate distinte per riparare gli sbusti già aperti.';
    END IF;

    SELECT pc.slot, pc.card_id
      INTO v_slot, v_old_card_id
    FROM public.nostratopus_pack_open_cards pc
    JOIN public.collectible_cards old_card ON old_card.id = pc.card_id
    WHERE pc.receipt_id = v_credit.receipt_id
      AND old_card.rarity_key <> 'omega'
    ORDER BY pg_catalog.random()
    LIMIT 1
    FOR UPDATE OF pc;

    IF v_old_card_id IS NULL THEN
      RAISE EXCEPTION 'Non è stato trovato uno slot non-Omega nella ricevuta %.', v_credit.receipt_id;
    END IF;

    UPDATE public.user_collectible_cards
    SET quantity = quantity - 1,
        last_obtained_at = pg_catalog.now()
    WHERE user_id = v_credit.user_id
      AND card_id = v_old_card_id
      AND quantity > 1;

    IF NOT FOUND THEN
      DELETE FROM public.user_collectible_cards
      WHERE user_id = v_credit.user_id
        AND card_id = v_old_card_id
        AND quantity = 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Impossibile rimuovere la carta sostituita dall''album dell''utente %.', v_credit.user_id;
      END IF;
    END IF;

    UPDATE public.nostratopus_pack_open_cards
    SET card_id = v_omega_id
    WHERE receipt_id = v_credit.receipt_id
      AND slot = v_slot;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Impossibile aggiornare la ricevuta dello sbusto %.', v_credit.receipt_id;
    END IF;

    INSERT INTO public.user_collectible_cards (
      user_id, card_id, quantity, first_obtained_at, last_obtained_at
    )
    VALUES (
      v_credit.user_id, v_omega_id, 1, pg_catalog.now(), pg_catalog.now()
    )
    ON CONFLICT (user_id, card_id)
    DO UPDATE SET
      quantity = public.user_collectible_cards.quantity + 1,
      last_obtained_at = pg_catalog.now();

    UPDATE private.collectible_free_standard_pack_credits
    SET guaranteed_card_id = v_omega_id
    WHERE id = v_credit.credit_id
      AND guaranteed_card_id IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Impossibile registrare l''Omega compensativa per il pacchetto %.', v_credit.credit_id;
    END IF;

    v_used_omega_ids := pg_catalog.array_append(v_used_omega_ids, v_omega_id);
    v_processed := v_processed + 1;
  END LOOP;

  IF v_processed <> v_expected THEN
    RAISE EXCEPTION 'Riparazione incompleta degli sbusti già aperti: previsti %, riparati %.', v_expected, v_processed;
  END IF;
END;
$repair_opened$;

UPDATE private.nostratopus_gift_campaigns
SET omega_cards_per_user = 0
WHERE campaign_key = 'natale-2026-massimo-boldi';

UPDATE public.user_notifications n
SET title = '🎄 5 BUSTINE REGALO · 5 OMEGA GARANTITE!',
    body = 'Da Massimo Boldi, buon natale. Hai ricevuto 5 bustine regalo: in ognuna è garantita almeno una carta Omega. Le Omega fanno parte delle cinque carte estratte da ogni bustina, non vengono assegnate separatamente. Le bustine natalizie si aprono dopo quelle gratuite giornaliere. Se avevi già aperto una bustina natalizia prima della correzione, abbiamo integrato l''Omega mancante nella ricevuta e nel tuo album.',
    read_at = NULL,
    created_at = pg_catalog.now()
FROM private.nostratopus_gift_campaigns c
WHERE c.campaign_key = 'natale-2026-massimo-boldi'
  AND n.reference_type = 'account_notice'
  AND n.reference_id = c.id;
