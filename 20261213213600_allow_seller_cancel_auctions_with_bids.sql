create or replace function public.cancel_collectible_auction(p_auction_id uuid)
returns boolean
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_auction public.collectible_auctions%rowtype;
  v_refunded_balance integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(913202612, 1);

  select *
    into v_auction
  from public.collectible_auctions
  where id = p_auction_id
  for update;

  if not found or v_auction.seller_id <> v_user_id then
    raise exception 'Non puoi modificare questa asta.';
  end if;

  if v_auction.status <> 'active' then
    raise exception 'Questa asta non è più attiva.';
  end if;

  if v_auction.ends_at <= now() then
    raise exception 'Il tempo dell''asta è scaduto: aggiorna la Bacheca per vedere il risultato.';
  end if;

  -- Release the leading bidder's reserved Aura when the seller cancels.
  if v_auction.current_bidder_id is not null and v_auction.current_bid > 0 then
    update public.bet_wallets
    set balance = balance + v_auction.current_bid,
        updated_at = now()
    where user_id = v_auction.current_bidder_id
    returning balance into v_refunded_balance;

    if not found then
      raise exception 'Non è stato possibile rimborsare l''offerta: portafoglio Aura non trovato.';
    end if;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (
      v_auction.current_bidder_id,
      v_auction.current_bid,
      'market_bid_refund',
      'Rimborso automatico: asta annullata dal venditore · asta ' || v_auction.id::text
    );

    update public.collectible_auction_bids
    set status = 'refunded'
    where auction_id = v_auction.id
      and status = 'leading';
  end if;

  update public.collectible_auctions
  set status = 'cancelled',
      current_bid = 0,
      current_bidder_id = null,
      winner_user_id = null,
      settled_at = now()
  where id = v_auction.id;

  return true;
end;
$function$;
