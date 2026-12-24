BEGIN;

ALTER TABLE public.collectible_trade_listings
  ADD COLUMN IF NOT EXISTS trade_type text NOT NULL DEFAULT 'standard';

ALTER TABLE public.collectible_trade_offers
  ADD COLUMN IF NOT EXISTS allow_single_copy boolean NOT NULL DEFAULT false;

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.collectible_trade_listings'::regclass
      AND conname = 'collectible_trade_listings_trade_type_check'
  ) THEN
    ALTER TABLE public.collectible_trade_listings
      ADD CONSTRAINT collectible_trade_listings_trade_type_check
      CHECK (trade_type IN ('standard', 'outnumbered'));
  END IF;
END
$migration$;

CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_19172(p_card_id uuid, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_card public.collectible_cards%rowtype;
  v_quantity integer;
  v_reserved integer;
  v_listing_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Devi accedere alla Bacheca.' USING errcode = '42501';
  END IF;
  IF p_card_id IS NULL THEN RAISE EXCEPTION 'Seleziona una carta da scambiare.'; END IF;
  IF char_length(coalesce(p_note,'')) > 240 THEN
    RAISE EXCEPTION 'La nota può contenere al massimo 240 caratteri.';
  END IF;

  PERFORM pg_advisory_xact_lock(913202612, 1);

  SELECT * INTO v_card
  FROM public.collectible_cards
  WHERE id = p_card_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Carta non trovata.'; END IF;

  SELECT quantity INTO v_quantity
  FROM public.user_collectible_cards
  WHERE user_id = v_user_id AND card_id = p_card_id
  FOR UPDATE;
  IF NOT FOUND OR v_quantity < 1 THEN
    RAISE EXCEPTION 'Questa carta non è presente nel tuo album.';
  END IF;

  SELECT
    (SELECT count(*) FROM public.collectible_auctions a
      WHERE a.seller_id = v_user_id AND a.card_id = p_card_id AND a.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_listings t
      WHERE t.owner_id = v_user_id AND t.card_id = p_card_id AND t.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_offers o
      WHERE o.offerer_id = v_user_id AND o.offered_card_id = p_card_id AND o.status = 'pending')
  INTO v_reserved;

  IF v_card.rarity_key = 'profetica' AND v_card.public_number IS NULL THEN
    IF v_quantity - v_reserved < 1 THEN
      RAISE EXCEPTION 'Questa Profetica Outnumbered è già impegnata in un altro scambio.';
    END IF;
    INSERT INTO public.collectible_trade_listings(owner_id, card_id, note, trade_type)
    VALUES (v_user_id, p_card_id, coalesce(p_note,''), 'outnumbered')
    RETURNING id INTO v_listing_id;
  ELSE
    IF v_quantity - 1 - v_reserved < 1 THEN
      RAISE EXCEPTION 'Puoi proporre soltanto un doppione libero: devi conservarne almeno una copia.';
    END IF;
    INSERT INTO public.collectible_trade_listings(owner_id, card_id, note, trade_type)
    VALUES (v_user_id, p_card_id, coalesce(p_note,''), 'standard')
    RETURNING id INTO v_listing_id;
  END IF;

  RETURN v_listing_id;
END;
$function$


CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_19173(p_listing_id uuid, p_card_id uuid, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_listing public.collectible_trade_listings%rowtype;
  v_listing_card public.collectible_cards%rowtype;
  v_offer_card public.collectible_cards%rowtype;
  v_quantity integer;
  v_reserved integer;
  v_offer_id uuid;
  v_is_outnumbered boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Devi accedere per proporre uno scambio.' USING errcode = '42501';
  END IF;
  IF p_listing_id IS NULL OR p_card_id IS NULL THEN
    RAISE EXCEPTION 'Seleziona l''annuncio e la carta da offrire.';
  END IF;
  IF char_length(coalesce(p_note,'')) > 240 THEN
    RAISE EXCEPTION 'La nota può contenere al massimo 240 caratteri.';
  END IF;

  PERFORM pg_advisory_xact_lock(913202612, 1);

  SELECT * INTO v_listing
  FROM public.collectible_trade_listings
  WHERE id = p_listing_id
  FOR UPDATE;
  IF NOT FOUND OR v_listing.status <> 'active' THEN
    RAISE EXCEPTION 'Questo annuncio non è più disponibile.';
  END IF;
  IF v_listing.owner_id = v_user_id THEN
    RAISE EXCEPTION 'Non puoi proporre uno scambio a te stesso.';
  END IF;
  IF v_listing.card_id = p_card_id THEN
    RAISE EXCEPTION 'Proponi una carta diversa da quella dell''annuncio.';
  END IF;

  SELECT * INTO v_listing_card FROM public.collectible_cards WHERE id = v_listing.card_id;
  SELECT * INTO v_offer_card FROM public.collectible_cards WHERE id = p_card_id;
  IF v_listing_card.id IS NULL OR v_offer_card.id IS NULL THEN
    RAISE EXCEPTION 'Una delle carte selezionate non esiste più.';
  END IF;

  v_is_outnumbered := v_listing.trade_type = 'outnumbered';
  IF v_is_outnumbered THEN
    IF v_listing_card.rarity_key <> 'profetica' OR v_listing_card.public_number IS NOT NULL
       OR v_offer_card.rarity_key <> 'profetica' OR v_offer_card.public_number IS NOT NULL THEN
      RAISE EXCEPTION 'Questo scambio accetta esclusivamente Profetiche Outnumbered.';
    END IF;
  ELSE
    IF v_listing_card.rarity_key <> v_offer_card.rarity_key THEN
      RAISE EXCEPTION 'Puoi scambiare soltanto carte della stessa rarità.';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.collectible_trade_offers o
    WHERE o.listing_id = p_listing_id AND o.offerer_id = v_user_id AND o.status = 'pending'
  ) THEN
    RAISE EXCEPTION 'Hai già una proposta in attesa per questo annuncio.';
  END IF;

  SELECT quantity INTO v_quantity
  FROM public.user_collectible_cards
  WHERE user_id = v_user_id AND card_id = p_card_id
  FOR UPDATE;
  IF NOT FOUND OR v_quantity < 1 THEN
    RAISE EXCEPTION 'La carta che vuoi offrire non è nel tuo album.';
  END IF;

  SELECT
    (SELECT count(*) FROM public.collectible_auctions a
      WHERE a.seller_id = v_user_id AND a.card_id = p_card_id AND a.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_listings t
      WHERE t.owner_id = v_user_id AND t.card_id = p_card_id AND t.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_offers o
      WHERE o.offerer_id = v_user_id AND o.offered_card_id = p_card_id AND o.status = 'pending')
  INTO v_reserved;

  IF v_is_outnumbered THEN
    IF v_quantity - v_reserved < 1 THEN
      RAISE EXCEPTION 'Questa Profetica Outnumbered è già impegnata in un altro scambio.';
    END IF;
  ELSE
    IF v_offer_card.rarity_key <> v_listing_card.rarity_key THEN
      RAISE EXCEPTION 'Puoi scambiare soltanto carte della stessa rarità.';
    END IF;
    IF v_quantity - 1 - v_reserved < 1 THEN
      RAISE EXCEPTION 'Puoi offrire soltanto un doppione libero: devi conservarne almeno una copia.';
    END IF;
  END IF;

  INSERT INTO public.collectible_trade_offers(
    listing_id, offerer_id, offered_card_id, note, allow_single_copy
  )
  VALUES (p_listing_id, v_user_id, p_card_id, coalesce(p_note,''), v_is_outnumbered)
  RETURNING id INTO v_offer_id;

  RETURN v_offer_id;
END;
$function$


CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_19174(p_offer_id uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_offer public.collectible_trade_offers%rowtype;
  v_listing public.collectible_trade_listings%rowtype;
  v_listing_card public.collectible_cards%rowtype;
  v_offer_card public.collectible_cards%rowtype;
  v_owner_quantity integer;
  v_offerer_quantity integer;
  v_owner_reserved integer;
  v_offerer_reserved integer;
  v_single_copy_mode boolean;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Devi accedere.' USING errcode = '42501'; END IF;
  IF p_offer_id IS NULL OR p_accept IS NULL THEN
    RAISE EXCEPTION 'Risposta allo scambio non valida.';
  END IF;

  PERFORM pg_advisory_xact_lock(913202612, 1);

  SELECT * INTO v_offer
  FROM public.collectible_trade_offers
  WHERE id = p_offer_id
  FOR UPDATE;
  IF NOT FOUND OR v_offer.status <> 'pending' THEN
    RAISE EXCEPTION 'Questa proposta non è più in attesa.';
  END IF;

  SELECT * INTO v_listing
  FROM public.collectible_trade_listings
  WHERE id = v_offer.listing_id
  FOR UPDATE;
  IF NOT FOUND OR v_listing.owner_id <> v_user_id THEN
    RAISE EXCEPTION 'Solo il proprietario dell''annuncio può rispondere alla proposta.';
  END IF;
  IF v_listing.status <> 'active' THEN RAISE EXCEPTION 'L''annuncio non è più disponibile.'; END IF;

  IF NOT p_accept THEN
    UPDATE public.collectible_trade_offers
    SET status = 'rejected', responded_at = now()
    WHERE id = v_offer.id;
    RETURN jsonb_build_object('accepted', false, 'offer_id', v_offer.id);
  END IF;

  v_single_copy_mode := v_listing.trade_type = 'outnumbered' AND v_offer.allow_single_copy;

  SELECT * INTO v_listing_card FROM public.collectible_cards WHERE id = v_listing.card_id;
  SELECT * INTO v_offer_card FROM public.collectible_cards WHERE id = v_offer.offered_card_id;

  IF v_single_copy_mode THEN
    IF v_listing_card.rarity_key <> 'profetica' OR v_listing_card.public_number IS NOT NULL
       OR v_offer_card.rarity_key <> 'profetica' OR v_offer_card.public_number IS NOT NULL THEN
      RAISE EXCEPTION 'Scambio non valido: entrambe le carte devono essere Profetiche Outnumbered.';
    END IF;
  ELSIF v_listing_card.rarity_key <> v_offer_card.rarity_key THEN
    RAISE EXCEPTION 'Scambio non valido: le due carte devono avere la stessa rarità.';
  END IF;

  SELECT quantity INTO v_owner_quantity
  FROM public.user_collectible_cards
  WHERE user_id = v_listing.owner_id AND card_id = v_listing.card_id
  FOR UPDATE;

  SELECT quantity INTO v_offerer_quantity
  FROM public.user_collectible_cards
  WHERE user_id = v_offer.offerer_id AND card_id = v_offer.offered_card_id
  FOR UPDATE;

  IF v_owner_quantity IS NULL OR v_offerer_quantity IS NULL THEN
    RAISE EXCEPTION 'Una delle due carte non è più presente negli album.';
  END IF;

  SELECT
    (SELECT count(*) FROM public.collectible_auctions a
      WHERE a.seller_id = v_listing.owner_id AND a.card_id = v_listing.card_id AND a.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_listings t
      WHERE t.owner_id = v_listing.owner_id AND t.card_id = v_listing.card_id AND t.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_offers o
      WHERE o.offerer_id = v_listing.owner_id AND o.offered_card_id = v_listing.card_id AND o.status = 'pending'
        AND o.id <> v_offer.id)
  INTO v_owner_reserved;

  SELECT
    (SELECT count(*) FROM public.collectible_auctions a
      WHERE a.seller_id = v_offer.offerer_id AND a.card_id = v_offer.offered_card_id AND a.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_listings t
      WHERE t.owner_id = v_offer.offerer_id AND t.card_id = v_offer.offered_card_id AND t.status = 'active')
    + (SELECT count(*) FROM public.collectible_trade_offers o
      WHERE o.offerer_id = v_offer.offerer_id AND o.offered_card_id = v_offer.offered_card_id AND o.status = 'pending'
        AND o.id <> v_offer.id)
  INTO v_offerer_reserved;

  IF v_single_copy_mode THEN
    IF v_owner_quantity - v_owner_reserved < 1 OR v_offerer_quantity - v_offerer_reserved < 1 THEN
      RAISE EXCEPTION 'Una delle due Profetiche Outnumbered è già impegnata in un altro scambio.';
    END IF;
  ELSE
    IF v_owner_quantity - 1 - v_owner_reserved < 1
       OR v_offerer_quantity - 1 - v_offerer_reserved < 1 THEN
      RAISE EXCEPTION 'Una delle due copie doppie non è più disponibile per lo scambio.';
    END IF;
  END IF;

  -- Decrementing the quantity to zero removes the single card from that user's catalogue.
  UPDATE public.user_collectible_cards
  SET quantity = quantity - 1, last_obtained_at = now()
  WHERE user_id = v_listing.owner_id AND card_id = v_listing.card_id;

  UPDATE public.user_collectible_cards
  SET quantity = quantity - 1, last_obtained_at = now()
  WHERE user_id = v_offer.offerer_id AND card_id = v_offer.offered_card_id;

  DELETE FROM public.user_collectible_cards
  WHERE quantity <= 0
    AND ((user_id = v_listing.owner_id AND card_id = v_listing.card_id)
      OR (user_id = v_offer.offerer_id AND card_id = v_offer.offered_card_id));

  INSERT INTO public.user_collectible_cards(
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  VALUES (v_listing.owner_id, v_offer.offered_card_id, 1, now(), now())
  ON CONFLICT (user_id, card_id)
  DO UPDATE SET
    quantity = public.user_collectible_cards.quantity + 1,
    last_obtained_at = now();

  INSERT INTO public.user_collectible_cards(
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  VALUES (v_offer.offerer_id, v_listing.card_id, 1, now(), now())
  ON CONFLICT (user_id, card_id)
  DO UPDATE SET
    quantity = public.user_collectible_cards.quantity + 1,
    last_obtained_at = now();

  UPDATE public.collectible_trade_offers
  SET status = 'accepted', responded_at = now()
  WHERE id = v_offer.id;

  UPDATE public.collectible_trade_offers
  SET status = 'rejected', responded_at = now()
  WHERE listing_id = v_listing.id AND id <> v_offer.id AND status = 'pending';

  UPDATE public.collectible_trade_listings
  SET status = 'completed', closed_at = now()
  WHERE id = v_listing.id;

  RETURN jsonb_build_object(
    'accepted', true,
    'listing_id', v_listing.id,
    'offer_id', v_offer.id,
    'owner_received_card_id', v_offer.offered_card_id,
    'offerer_received_card_id', v_listing.card_id,
    'single_copy_transfer', v_single_copy_mode
  );
END;
$function$


CREATE OR REPLACE FUNCTION private.nt_api_secdef_impl_19177()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_wallet_balance integer := 0;
  v_auctions jsonb := '[]'::jsonb;
  v_trades jsonb := '[]'::jsonb;
  v_offers jsonb := '[]'::jsonb;
  v_inventory jsonb := '[]'::jsonb;
  v_settled integer := 0;
  v_unlocked boolean;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Devi accedere alla Bacheca.' USING errcode = '42501'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = v_user_id) THEN
    RAISE EXCEPTION 'Profilo non trovato.' USING errcode = '42501';
  END IF;

  v_settled := public.settle_expired_collectible_auctions();
  v_unlocked := public.collectible_catalog_is_complete();

  SELECT coalesce(w.balance, 0) INTO v_wallet_balance
  FROM public.bet_wallets w WHERE w.user_id = v_user_id;

  SELECT coalesce(jsonb_agg(q.payload ORDER BY q.created_at DESC), '[]'::jsonb)
  INTO v_auctions
  FROM (
    SELECT a.created_at,
      jsonb_build_object(
        'id', a.id,
        'seller_id', a.seller_id,
        'seller_name', seller.username,
        'card_id', c.id,
        'card_name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path,
        'starting_price', a.starting_price,
        'current_bid', a.current_bid,
        'current_bidder_id', a.current_bidder_id,
        'current_bidder_name', bidder.username,
        'status', a.status,
        'ends_at', a.ends_at,
        'paused_remaining_seconds', a.maintenance_paused_remaining_seconds,
        'created_at', a.created_at,
        'settled_at', a.settled_at,
        'winner_user_id', a.winner_user_id,
        'bids', (
          SELECT coalesce(jsonb_agg(jsonb_build_object(
            'id', b.id,
            'bidder_id', b.bidder_id,
            'bidder_name', bp.username,
            'amount', b.amount,
            'status', b.status,
            'created_at', b.created_at
          ) ORDER BY b.created_at DESC), '[]'::jsonb)
          FROM public.collectible_auction_bids b
          JOIN public.profiles bp ON bp.id = b.bidder_id
          WHERE b.auction_id = a.id
        )
      ) AS payload
    FROM public.collectible_auctions a
    JOIN public.profiles seller ON seller.id = a.seller_id
    LEFT JOIN public.profiles bidder ON bidder.id = a.current_bidder_id
    JOIN public.collectible_cards c ON c.id = a.card_id
    WHERE a.created_at >= now() - interval '60 days'
    ORDER BY a.created_at DESC
    LIMIT 100
  ) q;

  SELECT coalesce(jsonb_agg(q.payload ORDER BY q.created_at DESC), '[]'::jsonb)
  INTO v_trades
  FROM (
    SELECT t.created_at,
      jsonb_build_object(
        'id', t.id,
        'owner_id', t.owner_id,
        'owner_name', owner.username,
        'card_id', c.id,
        'card_name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path,
        'note', t.note,
        'status', t.status,
        'trade_type', t.trade_type,
        'created_at', t.created_at,
        'offers_count', (
          SELECT count(*) FROM public.collectible_trade_offers o
          WHERE o.listing_id = t.id AND o.status = 'pending'
        )
      ) AS payload
    FROM public.collectible_trade_listings t
    JOIN public.profiles owner ON owner.id = t.owner_id
    JOIN public.collectible_cards c ON c.id = t.card_id
    WHERE t.status = 'active'
    ORDER BY t.created_at DESC
    LIMIT 100
  ) q;

  SELECT coalesce(jsonb_agg(q.payload ORDER BY q.created_at DESC), '[]'::jsonb)
  INTO v_offers
  FROM (
    SELECT o.created_at,
      jsonb_build_object(
        'id', o.id,
        'listing_id', o.listing_id,
        'offerer_id', o.offerer_id,
        'offerer_name', offerer.username,
        'owner_id', t.owner_id,
        'owner_name', owner.username,
        'offered_card_id', offered.id,
        'offered_card_name', offered.name,
        'offered_public_number', offered.public_number,
        'offered_rarity_key', offered.rarity_key,
        'offered_storage_path', offered.storage_path,
        'requested_card_id', requested.id,
        'requested_card_name', requested.name,
        'requested_rarity_key', requested.rarity_key,
        'status', o.status,
        'note', o.note,
        'created_at', o.created_at,
        'responded_at', o.responded_at
      ) AS payload
    FROM public.collectible_trade_offers o
    JOIN public.collectible_trade_listings t ON t.id = o.listing_id
    JOIN public.profiles offerer ON offerer.id = o.offerer_id
    JOIN public.profiles owner ON owner.id = t.owner_id
    JOIN public.collectible_cards offered ON offered.id = o.offered_card_id
    JOIN public.collectible_cards requested ON requested.id = t.card_id
    WHERE o.offerer_id = v_user_id OR t.owner_id = v_user_id
    ORDER BY o.created_at DESC
    LIMIT 100
  ) q;

  IF v_unlocked THEN
    SELECT coalesce(jsonb_agg(q.payload ORDER BY q.rarity_key, q.card_name), '[]'::jsonb)
    INTO v_inventory
    FROM (
      SELECT c.rarity_key, c.name AS card_name,
        jsonb_build_object(
          'card_id', c.id,
          'name', c.name,
          'public_number', c.public_number,
          'rarity_key', c.rarity_key,
          'storage_path', c.storage_path,
          'quantity', u.quantity,
          'reserved', (
            (SELECT count(*) FROM public.collectible_auctions a
              WHERE a.seller_id = v_user_id AND a.card_id = c.id AND a.status = 'active')
            + (SELECT count(*) FROM public.collectible_trade_listings t
              WHERE t.owner_id = v_user_id AND t.card_id = c.id AND t.status = 'active')
            + (SELECT count(*) FROM public.collectible_trade_offers o
              WHERE o.offerer_id = v_user_id AND o.offered_card_id = c.id AND o.status = 'pending')
          ),
          'available_duplicates', greatest(
            u.quantity - 1 -
            (
              (SELECT count(*) FROM public.collectible_auctions a
                WHERE a.seller_id = v_user_id AND a.card_id = c.id AND a.status = 'active')
              + (SELECT count(*) FROM public.collectible_trade_listings t
                WHERE t.owner_id = v_user_id AND t.card_id = c.id AND t.status = 'active')
              + (SELECT count(*) FROM public.collectible_trade_offers o
                WHERE o.offerer_id = v_user_id AND o.offered_card_id = c.id AND o.status = 'pending')
            ),
            0
          )
        ) AS payload
      FROM public.user_collectible_cards u
      JOIN public.collectible_cards c ON c.id = u.card_id
      WHERE u.user_id = v_user_id AND u.quantity > 0
    ) q;
  END IF;

  RETURN jsonb_build_object(
    'wallet_balance', v_wallet_balance,
    'collection_unlocked', v_unlocked,
    'catalog_numbered_cards', (
      SELECT count(*) FROM public.collectible_cards c
      WHERE c.public_number BETWEEN 1 AND 90
        AND c.storage_path IS NOT NULL AND btrim(c.storage_path) <> ''
    ),
    'settled_auctions', v_settled,
    'auctions', v_auctions,
    'trade_listings', v_trades,
    'trade_offers', v_offers,
    'my_inventory', v_inventory,
    'server_time', now()
  );
END;
$function$


GRANT EXECUTE ON FUNCTION private.nt_api_secdef_impl_19172(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.nt_api_secdef_impl_19173(uuid, uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.nt_api_secdef_impl_19174(uuid, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.nt_api_secdef_impl_19177() TO authenticated, service_role;

COMMIT;