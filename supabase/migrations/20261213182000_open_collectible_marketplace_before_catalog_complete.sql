-- Open the existing collectible marketplace for everyone before the full catalog is complete.
-- The server still enforces ownership, free-copy reservations, same-rarity trades,
-- bid escrow/refunds, and authenticated ownership checks.
do $migration$
declare
  v_name text;
  v_oid regprocedure;
  v_definition text;
  v_updated text;
begin
  foreach v_name in array array[
    'create_collectible_auction',
    'create_collectible_trade_listing',
    'propose_collectible_trade'
  ]
  loop
    select p.oid::regprocedure into v_oid
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=v_name limit 1;
    if v_oid is null then raise exception 'Marketplace function % was not found',v_name; end if;
    select pg_get_functiondef(v_oid::oid) into v_definition;
    v_updated := regexp_replace(v_definition,
      'if not public[.]collectible_catalog_is_complete[(][)] then[[:space:]]+raise exception [^;]+;[[:space:]]+end if;',
      '', 'gi');
    if v_updated=v_definition then raise exception 'Catalog-completion gate not found in %',v_name; end if;
    execute v_updated;
  end loop;

  select p.oid::regprocedure into v_oid
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname='get_collectible_marketplace' limit 1;
  if v_oid is null then raise exception 'Marketplace board function was not found'; end if;
  select pg_get_functiondef(v_oid::oid) into v_definition;
  v_updated := replace(v_definition,
    'v_unlocked := public.collectible_catalog_is_complete();',
    'v_unlocked := true;');
  if v_updated=v_definition then raise exception 'Marketplace inventory unlock gate not found'; end if;
  execute v_updated;
end;
$migration$;
