-- Nightly maintenance follows the Europe/Rome clock, including daylight-saving changes.
-- The gate is evaluated on every server access check; no browser or UTC scheduler is required.

alter table private.site_access_control
  add column if not exists nightly_maintenance_enabled boolean not null default true;

create or replace function private.site_is_in_maintenance(
  p_at timestamptz default pg_catalog.statement_timestamp()
)
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select coalesce(
    (
      select
        (
          coalesce(control.maintenance_enabled, false)
          and (
            control.maintenance_ends_at is null
            or control.maintenance_ends_at > coalesce(p_at, pg_catalog.statement_timestamp())
          )
        )
        or (
          coalesce(control.nightly_maintenance_enabled, true)
          and (coalesce(p_at, pg_catalog.statement_timestamp()) at time zone 'Europe/Rome')::time >= time '01:00'
          and (coalesce(p_at, pg_catalog.statement_timestamp()) at time zone 'Europe/Rome')::time < time '08:00'
        )
      from private.site_access_control as control
      where control.id is true
    ),
    false
  );
$function$;

revoke all on function private.site_is_in_maintenance(timestamptz) from public, anon, authenticated;

create or replace function private.nostratopus_access_allowed()
returns boolean
language sql
stable
security definer
set search_path to ''
as $function$
  select
    not private.site_is_in_maintenance(pg_catalog.statement_timestamp())
    or (
      auth.uid() is not null
      and exists (
        select 1
        from private.site_access_control as control
        where control.id is true
          and auth.uid() = control.bypass_user_id
      )
    );
$function$;

create or replace function private.sync_collectible_auction_timers()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_maintenance_enabled boolean := false;
  v_maintenance_ends_at timestamptz;
  v_nightly_maintenance_enabled boolean := true;
  v_maintenance boolean := false;
  v_resume_at timestamptz;
  v_affected integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(913202612, 1);

  select
    coalesce(control.maintenance_enabled, false),
    control.maintenance_ends_at,
    coalesce(control.nightly_maintenance_enabled, true)
  into
    v_maintenance_enabled,
    v_maintenance_ends_at,
    v_nightly_maintenance_enabled
  from private.site_access_control control
  where control.id is true;

  v_maintenance := private.site_is_in_maintenance(v_now);

  -- When a timed manual maintenance window ends, retain its original resume
  -- timestamp. The automatic nightly window instead resumes at the live time.
  v_resume_at := case
    when v_maintenance_enabled
      and v_maintenance_ends_at is not null
      and v_maintenance_ends_at <= v_now
      and not (
        v_nightly_maintenance_enabled
        and (v_now at time zone 'Europe/Rome')::time >= time '01:00'
        and (v_now at time zone 'Europe/Rome')::time < time '08:00'
      )
    then v_maintenance_ends_at
    else v_now
  end;

  if v_maintenance then
    update public.collectible_auctions
    set maintenance_paused_remaining_seconds =
          greatest(0, pg_catalog.ceil(extract(epoch from (ends_at - v_now))))::bigint,
        maintenance_paused_at = v_now
    where status = 'active'
      and maintenance_paused_remaining_seconds is null;
  else
    update public.collectible_auctions
    set ends_at = v_resume_at + pg_catalog.make_interval(
          secs => maintenance_paused_remaining_seconds::double precision
        ),
        maintenance_paused_remaining_seconds = null,
        maintenance_paused_at = null
    where status = 'active'
      and maintenance_paused_remaining_seconds is not null;
  end if;

  get diagnostics v_affected = row_count;
  return v_affected;
end;
$function$;

create or replace function public.settle_expired_collectible_auctions()
returns integer
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_auction public.collectible_auctions%rowtype;
  v_seller_quantity integer;
  v_settled integer := 0;
begin
  perform private.sync_collectible_auction_timers();

  if private.site_is_in_maintenance(pg_catalog.statement_timestamp()) then
    return 0;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(913202612, 1);

  for v_auction in
    select a.*
    from public.collectible_auctions a
    where a.status = 'active'
      and a.maintenance_paused_remaining_seconds is null
      and a.ends_at <= pg_catalog.now()
    order by a.ends_at, a.created_at
    for update skip locked
  loop
    if v_auction.current_bidder_id is null then
      update public.collectible_auctions
      set status = 'expired', settled_at = pg_catalog.now()
      where id = v_auction.id;
    else
      select u.quantity
        into v_seller_quantity
      from public.user_collectible_cards u
      where u.user_id = v_auction.seller_id
        and u.card_id = v_auction.card_id
      for update;

      if v_seller_quantity is null or v_seller_quantity <= 1 then
        update public.bet_wallets
        set balance = balance + v_auction.current_bid, updated_at = pg_catalog.now()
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
        set status = 'cancelled', settled_at = pg_catalog.now()
        where id = v_auction.id;
      else
        update public.user_collectible_cards
        set quantity = quantity - 1, last_obtained_at = pg_catalog.now()
        where user_id = v_auction.seller_id and card_id = v_auction.card_id;

        insert into public.user_collectible_cards(
          user_id, card_id, quantity, first_obtained_at, last_obtained_at
        )
        values (
          v_auction.current_bidder_id, v_auction.card_id, 1,
          pg_catalog.now(), pg_catalog.now()
        )
        on conflict (user_id, card_id)
        do update set
          quantity = public.user_collectible_cards.quantity + 1,
          last_obtained_at = pg_catalog.now();

        update public.bet_wallets
        set balance = balance + v_auction.current_bid, updated_at = pg_catalog.now()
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
            settled_at = pg_catalog.now()
        where id = v_auction.id;
      end if;
    end if;

    v_settled := v_settled + 1;
  end loop;

  return v_settled;
end;
$function$;

-- Reconcile auction timers immediately after enabling the new schedule.
select private.sync_collectible_auction_timers();
