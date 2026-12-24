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

  SELECT * INTO v_listing_card FROM public.collectible_cards WHERE id = v_listing.card_id;
  SELECT * INTO v_offer_card FROM public.collectible_cards WHERE id = v_offer.offered_card_id;

  -- An Outnumbered exchange is symmetric: both the listing owner and proposer may transfer their only copy.
  v_single_copy_mode := v_listing.trade_type = 'outnumbered'
    OR (v_listing_card.rarity_key = 'profetica' AND v_listing_card.public_number IS NULL);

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
      WHERE t.owner_id = v_listing.owner_id AND t.card_id = v_listing.card_id AND t.id <> v_listing.id AND t.status = 'active')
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

  -- The quantity CHECK requires values >= 1: delete one-copy rows before decrementing.
  IF v_single_copy_mode THEN
    DELETE FROM public.user_collectible_cards
    WHERE quantity = 1
      AND ((user_id = v_listing.owner_id AND card_id = v_listing.card_id)
        OR (user_id = v_offer.offerer_id AND card_id = v_offer.offered_card_id));
  END IF;

  UPDATE public.user_collectible_cards
  SET quantity = quantity - 1, last_obtained_at = now()
  WHERE user_id = v_listing.owner_id AND card_id = v_listing.card_id
    AND (NOT v_single_copy_mode OR quantity > 1);

  UPDATE public.user_collectible_cards
  SET quantity = quantity - 1, last_obtained_at = now()
  WHERE user_id = v_offer.offerer_id AND card_id = v_offer.offered_card_id
    AND (NOT v_single_copy_mode OR quantity > 1);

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
