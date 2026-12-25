-- Keep the collectible marketplace payload limited to live activity.
-- Completed auction and trade records are intentionally discarded after settlement.

DO $migration$
DECLARE
  v_function_definition text;
BEGIN
  SELECT pg_get_functiondef('private.nt_api_secdef_impl_19177()'::regprocedure)
  INTO v_function_definition;

  IF position('v_settled := public.settle_expired_collectible_auctions();' IN v_function_definition) = 0
     OR position('WHERE a.created_at >= now() - interval ''60 days''' IN v_function_definition) = 0
     OR position('WHERE o.offerer_id = v_user_id OR t.owner_id = v_user_id' IN v_function_definition) = 0 THEN
    RAISE EXCEPTION 'Marketplace function changed unexpectedly; migration stopped without modifying it.';
  END IF;

  v_function_definition := replace(
    v_function_definition,
    '  v_settled := public.settle_expired_collectible_auctions();',
    $replacement$
  v_settled := public.settle_expired_collectible_auctions();

  -- Remove terminal records after settlement. Child bids and offers are removed
  -- by their existing ON DELETE CASCADE foreign keys.
  DELETE FROM public.collectible_auctions
  WHERE status IS DISTINCT FROM 'active';

  DELETE FROM public.collectible_trade_listings
  WHERE status IS DISTINCT FROM 'active';

  DELETE FROM public.collectible_trade_offers
  WHERE status IS DISTINCT FROM 'pending';$replacement$
  );

  v_function_definition := replace(
    v_function_definition,
    'WHERE a.created_at >= now() - interval ''60 days''',
    'WHERE a.status = ''active'' AND a.created_at >= now() - interval ''60 days'''
  );

  v_function_definition := replace(
    v_function_definition,
    'WHERE o.offerer_id = v_user_id OR t.owner_id = v_user_id',
    'WHERE (o.offerer_id = v_user_id OR t.owner_id = v_user_id) AND o.status = ''pending'''
  );

  IF position('WHERE a.status = ''active'' AND a.created_at >= now() - interval ''60 days''' IN v_function_definition) = 0
     OR position('AND o.status = ''pending''' IN v_function_definition) = 0 THEN
    RAISE EXCEPTION 'Marketplace filters were not applied; migration stopped.';
  END IF;

  EXECUTE v_function_definition;
END
$migration$;

-- Purge existing historical rows immediately. The same cleanup runs on each
-- marketplace read after expired auctions have been settled.
DELETE FROM public.collectible_auctions
WHERE status IS DISTINCT FROM 'active';

DELETE FROM public.collectible_trade_listings
WHERE status IS DISTINCT FROM 'active';

DELETE FROM public.collectible_trade_offers
WHERE status IS DISTINCT FROM 'pending';
