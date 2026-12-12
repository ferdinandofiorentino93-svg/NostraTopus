-- NostraTopus Bacheca: Aura auctions and same-rarity card exchanges.
-- Marketplace actions are server-authoritative, serialized and inventory-aware.
-- The personal collection gate remains tied to all 90 numbered cards.

create table if not exists public.collectible_auctions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete restrict,
  card_id uuid not null references public.collectible_cards(id) on delete restrict,
  starting_price integer not null check (starting_price > 0),
  current_bid integer not null default 0 check (current_bid >= 0),
  current_bidder_id uuid references public.profiles(id) on delete restrict,
  status text not null default 'active'
    check (status = any (array['active','sold','expired','cancelled']::text[])),
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  constraint collectible_auction_current_bid_state_check check (
    (current_bidder_id is null and current_bid = 0)
    or (current_bidder_id is not null and current_bid >= starting_price)
  ),
  constraint collectible_auction_not_self_bid_check check (
    current_bidder_id is null or current_bidder_id <> seller_id
  ),
  constraint collectible_auction_end_after_creation_check check (ends_at > created_at)
);

create index if not exists collectible_auctions_status_ends_idx
  on public.collectible_auctions(status, ends_at);
create index if not exists collectible_auctions_seller_card_idx
  on public.collectible_auctions(seller_id, card_id, status);

create table if not exists public.collectible_auction_bids (
  id uuid primary key default gen_random_uuid(),
  auction_id uuid not null references public.collectible_auctions(id) on delete cascade,
  bidder_id uuid not null references public.profiles(id) on delete restrict,
  amount integer not null check (amount > 0),
  charged_amount integer not null check (charged_amount > 0),
  status text not null default 'leading'
    check (status = any (array['leading','raised','outbid','won','refunded']::text[])),
  created_at timestamptz not null default now()
);

create index if not exists collectible_auction_bids_auction_time_idx
  on public.collectible_auction_bids(auction_id, created_at desc);
create index if not exists collectible_auction_bids_bidder_idx
  on public.collectible_auction_bids(bidder_id, created_at desc);

create table if not exists public.collectible_trade_listings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete restrict,
  card_id uuid not null references public.collectible_cards(id) on delete restrict,
  note text not null default '' check (char_length(note) <= 240),
  status text not null default 'active'
    check (status = any (array['active','completed','cancelled']::text[])),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index if not exists collectible_trade_listings_status_time_idx
  on public.collectible_trade_listings(status, created_at desc);
create index if not exists collectible_trade_listings_owner_card_idx
  on public.collectible_trade_listings(owner_id, card_id, status);

create table if not exists public.collectible_trade_offers (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.collectible_trade_listings(id) on delete cascade,
  offerer_id uuid not null references public.profiles(id) on delete restrict,
  offered_card_id uuid not null references public.collectible_cards(id) on delete restrict,
  note text not null default '' check (char_length(note) <= 240),
  status text not null default 'pending'
    check (status = any (array['pending','accepted','rejected','withdrawn']::text[])),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint collectible_trade_offer_not_self_check check (offerer_id is not null)
);

create unique index if not exists collectible_trade_one_pending_offer_per_user_idx
  on public.collectible_trade_offers(listing_id, offerer_id)
  where status = 'pending';
create index if not exists collectible_trade_offers_offerer_idx
  on public.collectible_trade_offers(offerer_id, status, created_at desc);
create index if not exists collectible_trade_offers_listing_idx
  on public.collectible_trade_offers(listing_id, status);

alter table public.collectible_auctions enable row level security;
alter table public.collectible_auction_bids enable row level security;
alter table public.collectible_trade_listings enable row level security;
alter table public.collectible_trade_offers enable row level security;

revoke all on table public.collectible_auctions from public, anon, authenticated;
revoke all on table public.collectible_auction_bids from public, anon, authenticated;
revoke all on table public.collectible_trade_listings from public, anon, authenticated;
revoke all on table public.collectible_trade_offers from public, anon, authenticated;

grant select on table public.collectible_auctions to authenticated;
grant select on table public.collectible_auction_bids to authenticated;
grant select on table public.collectible_trade_listings to authenticated;
grant select on table public.collectible_trade_offers to authenticated;

