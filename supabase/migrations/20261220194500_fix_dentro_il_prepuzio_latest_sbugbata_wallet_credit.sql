-- Dentro il prepuzio recovers only the most recent Sbugbata finale
-- and credits the recovered amount both to Aura ranking and the betting wallet.

ALTER TABLE public.bet_transactions
  DROP CONSTRAINT IF EXISTS bet_transactions_transaction_type_check;

ALTER TABLE public.bet_transactions
  ADD CONSTRAINT bet_transactions_transaction_type_check
  CHECK (transaction_type = ANY (ARRAY[
    'welcome'::text,
    'wager'::text,
    'payout'::text,
    'refund'::text,
    'ability_purchase'::text,
    'dignita_refund'::text,
    'wheel_reward'::text,
    'wheel_gift'::text,
    'challenge_game'::text,
    'challenge_reward'::text,
    'card_burn'::text,
    'market_bid'::text,
    'market_bid_refund'::text,
    'market_sale'::text,
    'bingo_entry'::text,
    'bingo_prize'::text,
    'bingo_refund'::text,
    'collectible_pack_purchase'::text,
    'admin_adjustment'::text,
    'community_recommendation_reward'::text,
    'jumanji_reward'::text,
    'jumanji_penalty'::text,
    'macumba_reward'::text,
    'ability_recovery'::text
  ]));

DO $migration$
DECLARE
  v_def text;
  v_old text := $old$
  elsif v_item.ability_code = 'dentro_il_prepuzio' then
    for v_effect in
      select id, points_removed
      from public.ability_effect_log
      where target_user_id = v_user_id
        and ability_code = 'sbugbata_finale'
        and recovered_at is null
      order by created_at, id
      for update
    loop
      v_recovered := v_recovered + v_effect.points_removed;
      update public.ability_effect_log
      set recovered_at = now(), recovered_by_ability_id = p_inventory_id
      where id = v_effect.id;
    end loop;

    if v_recovered = 0 then
      raise exception 'Non hai punti persi per Sbugbata finale da recuperare.';
    end if;

    insert into public.bonus_adjustments(user_id, points, note, created_by)
    values (
      v_user_id, v_recovered,
      'Dentro il prepuzio: recupero punti persi con Sbugbata finale',
      v_user_id
    );

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'dentro_il_prepuzio',
      'points_recovered', v_recovered,
      'message', 'Dentro il prepuzio attivato: recuperati ' || v_recovered || ' punti.'
    );
$old$;
  v_new text := $new$
  elsif v_item.ability_code = 'dentro_il_prepuzio' then
    -- Serialize concurrent activations so the same latest Sbugbata cannot
    -- be recovered twice by two different inventory copies.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':dentro-il-prepuzio', 0)
    );

    -- Pick exactly the latest Sbugbata event, even if it was already recovered.
    -- Never fall back to an older hit when the latest one is no longer eligible.
    select effect.id, effect.points_removed, effect.recovered_at
      into v_effect
    from public.ability_effect_log effect
    where effect.target_user_id = v_user_id
      and effect.ability_code = 'sbugbata_finale'
    order by effect.created_at desc, effect.id desc
    limit 1
    for update;

    if not found then
      raise exception 'Non hai mai subito una Sbugbata finale da recuperare.';
    end if;

    if v_effect.recovered_at is not null then
      raise exception 'L’ultima Sbugbata finale è già stata recuperata.';
    end if;

    v_recovered := greatest(coalesce(v_effect.points_removed, 0), 0);
    if v_recovered <= 0 then
      raise exception 'L’ultima Sbugbata finale non contiene punti recuperabili.';
    end if;

    update public.ability_effect_log
    set recovered_at = pg_catalog.now(),
        recovered_by_ability_id = p_inventory_id
    where id = v_effect.id
      and recovered_at is null;

    if not found then
      raise exception 'Questa Sbugbata finale è già stata recuperata.';
    end if;

    -- The bonus adjustment trigger credits the Aura leaderboard.
    insert into public.bonus_adjustments(user_id, points, note, created_by)
    values (
      v_user_id,
      v_recovered,
      'Dentro il prepuzio: recupero ultima Sbugbata finale',
      v_user_id
    );

    -- Also credit the separate betting wallet and record its ledger movement.
    update public.bet_wallets
    set balance = balance + v_recovered,
        updated_at = pg_catalog.now()
    where user_id = v_user_id;

    if not found then
      raise exception 'Portafoglio scommesse non trovato: recupero annullato.';
    end if;

    insert into public.bet_transactions(
      user_id, amount, transaction_type, note, ability_effect_id
    )
    values (
      v_user_id,
      v_recovered,
      'ability_recovery',
      'Dentro il prepuzio: recupero ultima Sbugbata finale (+'
        || v_recovered::text || ' Aura nel portafoglio scommesse)',
      v_effect.id
    );

    update public.user_abilities
    set status = 'used',
        activated_at = pg_catalog.now(),
        used_at = pg_catalog.now(),
        remaining_uses = 0
    where id = p_inventory_id
      and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'dentro_il_prepuzio',
      'points_recovered', v_recovered,
      'wallet_credit', v_recovered,
      'recovered_effect_id', v_effect.id,
      'message', 'Dentro il prepuzio attivato: recuperati '
        || v_recovered::text
        || ' punti. Accreditati sia alla classifica Aura sia al portafoglio scommesse.'
    );
$new$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  INTO v_def;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old)
  THEN
    RAISE EXCEPTION 'Could not uniquely locate the current Dentro il prepuzio branch.';
  END IF;

  v_def := pg_catalog.replace(v_def, v_old, v_new);
  EXECUTE v_def;
END;
$migration$;

UPDATE public.ability_catalog
SET description = 'Recupera soltanto i punti persi con l’ultima Sbugbata finale subita. I punti vengono accreditati sia alla classifica Aura sia al portafoglio scommesse. Un utilizzo.'
WHERE code = 'dentro_il_prepuzio';
