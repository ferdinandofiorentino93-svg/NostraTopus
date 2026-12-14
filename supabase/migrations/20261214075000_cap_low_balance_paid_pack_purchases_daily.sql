-- Limit discounted low-balance collectible pack purchases to five per Rome-local day.
-- The 10 free packs below 60 Aura remain unchanged. After those, players below
-- 60 Aura may buy at most five additional packs for 1 Aura each per day.

alter table private.collectible_pack_daily_usage
  add column if not exists low_balance_paid_packs_used smallint not null default 0;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'private.collectible_pack_daily_usage'::regclass
      and conname = 'collectible_pack_daily_usage_low_balance_paid_limit_check'
  ) then
    alter table private.collectible_pack_daily_usage
      add constraint collectible_pack_daily_usage_low_balance_paid_limit_check
      check (low_balance_paid_packs_used between 0 and 5);
  end if;
end;
$migration$;

-- Extend the status RPC so the UI can show the remaining discounted purchases.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.get_collectible_pack_status()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_low_balance_paid_used') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_free_used integer := 0;',
      '  v_free_used integer := 0;
  v_low_balance_paid_used integer := 0;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  v_free_used := coalesce(v_free_used, 0);',
      '  v_free_used := coalesce(v_free_used, 0);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = (pg_catalog.now() at time zone ''Europe/Rome'')::date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '    ''free_packs_remaining'', greatest(0, v_free_limit - v_free_used),',
      '    ''free_packs_remaining'', greatest(0, v_free_limit - v_free_used),
    ''low_balance_paid_pack_limit'', 5,
    ''low_balance_paid_packs_used'', v_low_balance_paid_used,
    ''low_balance_paid_packs_remaining'', greatest(0, 5 - v_low_balance_paid_used),
    ''low_balance_paid_pack_limit_active'', v_low_balance_bonus,'
    );

    if pg_catalog.strpos(v_definition, 'low_balance_paid_packs_remaining') = 0 then
      raise exception 'Impossibile aggiornare il riepilogo bustine: struttura RPC inattesa.';
    end if;
    execute v_definition;
  end if;
end;
$migration$;

-- Enforce the limit in the official opening RPC. The counter update is atomic:
-- simultaneous requests cannot exceed the five discounted purchases.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_low_balance_paid_used') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_low_balance_bonus boolean := false;',
      '  v_low_balance_bonus boolean := false;
  v_low_balance_paid_used integer := 0;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '    v_low_balance_bonus := v_wallet_balance < 60;
    v_free_limit := case when v_low_balance_bonus then 10 else 5 end;
    if v_low_balance_bonus then v_pack_price := 1; end if;',
      '    v_low_balance_bonus := v_wallet_balance < 60;
    v_free_limit := case when v_low_balance_bonus then 10 else 5 end;
    if v_low_balance_bonus then
      update private.collectible_pack_daily_usage
      set low_balance_paid_packs_used = low_balance_paid_packs_used + 1,
          updated_at = pg_catalog.now()
      where user_id = v_user_id
        and usage_date = v_usage_date
        and low_balance_paid_packs_used < 5
      returning low_balance_paid_packs_used into v_low_balance_paid_used;

      if not found then
        raise exception ''Hai raggiunto il limite di 5 bustine aggiuntive da 1 Aura per oggi. Il limite si azzera a mezzanotte (ora italiana).''
          using errcode = ''P0001'';
      end if;

      v_pack_price := 1;
    end if;'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '  v_free_remaining := greatest(0, v_free_limit - v_free_used);',
      '  v_free_remaining := greatest(0, v_free_limit - v_free_used);

  select coalesce(u.low_balance_paid_packs_used, 0)
    into v_low_balance_paid_used
  from private.collectible_pack_daily_usage u
  where u.user_id = v_user_id
    and u.usage_date = v_usage_date;
  v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);'
    );

    v_definition := pg_catalog.replace(
      v_definition,
      '    ''free_packs_remaining'', v_free_remaining,',
      '    ''free_packs_remaining'', v_free_remaining,
    ''low_balance_paid_pack_limit'', 5,
    ''low_balance_paid_packs_used'', v_low_balance_paid_used,
    ''low_balance_paid_packs_remaining'', greatest(0, 5 - v_low_balance_paid_used),
    ''low_balance_paid_pack_limit_active'', v_low_balance_bonus,'
    );

    if pg_catalog.strpos(v_definition, 'Hai raggiunto il limite di 5 bustine aggiuntive') = 0
       or pg_catalog.strpos(v_definition, 'low_balance_paid_packs_remaining') = 0 then
      raise exception 'Impossibile aggiornare il limite acquisti: struttura RPC inattesa.';
    end if;

    execute v_definition;
  end if;
end;
$migration$;

comment on column private.collectible_pack_daily_usage.low_balance_paid_packs_used is
  'Numero di bustine acquistate a 1 Aura mentre il saldo era sotto 60, nel giorno locale Europe/Rome; massimo cinque al giorno.';
