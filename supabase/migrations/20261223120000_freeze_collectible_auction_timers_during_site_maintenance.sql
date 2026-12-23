-- Freeze collectible auction countdowns whenever NostraTopus maintenance is active.
-- Preserve the exact remaining time and restore it automatically on reopening.

alter table public.collectible_auctions
  add column if not exists maintenance_paused_remaining_seconds bigint,
  add column if not exists maintenance_paused_at timestamptz;

do $constraint$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint
    where conrelid = 'public.collectible_auctions'::regclass
      and conname = 'collectible_auctions_paused_remaining_nonnegative'
  ) then
    alter table public.collectible_auctions
      add constraint collectible_auctions_paused_remaining_nonnegative
      check (
        maintenance_paused_remaining_seconds is null
        or maintenance_paused_remaining_seconds >= 0
      );
  end if;
end;
$constraint$;

create or replace function private.sync_collectible_auction_timers()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_maintenance boolean := false;
  v_affected integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(913202612, 1);

  select coalesce(
    control.maintenance_enabled
      and (
        control.maintenance_ends_at is null
        or control.maintenance_ends_at > v_now
      ),
    false
  )
  into v_maintenance
  from private.site_access_control control
  where control.id is true;

  if v_maintenance then
    update public.collectible_auctions
    set maintenance_paused_remaining_seconds =
          greatest(0, pg_catalog.ceil(extract(epoch from (ends_at - v_now))))::bigint,
        maintenance_paused_at = v_now
    where status = 'active'
      and maintenance_paused_remaining_seconds is null;
  else
    update public.collectible_auctions
    set ends_at = v_now + pg_catalog.make_interval(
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

create or replace function private.sync_collectible_auction_timers_after_access_change()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform private.sync_collectible_auction_timers();
  return new;
end;
$function$;

drop trigger if exists site_access_control_sync_auction_timers
  on private.site_access_control;

create trigger site_access_control_sync_auction_timers
after update of maintenance_enabled, maintenance_ends_at
on private.site_access_control
for each row
when (
  old.maintenance_enabled is distinct from new.maintenance_enabled
  or old.maintenance_ends_at is distinct from new.maintenance_ends_at
)
execute function private.sync_collectible_auction_timers_after_access_change();

create or replace function private.sync_collectible_auction_timers_after_insert()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  perform private.sync_collectible_auction_timers();
  return new;
end;
$function$;

drop trigger if exists collectible_auctions_pause_during_maintenance
  on public.collectible_auctions;

create trigger collectible_auctions_pause_during_maintenance
after insert on public.collectible_auctions
for each row
when (new.status = 'active')
execute function private.sync_collectible_auction_timers_after_insert();

revoke all on function private.sync_collectible_auction_timers() from public, anon, authenticated;
revoke all on function private.sync_collectible_auction_timers_after_access_change() from public, anon, authenticated;
revoke all on function private.sync_collectible_auction_timers_after_insert() from public, anon, authenticated;

-- Freeze all active auctions immediately if maintenance is already enabled.
select private.sync_collectible_auction_timers();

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

  if exists (
    select 1
    from private.site_access_control control
    where control.id is true
      and control.maintenance_enabled
      and (
        control.maintenance_ends_at is null
        or control.maintenance_ends_at > pg_catalog.statement_timestamp()
      )
  ) then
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

do $patch_marketplace$
declare
  v_definition text;
  v_old text := $old$
        'ends_at', a.ends_at,
        'created_at', a.created_at,
$old$;
  v_new text := $new$
        'ends_at', a.ends_at,
        'paused_remaining_seconds', a.maintenance_paused_remaining_seconds,
        'created_at', a.created_at,
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_19177()'::pg_catalog.regprocedure
  ) into v_definition;

  if v_definition is null or pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not locate marketplace auction JSON block; migration aborted.';
  end if;

  execute pg_catalog.replace(v_definition, v_old, v_new);
end;
$patch_marketplace$;

do $patch_bid$
declare
  v_definition text;
  v_old text := $old$
  if v_auction.status <> 'active' or v_auction.ends_at <= now() then
$old$;
  v_new text := $new$
  if v_auction.status <> 'active'
     or (
       v_auction.maintenance_paused_remaining_seconds is not null
       and v_auction.maintenance_paused_remaining_seconds <= 0
     )
     or (
       v_auction.maintenance_paused_remaining_seconds is null
       and v_auction.ends_at <= now()
     ) then
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_19170(uuid,integer)'::pg_catalog.regprocedure
  ) into v_definition;

  if v_definition is null or pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not locate auction bid expiration check; migration aborted.';
  end if;

  execute pg_catalog.replace(v_definition, v_old, v_new);
end;
$patch_bid$;

do $patch_cancel$
declare
  v_definition text;
  v_old text := $old$
  if v_auction.ends_at <= now() then
$old$;
  v_new text := $new$
  if (
       v_auction.maintenance_paused_remaining_seconds is not null
       and v_auction.maintenance_paused_remaining_seconds <= 0
     )
     or (
       v_auction.maintenance_paused_remaining_seconds is null
       and v_auction.ends_at <= now()
     ) then
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_19171(uuid)'::pg_catalog.regprocedure
  ) into v_definition;

  if v_definition is null or pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'Could not locate auction cancellation expiration check; migration aborted.';
  end if;

  execute pg_catalog.replace(v_definition, v_old, v_new);
end;
$patch_cancel$;
