-- Fix the actual paid-purchase branch in open_collectible_pack():
-- after preserving the <60 Aura price/cap, use base price for balances 60..90.

do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'if not v_low_balance_bonus and v_wallet_balance <= 90') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '      v_pack_price := 1;
    end if;

    if v_wallet_balance < v_pack_price then',
      '      v_pack_price := 1;
    end if;

    if not v_low_balance_bonus and v_wallet_balance <= 90 then
      v_pack_price := v_base_price;
    end if;

    if v_wallet_balance < v_pack_price then'
    );

    if pg_catalog.strpos(v_definition, 'if not v_low_balance_bonus and v_wallet_balance <= 90') = 0 then
      raise exception 'Impossibile correggere il prezzo pagato delle bustine: struttura RPC inattesa.';
    end if;

    execute v_definition;
  end if;
end;
$migration$;