drop policy if exists "Signed-in players can view collectible auctions" on public.collectible_auctions;
create policy "Signed-in players can view collectible auctions"
  on public.collectible_auctions for select to authenticated using (true);

drop policy if exists "Signed-in players can view public auction bids" on public.collectible_auction_bids;
create policy "Signed-in players can view public auction bids"
  on public.collectible_auction_bids for select to authenticated using (true);

drop policy if exists "Signed-in players can view collectible trade listings" on public.collectible_trade_listings;
create policy "Signed-in players can view collectible trade listings"
  on public.collectible_trade_listings for select to authenticated using (true);

drop policy if exists "Participants can view their collectible trade offers" on public.collectible_trade_offers;
create policy "Participants can view their collectible trade offers"
  on public.collectible_trade_offers for select to authenticated
  using (
    offerer_id = (select auth.uid())
    or exists (
      select 1 from public.collectible_trade_listings l
      where l.id = listing_id and l.owner_id = (select auth.uid())
    )
  );

-- Extend the Aura transaction ledger without changing existing transaction kinds.
alter table public.bet_transactions
  drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund',
    'wheel_reward','wheel_gift','challenge_game','challenge_reward','card_burn',
    'market_bid','market_bid_refund','market_sale'
  ]::text[]));

-- All marketplace inventory and wallet operations use the same transaction lock.
-- This also lets duplicate-burning participate in the reservation system.
create or replace function public.settle_expired_collectible_auctions()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_auction public.collectible_auctions%rowtype;
  v_seller_quantity integer;
  v_settled integer := 0;
begin
  perform pg_advisory_xact_lock(913202612, 1);

  for v_auction in
    select a.*
    from public.collectible_auctions a
    where a.status = 'active' and a.ends_at <= now()
    order by a.ends_at, a.created_at
    for update skip locked
  loop
    if v_auction.current_bidder_id is null then
      update public.collectible_auctions
      set status = 'expired', settled_at = now()
      where id = v_auction.id;
    else
      select u.quantity
        into v_seller_quantity
      from public.user_collectible_cards u
      where u.user_id = v_auction.seller_id
        and u.card_id = v_auction.card_id
      for update;

      if v_seller_quantity is null or v_seller_quantity <= 1 then
        -- Defensive recovery: a reserved copy should never be spendable,
        -- but refund the leading bidder if the inventory is inconsistent.
        update public.bet_wallets
        set balance = balance + v_auction.current_bid, updated_at = now()
        where user_id = v_auction.current_bidder_id;

        insert into public.bet_transactions(user_id, amount, transaction_type, note)
        values (
          v_auction.current_bidder_id,
          v_auction.current_bid,
          'market_bid_refund',
          'Rimborso automatico: carta non più trasferibile per asta ' || v_auction.id::text
        );

        update public.collectible_auction_bids
        set status = 'refunded'
        where auction_id = v_auction.id and status = 'leading';

        update public.collectible_auctions
        set status = 'cancelled', settled_at = now()
        where id = v_auction.id;
      else
        update public.user_collectible_cards
        set quantity = quantity - 1, last_obtained_at = now()
        where user_id = v_auction.seller_id and card_id = v_auction.card_id;

        insert into public.user_collectible_cards(
          user_id, card_id, quantity, first_obtained_at, last_obtained_at
        )
        values (
          v_auction.current_bidder_id, v_auction.card_id, 1, now(), now()
        )
        on conflict (user_id, card_id)
        do update set
          quantity = public.user_collectible_cards.quantity + 1,
          last_obtained_at = now();

        update public.bet_wallets
        set balance = balance + v_auction.current_bid, updated_at = now()
        where user_id = v_auction.seller_id;

        insert into public.bet_transactions(user_id, amount, transaction_type, note)
        values (
          v_auction.seller_id,
          v_auction.current_bid,
          'market_sale',
          'Vendita all''asta della carta · asta ' || v_auction.id::text
        );

        update public.collectible_auction_bids
        set status = 'won'
        where auction_id = v_auction.id and status = 'leading';

        update public.collectible_auctions
        set status = 'sold',
            winner_user_id = v_auction.current_bidder_id,
            settled_at = now()
        where id = v_auction.id;
      end if;
    end if;

    v_settled := v_settled + 1;
  end loop;

  return v_settled;
