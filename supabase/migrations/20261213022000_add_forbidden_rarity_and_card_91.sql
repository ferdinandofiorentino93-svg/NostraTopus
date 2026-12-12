-- Reserve card #91 for the one-and-only Forbidden rarity.
-- Forbidden: 0.001% per card pull (about one in 100,000).
-- The real album and marketplace unlock only when all 91 numbered cards have images.
-- Bingo remains on the original 1-90 number range.

ALTER TABLE public.collectible_cards DROP CONSTRAINT IF EXISTS collectible_cards_public_number_check;
ALTER TABLE public.collectible_cards ADD CONSTRAINT collectible_cards_public_number_check CHECK (public_number IS NULL OR (public_number >= 1 AND public_number <= 91));

ALTER TABLE public.collectible_cards DROP CONSTRAINT IF EXISTS collectible_cards_rarity_key_check;
ALTER TABLE public.collectible_cards ADD CONSTRAINT collectible_cards_rarity_key_check CHECK (rarity_key = ANY (ARRAY['non-dignitosa'::text,'dignitosa'::text,'cmp'::text,'profetica'::text,'indegna'::text,'omega'::text,'forbidden'::text]));

ALTER TABLE public.collectible_cards DROP CONSTRAINT IF EXISTS collectible_cards_forbidden_number_check;
ALTER TABLE public.collectible_cards ADD CONSTRAINT collectible_cards_forbidden_number_check CHECK ((rarity_key='forbidden' AND public_number=91) OR (rarity_key<>'forbidden' AND public_number IS DISTINCT FROM 91));

CREATE UNIQUE INDEX IF NOT EXISTS collectible_cards_forbidden_singleton_idx ON public.collectible_cards(rarity_key) WHERE rarity_key='forbidden';

INSERT INTO public.collectible_cards(name,public_number,rarity_key,storage_path,updated_at)
SELECT 'Carta Forbidden',91,'forbidden',NULL,now()
WHERE NOT EXISTS(SELECT 1 FROM public.collectible_cards WHERE public_number=91 OR rarity_key='forbidden');

