
-- Low-balance players keep 10 free packs, then get 12 daily packs at 1 Aura.
-- After those 12 discounted purchases, packs remain unlimited and cost at least
-- 5 Aura, with the existing rolling 7-day demand inflation (5% per 100 paid packs,
-- capped at 50 Aura).

alter table private.collectible_pack_daily_usage
  drop constraint if exists collectible_pack_daily_usage_low_balance_paid_limit_check;

alter table private.collectible_pack_daily_usage
  add constraint collectible_pack_daily_usage_low_balance_paid_limit_check
  check (low_balance_paid_packs_used between 0 and 12);

do $migration$
declare
  v_status_definition text;
  v_open_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.get_collectible_pack_status()'::pg_catalog.regprocedure
  ) into v_status_definition;

  v_status_definition := pg_catalog.replace(
    v_status_definition,
    $old$
  if v_low_balance_bonus then
    v_current_price := 1;
  elsif v_wallet_balance <= 90 then
$old$,
    $new$
  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_current_price := 1;
  elsif v_low_balance_bonus then
    v_current_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
$new$
  );

  v_status_definition := pg_catalog.replace(
    v_status_definition,
    $old$    'inflation_active', v_wallet_balance > 90,$old$,
    $new$    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),$new$
  );

  v_status_definition := pg_catalog.replace(
    v_status_definition,
    $old$    'low_balance_paid_pack_limit', 5,$old$,
    $new$    'low_balance_paid_pack_limit', 12,$new$
  );

  v_status_definition := pg_catalog.replace(
    v_status_definition,
    $old$    'low_balance_paid_packs_remaining', greatest(0, 5 - v_low_balance_paid_used),$old$,
    $new$    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),$new$
  );

  v_status_definition := pg_catalog.replace(
    v_status_definition,
    $old$    'min_price', case when v_low_balance_bonus then 1 else 10 end,$old$,
    $new$    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,$new$
  );

  if pg_catalog.strpos(v_status_definition, 'v_low_balance_paid_used < 12') = 0
     or pg_catalog.strpos(v_status_definition, 'greatest(0, 12 - v_low_balance_paid_used)') = 0
     or pg_catalog.strpos(v_status_definition, 'v_low_balance_paid_used >= 12') = 0 then
    raise exception 'Aggiornamento dello stato bustine non riuscito: struttura RPC inattesa.';
  end if;

  execute v_status_definition;

  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_open_definition;

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$
    if v_low_balance_bonus then
      update private.collectible_pack_daily_usage
      set low_balance_paid_packs_used = low_balance_paid_packs_used + 1,
          updated_at = pg_catalog.now()
      where user_id = v_user_id
        and usage_date = v_usage_date
        and low_balance_paid_packs_used < 5
      returning low_balance_paid_packs_used into v_low_balance_paid_used;

      if not found then
        raise exception 'Hai raggiunto il limite di 5 bustine aggiuntive da 1 Aura per oggi. Il limite si azzera a mezzanotte (ora italiana).'
          using errcode = 'P0001';
      end if;

      v_pack_price := 1;
    end if;
$old$,
    $new$
    if v_low_balance_bonus then
      select coalesce(u.low_balance_paid_packs_used, 0)
        into v_low_balance_paid_used
      from private.collectible_pack_daily_usage u
      where u.user_id = v_user_id
        and u.usage_date = v_usage_date;
      v_low_balance_paid_used := coalesce(v_low_balance_paid_used, 0);

      if v_low_balance_paid_used < 12 then
        update private.collectible_pack_daily_usage
        set low_balance_paid_packs_used = low_balance_paid_packs_used + 1,
            updated_at = pg_catalog.now()
        where user_id = v_user_id
          and usage_date = v_usage_date
          and low_balance_paid_packs_used < 12
        returning low_balance_paid_packs_used into v_low_balance_paid_used;

        if not found then
          raise exception 'Non è stato possibile aggiornare il contatore delle bustine scontate.'
            using errcode = 'P0001';
        end if;

        v_pack_price := 1;
      else
        v_pack_price := greatest(
          5,
          least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
        );
      end if;
    end if;
$new$
  );

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$
  if v_low_balance_bonus then
    v_next_pack_price := 1;
  elsif v_wallet_balance <= 90 then
$new$,
    $new$
  if v_low_balance_bonus and v_low_balance_paid_used < 12 then
    v_next_pack_price := 1;
  elsif v_low_balance_bonus then
    v_next_pack_price := greatest(
      5,
      least(50::numeric, pg_catalog.ceil(5::numeric * v_multiplier))::integer
    );
  elsif v_wallet_balance <= 90 then
$new$
  );

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$    'inflation_active', v_wallet_balance > 90,$old$,
    $new$    'inflation_active', v_wallet_balance > 90
      or (v_low_balance_bonus and v_low_balance_paid_used >= 12),$new$
  );

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$    'low_balance_paid_pack_limit', 5,$old$,
    $new$    'low_balance_paid_pack_limit', 12,$new$
  );

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$    'low_balance_paid_packs_remaining', greatest(0, 5 - v_low_balance_paid_used),$old$,
    $new$    'low_balance_paid_packs_remaining', greatest(0, 12 - v_low_balance_paid_used),$new$
  );

  v_open_definition := pg_catalog.replace(
    v_open_definition,
    $old$    'min_price', case when v_low_balance_bonus then 1 else 10 end,$old$,
    $new$    'min_price', case
      when v_low_balance_bonus and v_low_balance_paid_used < 12 then 1
      when v_low_balance_bonus then 5
      else 10
    end,$new$
  );

  if pg_catalog.strpos(v_open_definition, 'low_balance_paid_packs_used < 12') = 0
     or pg_catalog.strpos(v_open_definition, 'v_next_pack_price := greatest') = 0
     or pg_catalog.strpos(v_open_definition, 'greatest(0, 12 - v_low_balance_paid_used)') = 0
     or pg_catalog.strpos(v_open_definition, 'v_low_balance_paid_used >= 12') = 0
     or pg_catalog.strpos(v_open_definition, 'Hai raggiunto il limite di 5 bustine aggiuntive') > 0 then
    raise exception 'Aggiornamento apertura bustine non riuscito: struttura RPC inattesa.';
  end if;

  execute v_open_definition;
end;
$migration$;

comment on column private.collectible_pack_daily_usage.low_balance_paid_packs_used is
  'Numero di bustine acquistate a 1 Aura mentre il saldo era sotto 60, nel giorno locale Europe/Rome; massimo dodici al giorno. Dopo la dodicesima, gli acquisti restano illimitati al prezzo dinamico da almeno 5 Aura.';