end;
$function$;

alter table public.collectible_auctions
  add column if not exists winner_user_id uuid references public.profiles(id) on delete restrict;

create or replace function public.create_collectible_auction(
  p_card_id uuid,
  p_starting_price integer,
  p_duration_hours integer
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_quantity integer;
  v_reserved integer;
  v_auction_id uuid;
begin
  if v_user_id is null then raise exception 'Devi accedere alla Bacheca.' using errcode = '42501'; end if;
  if p_card_id is null or p_starting_price is null or p_starting_price < 1 then
    raise exception 'Seleziona una carta e un prezzo minimo valido.' using errcode = '22023';
  end if;
  if p_duration_hours not in (1, 6, 12, 24, 72, 168) then
    raise exception 'Durata non valida: scegli 1, 6, 12, 24, 72 o 168 ore.' using errcode = '22023';
  end if;
  if not public.collectible_catalog_is_complete() then
    raise exception 'La Bacheca si attiverà quando tutte le 90 carte numerate saranno caricate.';
  end if;

  perform pg_advisory_xact_lock(913202612, 1);

  select u.quantity into v_quantity
  from public.user_collectible_cards u
  where u.user_id = v_user_id and u.card_id = p_card_id
  for update;
  if not found then raise exception 'Questa carta non è presente nel tuo album.'; end if;

  select
    (select count(*) from public.collectible_auctions a
      where a.seller_id = v_user_id and a.card_id = p_card_id and a.status = 'active')
    + (select count(*) from public.collectible_trade_listings t
      where t.owner_id = v_user_id and t.card_id = p_card_id and t.status = 'active')
    + (select count(*) from public.collectible_trade_offers o
      where o.offerer_id = v_user_id and o.offered_card_id = p_card_id and o.status = 'pending')
  into v_reserved;

  if v_quantity - 1 - v_reserved < 1 then
    raise exception 'Puoi mettere all''asta soltanto una copia in eccesso: devi conservarne almeno una e non puoi riutilizzare copie già impegnate.';
  end if;

  insert into public.collectible_auctions(
    seller_id, card_id, starting_price, ends_at
  )
  values (
    v_user_id, p_card_id, p_starting_price, now() + make_interval(hours => p_duration_hours)
  )
  returning id into v_auction_id;

  return v_auction_id;
end;
$function$;

create or replace function public.place_collectible_auction_bid(
  p_auction_id uuid,
  p_amount integer
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_auction public.collectible_auctions%rowtype;
  v_wallet_balance integer;
  v_charge integer;
  v_new_balance integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per fare un''offerta.' using errcode = '42501'; end if;
  if p_auction_id is null or p_amount is null or p_amount < 1 then
    raise exception 'Importo dell''offerta non valido.' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(913202612, 1);

  select * into v_auction
  from public.collectible_auctions
  where id = p_auction_id
  for update;
  if not found then raise exception 'Asta non trovata.'; end if;
  if v_auction.status <> 'active' or v_auction.ends_at <= now() then
    raise exception 'Questa asta è terminata: aggiorna la Bacheca per vedere il risultato.';
  end if;
  if v_auction.seller_id = v_user_id then
    raise exception 'Non puoi rilanciare sulla tua asta.';
  end if;
  if p_amount < v_auction.starting_price or p_amount <= v_auction.current_bid then
    raise exception 'Il rilancio minimo è % Aura.', greatest(v_auction.starting_price, v_auction.current_bid + 1);
  end if;

  v_charge := p_amount - case when v_auction.current_bidder_id = v_user_id then v_auction.current_bid else 0 end;

  select w.balance into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id
  for update;
  if not found then raise exception 'Portafoglio Aura non trovato.'; end if;
  if v_wallet_balance < v_charge then
    raise exception 'Aura insufficiente: servono ancora % Aura per questo rilancio.', v_charge;
  end if;

  if v_auction.current_bidder_id is not null then
    if v_auction.current_bidder_id = v_user_id then
      update public.collectible_auction_bids
      set status = 'raised'
      where auction_id = v_auction.id and bidder_id = v_user_id and status = 'leading';
    else
      update public.bet_wallets
      set balance = balance + v_auction.current_bid, updated_at = now()
      where user_id = v_auction.current_bidder_id;

      insert into public.bet_transactions(user_id, amount, transaction_type, note)
      values (
        v_auction.current_bidder_id,
        v_auction.current_bid,
        'market_bid_refund',
        'Rimborso automatico: la tua offerta è stata superata nell''asta ' || v_auction.id::text
      );

      update public.collectible_auction_bids
      set status = 'outbid'
      where auction_id = v_auction.id and status = 'leading';
    end if;
  end if;

  update public.bet_wallets
  set balance = balance - v_charge, updated_at = now()
  where user_id = v_user_id
  returning balance into v_new_balance;

  insert into public.bet_transactions(user_id, amount, transaction_type, note)
  values (
    v_user_id,
    -v_charge,
    'market_bid',
    case when v_charge = p_amount
      then 'Aura impegnata per un''offerta nell''asta ' || v_auction.id::text
      else 'Rilancio sulla propria offerta: Aura aggiuntiva impegnata nell''asta ' || v_auction.id::text
    end
  );

  insert into public.collectible_auction_bids(auction_id, bidder_id, amount, charged_amount, status)
  values (v_auction.id, v_user_id, p_amount, v_charge, 'leading');

  update public.collectible_auctions
  set current_bid = p_amount, current_bidder_id = v_user_id
  where id = v_auction.id;

  return jsonb_build_object(
    'auction_id', v_auction.id,
    'current_bid', p_amount,
    'charged_amount', v_charge,
    'wallet_balance', v_new_balance,
    'ends_at', v_auction.ends_at
  );
end;
$function$;

create or replace function public.cancel_collectible_auction(p_auction_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_auction public.collectible_auctions%rowtype;
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(913202612, 1);

  select * into v_auction
  from public.collectible_auctions
  where id = p_auction_id
  for update;
  if not found or v_auction.seller_id <> v_user_id then
    raise exception 'Non puoi modificare questa asta.';
  end if;
  if v_auction.status <> 'active' then raise exception 'Questa asta non è più attiva.'; end if;
  if v_auction.current_bidder_id is not null then
    raise exception 'Non puoi ritirare un''asta che ha già ricevuto offerte.';
  end if;

  update public.collectible_auctions
  set status = 'cancelled', settled_at = now()
  where id = v_auction.id;
  return true;
end;
$function$;

create or replace function public.create_collectible_trade_listing(
  p_card_id uuid,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_quantity integer;
  v_reserved integer;
  v_listing_id uuid;
begin
  if v_user_id is null then raise exception 'Devi accedere alla Bacheca.' using errcode = '42501'; end if;
  if p_card_id is null then raise exception 'Seleziona una carta da scambiare.'; end if;
  if char_length(coalesce(p_note,'')) > 240 then raise exception 'La nota può contenere al massimo 240 caratteri.'; end if;
  if not public.collectible_catalog_is_complete() then
    raise exception 'Gli scambi si attiveranno quando tutte le 90 carte numerate saranno caricate.';
  end if;

  perform pg_advisory_xact_lock(913202612, 1);

  select u.quantity into v_quantity
  from public.user_collectible_cards u
  where u.user_id = v_user_id and u.card_id = p_card_id
  for update;
  if not found then raise exception 'Questa carta non è presente nel tuo album.'; end if;

  select
    (select count(*) from public.collectible_auctions a
      where a.seller_id = v_user_id and a.card_id = p_card_id and a.status = 'active')
    + (select count(*) from public.collectible_trade_listings t
      where t.owner_id = v_user_id and t.card_id = p_card_id and t.status = 'active')
    + (select count(*) from public.collectible_trade_offers o
      where o.offerer_id = v_user_id and o.offered_card_id = p_card_id and o.status = 'pending')
  into v_reserved;

  if v_quantity - 1 - v_reserved < 1 then
    raise exception 'Puoi proporre soltanto un doppione libero: devi conservarne almeno una copia.';
  end if;

  insert into public.collectible_trade_listings(owner_id, card_id, note)
  values (v_user_id, p_card_id, coalesce(p_note,''))
  returning id into v_listing_id;
  return v_listing_id;
end;
$function$;

create or replace function public.propose_collectible_trade(
  p_listing_id uuid,
  p_card_id uuid,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_listing public.collectible_trade_listings%rowtype;
  v_listing_rarity text;
  v_offer_rarity text;
  v_quantity integer;
  v_reserved integer;
  v_offer_id uuid;
begin
  if v_user_id is null then raise exception 'Devi accedere per proporre uno scambio.' using errcode = '42501'; end if;
  if p_listing_id is null or p_card_id is null then raise exception 'Seleziona l''annuncio e la carta da offrire.'; end if;
  if char_length(coalesce(p_note,'')) > 240 then raise exception 'La nota può contenere al massimo 240 caratteri.'; end if;
  if not public.collectible_catalog_is_complete() then raise exception 'Gli scambi non sono ancora attivi.'; end if;

  perform pg_advisory_xact_lock(913202612, 1);

  select * into v_listing
  from public.collectible_trade_listings
  where id = p_listing_id
  for update;
  if not found or v_listing.status <> 'active' then raise exception 'Questo annuncio non è più disponibile.'; end if;
  if v_listing.owner_id = v_user_id then raise exception 'Non puoi proporre uno scambio a te stesso.'; end if;
  if v_listing.card_id = p_card_id then raise exception 'Proponi una carta diversa da quella dell''annuncio.'; end if;

  select c.rarity_key into v_listing_rarity
  from public.collectible_cards c where c.id = v_listing.card_id;
  select c.rarity_key into v_offer_rarity
  from public.collectible_cards c where c.id = p_card_id;
  if v_listing_rarity is null or v_offer_rarity is null or v_listing_rarity <> v_offer_rarity then
    raise exception 'Puoi scambiare soltanto carte della stessa rarità.';
  end if;

  if exists (
    select 1 from public.collectible_trade_offers o
    where o.listing_id = p_listing_id and o.offerer_id = v_user_id and o.status = 'pending'
  ) then
    raise exception 'Hai già una proposta in attesa per questo annuncio.';
  end if;

  select u.quantity into v_quantity
  from public.user_collectible_cards u
  where u.user_id = v_user_id and u.card_id = p_card_id
  for update;
  if not found then raise exception 'La carta che vuoi offrire non è nel tuo album.'; end if;

  select
    (select count(*) from public.collectible_auctions a
      where a.seller_id = v_user_id and a.card_id = p_card_id and a.status = 'active')
    + (select count(*) from public.collectible_trade_listings t
      where t.owner_id = v_user_id and t.card_id = p_card_id and t.status = 'active')
    + (select count(*) from public.collectible_trade_offers o
      where o.offerer_id = v_user_id and o.offered_card_id = p_card_id and o.status = 'pending')
  into v_reserved;

  if v_quantity - 1 - v_reserved < 1 then
    raise exception 'Puoi offrire soltanto un doppione libero: devi conservarne almeno una copia.';
  end if;

  insert into public.collectible_trade_offers(listing_id, offerer_id, offered_card_id, note)
  values (p_listing_id, v_user_id, p_card_id, coalesce(p_note,''))
  returning id into v_offer_id;
  return v_offer_id;
end;
$function$;

create or replace function public.respond_collectible_trade_offer(
  p_offer_id uuid,
  p_accept boolean
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_offer public.collectible_trade_offers%rowtype;
  v_listing public.collectible_trade_listings%rowtype;
  v_listing_rarity text;
  v_offer_rarity text;
  v_owner_quantity integer;
  v_offerer_quantity integer;
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode = '42501'; end if;
  if p_offer_id is null or p_accept is null then raise exception 'Risposta allo scambio non valida.'; end if;
  perform pg_advisory_xact_lock(913202612, 1);

  select * into v_offer
  from public.collectible_trade_offers
  where id = p_offer_id
  for update;
  if not found or v_offer.status <> 'pending' then raise exception 'Questa proposta non è più in attesa.'; end if;

  select * into v_listing
  from public.collectible_trade_listings
  where id = v_offer.listing_id
  for update;
  if not found or v_listing.owner_id <> v_user_id then
    raise exception 'Solo il proprietario dell''annuncio può rispondere alla proposta.';
  end if;
  if v_listing.status <> 'active' then raise exception 'L''annuncio non è più disponibile.'; end if;

  if not p_accept then
    update public.collectible_trade_offers
    set status = 'rejected', responded_at = now()
    where id = v_offer.id;
    return jsonb_build_object('accepted', false, 'offer_id', v_offer.id);
  end if;

  select c.rarity_key into v_listing_rarity
  from public.collectible_cards c where c.id = v_listing.card_id;
  select c.rarity_key into v_offer_rarity
  from public.collectible_cards c where c.id = v_offer.offered_card_id;
  if v_listing_rarity is null or v_offer_rarity is null or v_listing_rarity <> v_offer_rarity then
    raise exception 'Scambio non valido: le due carte devono avere la stessa rarità.';
  end if;

  select u.quantity into v_owner_quantity
  from public.user_collectible_cards u
  where u.user_id = v_listing.owner_id and u.card_id = v_listing.card_id
  for update;
  select u.quantity into v_offerer_quantity
  from public.user_collectible_cards u
  where u.user_id = v_offer.offerer_id and u.card_id = v_offer.offered_card_id
  for update;

  if v_owner_quantity is null or v_owner_quantity <= 1
     or v_offerer_quantity is null or v_offerer_quantity <= 1 then
    raise exception 'Una delle due copie non è più disponibile per lo scambio.';
  end if;

  update public.user_collectible_cards
  set quantity = quantity - 1, last_obtained_at = now()
  where user_id = v_listing.owner_id and card_id = v_listing.card_id;

  update public.user_collectible_cards
  set quantity = quantity - 1, last_obtained_at = now()
  where user_id = v_offer.offerer_id and card_id = v_offer.offered_card_id;

  insert into public.user_collectible_cards(user_id, card_id, quantity, first_obtained_at, last_obtained_at)
  values (v_listing.owner_id, v_offer.offered_card_id, 1, now(), now())
  on conflict (user_id, card_id)
  do update set quantity = public.user_collectible_cards.quantity + 1, last_obtained_at = now();

  insert into public.user_collectible_cards(user_id, card_id, quantity, first_obtained_at, last_obtained_at)
  values (v_offer.offerer_id, v_listing.card_id, 1, now(), now())
  on conflict (user_id, card_id)
  do update set quantity = public.user_collectible_cards.quantity + 1, last_obtained_at = now();

  update public.collectible_trade_offers
  set status = 'accepted', responded_at = now()
  where id = v_offer.id;

  update public.collectible_trade_offers
  set status = 'rejected', responded_at = now()
  where listing_id = v_listing.id and id <> v_offer.id and status = 'pending';

  update public.collectible_trade_listings
  set status = 'completed', closed_at = now()
  where id = v_listing.id;

  return jsonb_build_object(
    'accepted', true,
    'listing_id', v_listing.id,
    'offer_id', v_offer.id,
    'owner_received_card_id', v_offer.offered_card_id,
    'offerer_received_card_id', v_listing.card_id
  );
end;
$function$;

create or replace function public.cancel_collectible_trade_listing(p_listing_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_listing public.collectible_trade_listings%rowtype;
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(913202612, 1);

  select * into v_listing
  from public.collectible_trade_listings
  where id = p_listing_id
  for update;
  if not found or v_listing.owner_id <> v_user_id then raise exception 'Non puoi ritirare questo annuncio.'; end if;
  if v_listing.status <> 'active' then raise exception 'Questo annuncio non è più attivo.'; end if;

  update public.collectible_trade_offers
  set status = 'rejected', responded_at = now()
  where listing_id = v_listing.id and status = 'pending';

  update public.collectible_trade_listings
  set status = 'cancelled', closed_at = now()
  where id = v_listing.id;
  return true;
end;
$function$;

create or replace function public.withdraw_collectible_trade_offer(p_offer_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(913202612, 1);

  update public.collectible_trade_offers
  set status = 'withdrawn', responded_at = now()
  where id = p_offer_id and offerer_id = v_user_id and status = 'pending';

  if not found then raise exception 'La proposta non è più ritirabile.'; end if;
  return true;
end;
$function$;

create or replace function public.get_collectible_marketplace()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_wallet_balance integer := 0;
  v_auctions jsonb := '[]'::jsonb;
  v_trades jsonb := '[]'::jsonb;
  v_offers jsonb := '[]'::jsonb;
  v_inventory jsonb := '[]'::jsonb;
  v_settled integer := 0;
  v_unlocked boolean;
begin
  if v_user_id is null then raise exception 'Devi accedere alla Bacheca.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles p where p.id = v_user_id) then
    raise exception 'Profilo non trovato.' using errcode = '42501';
  end if;

  v_settled := public.settle_expired_collectible_auctions();
  v_unlocked := public.collectible_catalog_is_complete();

  select coalesce(w.balance, 0) into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;

  select coalesce(jsonb_agg(q.payload order by q.created_at desc), '[]'::jsonb)
  into v_auctions
  from (
    select
      a.created_at,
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
        'created_at', a.created_at,
        'settled_at', a.settled_at,
        'winner_user_id', a.winner_user_id,
        'bids', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'id', b.id,
              'bidder_id', b.bidder_id,
              'bidder_name', bp.username,
              'amount', b.amount,
              'status', b.status,
              'created_at', b.created_at
            ) order by b.created_at desc
          ), '[]'::jsonb)
          from public.collectible_auction_bids b
          join public.profiles bp on bp.id = b.bidder_id
          where b.auction_id = a.id
        )
      ) as payload
    from public.collectible_auctions a
    join public.profiles seller on seller.id = a.seller_id
    left join public.profiles bidder on bidder.id = a.current_bidder_id
    join public.collectible_cards c on c.id = a.card_id
    where a.created_at >= now() - interval '60 days'
    order by a.created_at desc
    limit 100
  ) q;

  select coalesce(jsonb_agg(q.payload order by q.created_at desc), '[]'::jsonb)
  into v_trades
  from (
    select
      t.created_at,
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
        'created_at', t.created_at,
        'offers_count', (
          select count(*) from public.collectible_trade_offers o
          where o.listing_id = t.id and o.status = 'pending'
        )
      ) as payload
    from public.collectible_trade_listings t
    join public.profiles owner on owner.id = t.owner_id
    join public.collectible_cards c on c.id = t.card_id
    where t.status = 'active'
    order by t.created_at desc
    limit 100
  ) q;

  select coalesce(jsonb_agg(q.payload order by q.created_at desc), '[]'::jsonb)
  into v_offers
  from (
    select
      o.created_at,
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
      ) as payload
    from public.collectible_trade_offers o
    join public.collectible_trade_listings t on t.id = o.listing_id
    join public.profiles offerer on offerer.id = o.offerer_id
    join public.profiles owner on owner.id = t.owner_id
    join public.collectible_cards offered on offered.id = o.offered_card_id
    join public.collectible_cards requested on requested.id = t.card_id
    where o.offerer_id = v_user_id or t.owner_id = v_user_id
    order by o.created_at desc
    limit 100
  ) q;

  if v_unlocked then
    select coalesce(jsonb_agg(q.payload order by q.rarity_key, q.card_name), '[]'::jsonb)
    into v_inventory
    from (
      select
        c.rarity_key,
        c.name as card_name,
        jsonb_build_object(
          'card_id', c.id,
          'name', c.name,
          'public_number', c.public_number,
          'rarity_key', c.rarity_key,
          'storage_path', c.storage_path,
          'quantity', u.quantity,
          'reserved', (
            (select count(*) from public.collectible_auctions a
              where a.seller_id = v_user_id and a.card_id = c.id and a.status = 'active')
            + (select count(*) from public.collectible_trade_listings t
              where t.owner_id = v_user_id and t.card_id = c.id and t.status = 'active')
            + (select count(*) from public.collectible_trade_offers o
              where o.offerer_id = v_user_id and o.offered_card_id = c.id and o.status = 'pending')
          ),
          'available_duplicates', greatest(
            u.quantity - 1 -
            (
              (select count(*) from public.collectible_auctions a
                where a.seller_id = v_user_id and a.card_id = c.id and a.status = 'active')
              + (select count(*) from public.collectible_trade_listings t
                where t.owner_id = v_user_id and t.card_id = c.id and t.status = 'active')
              + (select count(*) from public.collectible_trade_offers o
                where o.offerer_id = v_user_id and o.offered_card_id = c.id and o.status = 'pending')
            ),
            0
          )
        ) as payload
      from public.user_collectible_cards u
      join public.collectible_cards c on c.id = u.card_id
      where u.user_id = v_user_id and u.quantity > 0
    ) q;
  end if;

  return jsonb_build_object(
    'wallet_balance', v_wallet_balance,
    'collection_unlocked', v_unlocked,
    'catalog_numbered_cards', (
      select count(*) from public.collectible_cards c
      where c.public_number between 1 and 90
        and c.storage_path is not null and btrim(c.storage_path) <> ''
    ),
    'settled_auctions', v_settled,
    'auctions', v_auctions,
    'trade_listings', v_trades,
    'trade_offers', v_offers,
    'my_inventory', v_inventory,
    'server_time', now()
  );
end;
$function$;

-- Prevent burning a duplicate that is currently reserved by an auction,
-- an exchange listing or a pending exchange offer.
create or replace function public.burn_collectible_duplicates(p_card_id uuid, p_quantity integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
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
  if not public.collectible_catalog_is_complete() then
    raise exception 'La conversione dei doppioni si attiverà al completamento delle 90 carte numerate.';
  end if;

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

-- Only the public board reader is needed by normal clients. Mutations are
-- exposed through narrow authenticated RPCs; the internal settlement helper
-- is reserved for the board reader and the scheduled database job.
revoke all on function public.settle_expired_collectible_auctions() from public, anon, authenticated;
revoke all on function public.create_collectible_auction(uuid,integer,integer) from public, anon;
revoke all on function public.place_collectible_auction_bid(uuid,integer) from public, anon;
revoke all on function public.cancel_collectible_auction(uuid) from public, anon;
revoke all on function public.create_collectible_trade_listing(uuid,text) from public, anon;
revoke all on function public.propose_collectible_trade(uuid,uuid,text) from public, anon;
revoke all on function public.respond_collectible_trade_offer(uuid,boolean) from public, anon;
revoke all on function public.cancel_collectible_trade_listing(uuid) from public, anon;
revoke all on function public.withdraw_collectible_trade_offer(uuid) from public, anon;
revoke all on function public.get_collectible_marketplace() from public, anon;

grant execute on function public.create_collectible_auction(uuid,integer,integer) to authenticated;
grant execute on function public.place_collectible_auction_bid(uuid,integer) to authenticated;
grant execute on function public.cancel_collectible_auction(uuid) to authenticated;
grant execute on function public.create_collectible_trade_listing(uuid,text) to authenticated;
grant execute on function public.propose_collectible_trade(uuid,uuid,text) to authenticated;
grant execute on function public.respond_collectible_trade_offer(uuid,boolean) to authenticated;
grant execute on function public.cancel_collectible_trade_listing(uuid) to authenticated;
grant execute on function public.withdraw_collectible_trade_offer(uuid) to authenticated;
grant execute on function public.get_collectible_marketplace() to authenticated;
grant execute on function public.burn_collectible_duplicates(uuid,integer) to authenticated;

-- Close every auction within one minute of its end, even if nobody is viewing
-- the Bacheca. The board reader also settles overdue auctions on demand.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $schedule_market_auctions$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select jobid from cron.job
    where jobname = 'nostratopus-collectible-auction-settlement'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'nostratopus-collectible-auction-settlement',
    '* * * * *',
    'select public.settle_expired_collectible_auctions();'
  );
end;
$schedule_market_auctions$;