INSERT INTO public.collectible_card_private_ids(card_id,internal_id,updated_at)
SELECT c.id,'FORBIDDEN-91',now() FROM public.collectible_cards c
WHERE c.public_number=91 AND c.rarity_key='forbidden'
ON CONFLICT(card_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.save_collectible_card(p_card_id uuid, p_internal_id text, p_name text, p_public_number smallint, p_rarity_key text, p_storage_path text)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_card_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Solo gli amministratori possono gestire il catalogo.' using errcode = '42501';
  end if;
  if p_internal_id is null or length(trim(p_internal_id)) = 0 or length(trim(p_internal_id)) > 32 then
    raise exception 'Codice identificativo non valido.' using errcode = '22023';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nome della carta obbligatorio.' using errcode = '22023';
  end if;
  if p_rarity_key not in ('non-dignitosa','dignitosa','cmp','profetica','indegna','omega','forbidden') then
    raise exception 'Rarità non valida.' using errcode = '22023';
  end if;
  if (p_rarity_key = 'indegna' and p_public_number is not null)
     or (p_rarity_key = 'forbidden' and p_public_number is distinct from 91)
     or (p_rarity_key not in ('indegna','forbidden') and (p_public_number is null or p_public_number < 1 or p_public_number > 90)) then
    raise exception 'Indegna non ha numero; Forbidden è riservata al numero 91; le altre rarità usano i numeri da 1 a 90.' using errcode = '22023';
  end if;

  if p_card_id is null then
    insert into public.collectible_cards (name,public_number,rarity_key,storage_path,created_by,updated_at)
    values (trim(p_name),p_public_number,p_rarity_key,p_storage_path,auth.uid(),now())
    returning id into v_card_id;
  else
    update public.collectible_cards
      set name=trim(p_name),public_number=p_public_number,rarity_key=p_rarity_key,
          storage_path=p_storage_path,updated_at=now()
      where id=p_card_id returning id into v_card_id;
    if v_card_id is null then raise exception 'Carta non trovata.' using errcode = 'P0002'; end if;
  end if;

  insert into public.collectible_card_private_ids(card_id,internal_id,updated_at)
  values(v_card_id,trim(p_internal_id),now())
  on conflict(card_id) do update set internal_id=excluded.internal_id,updated_at=now();
  return v_card_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_collectible_card(p_card_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_storage_path text;
  v_rarity text;
begin
  if v_user_id is null or not exists (
    select 1
    from public.profiles p
    where p.id = v_user_id
      and p.role = 'admin'
  ) then
    raise exception 'Solo gli amministratori possono eliminare carte dal catalogo.'
      using errcode = '42501';
  end if;

  -- Lock the card row so a pack cannot assign it while it is being removed.
  select c.storage_path, c.rarity_key
    into v_storage_path, v_rarity
  from public.collectible_cards c
  where c.id = p_card_id
  for update;

  if not found then
    raise exception 'Carta non trovata.'
      using errcode = 'P0002';
  end if;

  if v_rarity = 'forbidden' then
    raise exception 'La posizione Forbidden #91 è riservata e non può essere eliminata.'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from public.user_collectible_cards u
    where u.card_id = p_card_id
  ) then
    raise exception 'Questa carta è già presente in uno o più album personali. Per sostituirla, aprila in modifica e carica la nuova illustrazione.'
      using errcode = 'P0001';
  end if;

  delete from public.collectible_cards
  where id = p_card_id;

  -- The private M-code record is removed by its ON DELETE CASCADE relation.
  return v_storage_path;
end;
$function$;

CREATE OR REPLACE FUNCTION public.collectible_catalog_is_complete()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select count(*) = 91
    and count(distinct c.public_number) = 91
    and min(c.public_number) = 1
    and max(c.public_number) = 91
    and count(*) filter (where c.storage_path is null or btrim(c.storage_path) = '') = 0
  from public.collectible_cards c
  where c.public_number between 1 and 91;
$function$;

CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
begin
  if v_roll < 0.001 then v_selected_rarity := 'forbidden';
  elsif v_roll < 0.251 then v_selected_rarity := 'omega';
  elsif v_roll < 0.751 then v_selected_rarity := 'profetica';
  elsif v_roll < 6.126 then v_selected_rarity := 'cmp';
  elsif v_roll < 22.751 then v_selected_rarity := 'dignitosa';
  elsif v_roll < 52.501 then v_selected_rarity := 'non-dignitosa';
  else v_selected_rarity := 'indegna';
  end if;

  select c.id into v_card_id
  from public.collectible_cards c
  where c.rarity_key = v_selected_rarity
    and c.storage_path is not null and pg_catalog.btrim(c.storage_path) <> ''
  order by pg_catalog.random() limit 1;
  if v_card_id is not null then return v_card_id; end if;

  if v_selected_rarity = 'indegna' then
    v_fallback_rarities := array['non-dignitosa']::text[];
  else
    v_fallback_rarities := array['indegna','non-dignitosa']::text[];
  end if;
  foreach v_fallback_rarity in array v_fallback_rarities loop
    select c.id into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_fallback_rarity
      and c.storage_path is not null and pg_catalog.btrim(c.storage_path) <> ''
    order by pg_catalog.random() limit 1;
    if v_card_id is not null then return v_card_id; end if;
  end loop;

  raise exception 'Per aprire una bustina serve almeno una carta Indegna o Non Dignitosa con immagine caricata.'
    using errcode = 'P0001';
end;
$function$;

CREATE OR REPLACE FUNCTION public.open_collectible_pack()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  -- The real personal collection remains locked until all 91 numbered cards
  -- have an uploaded image, exactly as before.
  if (
    select count(*) from public.collectible_cards c
    where c.public_number between 1 and 91
      and c.storage_path is not null and btrim(c.storage_path) <> ''
  ) <> 91
  or (
    select count(distinct c.public_number) from public.collectible_cards c
    where c.public_number between 1 and 91
      and c.storage_path is not null and btrim(c.storage_path) <> ''
  ) <> 91
  or exists (
    select 1 from generate_series(1,91) n
    where not exists (
      select 1 from public.collectible_cards c
      where c.public_number = n
        and c.storage_path is not null
        and btrim(c.storage_path) <> ''
    )
  ) then
    raise exception 'La collezione personale si attiva soltanto quando tutte le 91 carte numerate sono caricate.';
  end if;

  -- Five independent pulls, using the same fixed odds as preview mode.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate();
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  insert into public.user_collectible_cards (
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  select
    v_user_id,
    d.card_id,
    count(*)::integer,
    now(),
    now()
  from unnest(v_drawn_ids) as d(card_id)
  group by d.card_id
  on conflict (user_id, card_id)
  do update set
    quantity = public.user_collectible_cards.quantity + excluded.quantity,
    last_obtained_at = now();

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path
      )
      order by d.ordinality
    ),
    '[]'::jsonb
  )
  into v_pack
  from unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
  join public.collectible_cards c on c.id = d.card_id;

  return v_pack;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_collectible_marketplace()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
      where c.public_number between 1 and 91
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

CREATE OR REPLACE FUNCTION public.create_collectible_auction(p_card_id uuid, p_starting_price integer, p_duration_hours integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    raise exception 'La Bacheca si attiverà quando tutte le 91 carte numerate saranno caricate.';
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

CREATE OR REPLACE FUNCTION public.create_collectible_trade_listing(p_card_id uuid, p_note text DEFAULT ''::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    raise exception 'Gli scambi si attiveranno quando tutte le 91 carte numerate saranno caricate.';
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
  if not public.collectible_catalog_is_complete() then
    raise exception 'La conversione dei doppioni si attiverà al completamento delle 90 carte standard.';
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
