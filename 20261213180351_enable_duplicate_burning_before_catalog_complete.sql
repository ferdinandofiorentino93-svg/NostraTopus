-- Enable duplicate conversion before the 90-card standard catalog is complete.
CREATE OR REPLACE FUNCTION public.burn_collectible_duplicates(p_card_id uuid, p_quantity integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_rarity text;
  v_card_name text;
  v_public_number smallint;
  v_owned integer;
  v_reward integer;
  v_remaining integer;
  v_balance integer;
  v_reserved integer;
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode='42501'; end if;
  if p_quantity is null or p_quantity < 1 then raise exception 'Quantità non valida.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(913202612, 1);

  select c.rarity_key,c.name,c.public_number,u.quantity
    into v_rarity,v_card_name,v_public_number,v_owned
  from public.user_collectible_cards u
  join public.collectible_cards c on c.id=u.card_id
  where u.user_id=v_user_id and u.card_id=p_card_id
  for update of u;

  if not found then raise exception 'Questa carta non è presente nella tua collezione.'; end if;
  v_reward := case v_rarity
    when 'non-dignitosa' then 2
    when 'dignitosa' then 20
    when 'cmp' then 50
    when 'profetica' then 100
    else null end;
  if v_reward is null then
    raise exception 'Questa rarità è protetta e non può essere bruciata.';
  end if;

  select
    (select count(*) from public.collectible_auctions a
      where a.seller_id=v_user_id and a.card_id=p_card_id and a.status='active')
    + (select count(*) from public.collectible_trade_listings t
      where t.owner_id=v_user_id and t.card_id=p_card_id and t.status='active')
    + (select count(*) from public.collectible_trade_offers o
      where o.offerer_id=v_user_id and o.offered_card_id=p_card_id and o.status='pending')
  into v_reserved;

  if p_quantity > v_owned - 1 - v_reserved then
    raise exception 'Puoi bruciare soltanto doppioni non impegnati: conserva una copia e libera prima le carte in asta o in scambio.';
  end if;

  update public.user_collectible_cards
    set quantity=quantity-p_quantity
    where user_id=v_user_id and card_id=p_card_id
    returning quantity into v_remaining;

  update public.bet_wallets
    set balance=balance+(p_quantity*v_reward),updated_at=now()
    where user_id=v_user_id
    returning balance into v_balance;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;

  insert into public.bet_transactions(user_id,bet_id,amount,transaction_type,note)
  values(v_user_id,null,p_quantity*v_reward,'card_burn',
    format('Conversione di %s doppioni di %s (%s)',p_quantity,v_card_name,v_rarity));

  return jsonb_build_object(
    'card_id',p_card_id,'card_name',v_card_name,'rarity_key',v_rarity,
    'quantity_burned',p_quantity,'remaining_quantity',v_remaining,
    'aura_earned',p_quantity*v_reward,'new_balance',v_balance
  );
end;
$function$;

grant execute on function public.burn_collectible_duplicates(uuid,integer) to authenticated;
