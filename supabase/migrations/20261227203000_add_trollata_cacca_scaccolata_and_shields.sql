BEGIN;

INSERT INTO public.ability_catalog(code,name,description,price,sort_order)
VALUES
  ('trollata','Trollata','Scegli un altro Topolone. Per le successive 24 ore, ogni 3 Aura che spende o perde dal portafoglio, tu ne ricevi 1. Le frazioni si accumulano. Chi subisce Trollata ottiene uno scudo automatico di 72 ore contro una nuova Trollata.',200,14),
  ('cacca_ad_orologia','Cacca ad orologeria','Scegli un altro Topolone. Per la prima bustina che apre entro un’ora, ogni carta ha il 70% di probabilità di essere Indegna: non si applica il limite di una sola Indegna per bustina. Chi subisce l’effetto ottiene uno scudo automatico di 72 ore contro una nuova Cacca ad orologeria.',300,15),
  ('scaccolata','Scaccolata','Scegli un altro Topolone. Per 24 ore potrà bruciare soltanto carte Dignitose e Non Dignitose. Chi subisce Scaccolata ottiene uno scudo automatico di 72 ore contro una nuova Scaccolata.',300,16)
ON CONFLICT(code) DO UPDATE SET
  name=EXCLUDED.name,description=EXCLUDED.description,price=EXCLUDED.price,sort_order=EXCLUDED.sort_order;

CREATE TABLE IF NOT EXISTS private.strumentopoli_target_effects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  ability_instance_id uuid REFERENCES public.user_abilities(id) ON DELETE SET NULL,
  ability_code text NOT NULL REFERENCES public.ability_catalog(code),
  started_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  effect_expires_at timestamptz NOT NULL,
  shield_expires_at timestamptz NOT NULL,
  effect_consumed_at timestamptz,
  aura_loss_total bigint NOT NULL DEFAULT 0 CHECK (aura_loss_total >= 0),
  aura_rewarded_total bigint NOT NULL DEFAULT 0 CHECK (aura_rewarded_total >= 0)
);

ALTER TABLE private.strumentopoli_target_effects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.strumentopoli_target_effects FROM PUBLIC, anon, authenticated;
CREATE INDEX IF NOT EXISTS strumentopoli_effects_target_code_shield_idx
  ON private.strumentopoli_target_effects(target_user_id,ability_code,shield_expires_at DESC);
CREATE INDEX IF NOT EXISTS strumentopoli_effects_target_active_idx
  ON private.strumentopoli_target_effects(target_user_id,effect_expires_at)
  WHERE effect_consumed_at IS NULL;

ALTER TABLE public.bet_transactions DROP CONSTRAINT IF EXISTS bet_transactions_transaction_type_check;
ALTER TABLE public.bet_transactions ADD CONSTRAINT bet_transactions_transaction_type_check
CHECK (transaction_type = ANY (ARRAY[
  'welcome'::text,'wager'::text,'payout'::text,'refund'::text,'ability_purchase'::text,
  'dignita_refund'::text,'wheel_reward'::text,'wheel_gift'::text,'challenge_game'::text,
  'challenge_reward'::text,'card_burn'::text,'market_bid'::text,'market_bid_refund'::text,
  'market_sale'::text,'bingo_entry'::text,'bingo_prize'::text,'bingo_refund'::text,
  'collectible_pack_purchase'::text,'admin_adjustment'::text,
  'community_recommendation_reward'::text,'jumanji_reward'::text,'jumanji_penalty'::text,
  'macumba_reward'::text,'ability_recovery'::text,'aura_reconciliation'::text,
  'crossword_entry'::text,'crossword_reward'::text,'trollata_reward'::text
]));

CREATE OR REPLACE FUNCTION private.track_trollata_wallet_debit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  v_effect record;
  v_loss bigint;
  v_new_total bigint;
  v_reward_due bigint;
  v_reward integer;
  v_source_balance integer;
BEGIN
  IF NEW.balance >= OLD.balance THEN RETURN NEW; END IF;
  v_loss := OLD.balance::bigint - NEW.balance::bigint;

  FOR v_effect IN
    SELECT e.id,e.source_user_id,e.aura_loss_total,e.aura_rewarded_total
    FROM private.strumentopoli_target_effects e
    WHERE e.target_user_id=NEW.user_id
      AND e.ability_code='trollata'
      AND e.effect_expires_at>pg_catalog.now()
      AND e.effect_consumed_at IS NULL
    ORDER BY e.started_at,e.id
    FOR UPDATE
  LOOP
    v_new_total := v_effect.aura_loss_total+v_loss;
    v_reward_due := pg_catalog.floor(v_new_total::numeric/3)::bigint;
    SELECT w.balance INTO v_source_balance
    FROM public.bet_wallets w
    WHERE w.user_id=v_effect.source_user_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Portafoglio del proprietario di Trollata non trovato.'; END IF;

    v_reward := LEAST(
      GREATEST(v_reward_due-v_effect.aura_rewarded_total,0),
      GREATEST(2147483647::bigint-v_source_balance::bigint,0)
    )::integer;

    UPDATE private.strumentopoli_target_effects
    SET aura_loss_total=v_new_total,aura_rewarded_total=aura_rewarded_total+v_reward
    WHERE id=v_effect.id;

    IF v_reward>0 THEN
      UPDATE public.bet_wallets
      SET balance=balance+v_reward,updated_at=pg_catalog.now()
      WHERE user_id=v_effect.source_user_id;
      INSERT INTO public.bet_transactions(user_id,bet_id,amount,transaction_type,note)
      VALUES(v_effect.source_user_id,NULL,v_reward,'trollata_reward',
        'Trollata: quota Aura maturata dalle spese/perdite del Topolone bersagliato (+'
        || v_reward::text || ' Aura).');
    END IF;
  END LOOP;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.track_trollata_wallet_debit() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS track_trollata_wallet_debit ON public.bet_wallets;
CREATE TRIGGER track_trollata_wallet_debit
AFTER UPDATE OF balance ON public.bet_wallets
FOR EACH ROW WHEN (NEW.balance<OLD.balance)
EXECUTE FUNCTION private.track_trollata_wallet_debit();

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_branch text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef('private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'elsif v_item.ability_code in (''trollata'',''cacca_ad_orologia'',''scaccolata'') then')=0 THEN
  v_anchor:='  elsif v_item.ability_code = ''massimo_boldi'' then';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo il punto di inserimento di activate_ability.';
  END IF;

  v_branch := $branch$
  elsif v_item.ability_code in ('trollata','cacca_ad_orologia','scaccolata') then
    if p_target_user_id is null or p_target_user_id=v_user_id then
      raise exception 'Scegli un altro Topolone da colpire.';
    end if;
    select username into v_target_name from public.profiles
    where id=p_target_user_id for update;
    if not found then raise exception 'Topolone non trovato.'; end if;

    if exists (
      select 1 from private.strumentopoli_target_effects shield
      where shield.target_user_id=p_target_user_id
        and shield.ability_code=v_item.ability_code
        and shield.shield_expires_at>pg_catalog.now()
    ) then
      update public.user_abilities
      set status='used',activated_at=pg_catalog.now(),used_at=pg_catalog.now(),
          target_user_id=p_target_user_id,remaining_uses=0,expires_at=null
      where id=p_inventory_id and user_id=v_user_id;
      perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);
      return jsonb_build_object(
        'blocked',true,'ability',v_item.ability_code,'target_username',v_target_name,
        'message',v_item.ability_code || ' respinta: lo scudo automatico di 72 ore di '
          || v_target_name || ' è ancora attivo.'
      );
    end if;

    if private.consume_non_e_dignitoso(p_target_user_id) then
      update public.user_abilities
      set status='used',activated_at=pg_catalog.now(),used_at=pg_catalog.now(),
          target_user_id=p_target_user_id,remaining_uses=0,expires_at=null
      where id=p_inventory_id and user_id=v_user_id;
      perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);
      return jsonb_build_object(
        'blocked',true,'ability',v_item.ability_code,'target_username',v_target_name,
        'message',v_item.ability_code || ' è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;

    insert into private.strumentopoli_target_effects(
      source_user_id,target_user_id,ability_instance_id,ability_code,
      started_at,effect_expires_at,shield_expires_at
    )
    values (
      v_user_id,p_target_user_id,p_inventory_id,v_item.ability_code,pg_catalog.now(),
      case when v_item.ability_code='cacca_ad_orologia'
        then pg_catalog.now()+interval '1 hour'
        else pg_catalog.now()+interval '24 hours' end,
      pg_catalog.now()+interval '3 days'
    );

    update public.user_abilities
    set status='used',activated_at=pg_catalog.now(),used_at=pg_catalog.now(),
        target_user_id=p_target_user_id,remaining_uses=0,expires_at=null
    where id=p_inventory_id and user_id=v_user_id;

    perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,false);
    return jsonb_build_object(
      'ability',v_item.ability_code,
      'target_username',v_target_name,
      'effect_expires_at',case when v_item.ability_code='cacca_ad_orologia'
        then pg_catalog.now()+interval '1 hour'
        else pg_catalog.now()+interval '24 hours' end,
      'shield_expires_at',pg_catalog.now()+interval '3 days',
      'message',case v_item.ability_code
        when 'trollata' then 'Trollata attivata su '||v_target_name||
          ': per 24 ore riceverai 1 Aura ogni 3 Aura che perde o spende.'
        when 'cacca_ad_orologia' then 'Cacca ad orologeria attivata su '||v_target_name||
          ': la prima bustina aperta entro un’ora avrà il 70% di probabilità di Indegna per ogni carta, senza limite per bustina.'
        else 'Scaccolata attivata su '||v_target_name||
          ': per 24 ore potrà bruciare soltanto carte Dignitose e Non Dignitose.'
      end
    );
  $branch$;

  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_branch||E'\n'||v_anchor);
  EXECUTE v_definition;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_branch text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef('private.nt_api_secdef_impl_19035(uuid,integer)'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'Scaccolata è attiva')=0 THEN
  v_anchor:='  v_reward := case v_rarity';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo il punto di controllo della rarità in burn_collectible_duplicates.';
  END IF;
  v_branch := $branch$
  if v_rarity not in ('dignitosa','non-dignitosa')
     and exists (
       select 1 from private.strumentopoli_target_effects effect
       where effect.target_user_id=v_user_id
         and effect.ability_code='scaccolata'
         and effect.effect_expires_at>pg_catalog.now()
         and effect.effect_consumed_at is null
     ) then
    raise exception 'Scaccolata è attiva: per 24 ore puoi bruciare soltanto carte Dignitose e Non Dignitose.';
  end if;
  $branch$;
  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_branch||v_anchor);
  EXECUTE v_definition;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  v_definition text;
  v_old_signature text;
  v_new_signature text;
  v_old_random text;
  v_new_random text;
  v_old_indegna text;
  v_new_indegna text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef(
    'public.draw_collectible_card_by_pull_rate(boolean,boolean,boolean)'::pg_catalog.regprocedure
  );
  v_old_signature:='CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean, p_allow_indegna boolean, p_force_special boolean)';
  v_new_signature:='CREATE OR REPLACE FUNCTION private.draw_collectible_card_with_cacca(p_allow_forbidden boolean, p_allow_indegna boolean, p_force_special boolean, p_force_indegna_70 boolean)';
  IF pg_catalog.strpos(v_definition,v_old_signature)=0 THEN
    RAISE EXCEPTION 'Firma inattesa di draw_collectible_card_by_pull_rate(boolean,boolean,boolean).';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_old_signature,v_new_signature);

  v_old_random:=E'  IF p_force_special THEN\n    v_selected_rarity := ''special'';\n  ELSE\n    IF v_roll < 0.00000016061299426902318 THEN';
  v_new_random:=E'  IF p_force_special THEN\n    v_selected_rarity := ''special'';\n  ELSIF p_force_indegna_70 AND pg_catalog.random() < 0.70 THEN\n    v_selected_rarity := ''indegna'';\n  ELSE\n    IF v_roll < 0.00000016061299426902318 THEN';
  IF pg_catalog.strpos(v_definition,v_old_random)=0 THEN
    RAISE EXCEPTION 'Non trovo la sezione di estrazione rarità per Cacca ad orologeria.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_old_random,v_new_random);

  v_old_indegna:=E'    ELSIF p_allow_indegna THEN\n      v_selected_rarity := ''indegna'';';
  v_new_indegna:=E'    ELSIF p_force_indegna_70 THEN\n      v_selected_rarity := ''non-dignitosa'';\n    ELSIF p_allow_indegna THEN\n      v_selected_rarity := ''indegna'';';
  IF pg_catalog.strpos(v_definition,v_old_indegna)=0 THEN
    RAISE EXCEPTION 'Non trovo il ramo Indegna per la probabilità controllata.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_old_indegna,v_new_indegna);
  EXECUTE v_definition;
END;
$migration$;

REVOKE ALL ON FUNCTION private.draw_collectible_card_with_cacca(boolean,boolean,boolean,boolean)
FROM PUBLIC,anon,authenticated;

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition:=pg_catalog.pg_get_functiondef('private.nt_api_secdef_impl_18532()'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'v_cacca_effect_id')=0 THEN

  v_anchor:='  v_indegna_drawn boolean := false;';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo la dichiarazione delle carte Indegna nel motore delle bustine.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_anchor||E'\n  v_cacca_effect_id uuid;');

  v_anchor:=E'  -- The five-card draw is part of the same transaction. If a draw fails,\n  -- the free counter, Aura debit, sales counter and Bingo credit all roll back.\n  for v_iteration in 1..5 loop';
  v_replacement:=E'  -- One Cacca effect applies to exactly the next pack opened during its one-hour window.\n  perform pg_catalog.pg_advisory_xact_lock(\n    pg_catalog.hashtextextended(''nostratopus:cacca-pack:''||v_user_id::text,0)\n  );\n  select effect.id into v_cacca_effect_id\n  from private.strumentopoli_target_effects effect\n  where effect.target_user_id=v_user_id\n    and effect.ability_code=''cacca_ad_orologia''\n    and effect.effect_expires_at>pg_catalog.now()\n    and effect.effect_consumed_at is null\n  order by effect.started_at desc,effect.id desc\n  limit 1 for update;\n\n'||v_anchor;
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo il ciclo di estrazione delle cinque carte.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

  v_anchor:=E'      v_card_id := public.draw_collectible_card_by_pull_rate(\n        true, not v_indegna_drawn, COALESCE(v_iteration = v_special_slot, false)\n      );';
  v_replacement:=E'      v_card_id := private.draw_collectible_card_with_cacca(\n        true,\n        (v_cacca_effect_id IS NOT NULL) OR NOT v_indegna_drawn,\n        COALESCE(v_iteration = v_special_slot, false),\n        v_cacca_effect_id IS NOT NULL\n      );';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo la chiamata al motore di estrazione delle carte.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

  v_anchor:=E'  end loop;\n\n  IF v_gift_guaranteed_rarity = ''omega'' THEN';
  v_replacement:=E'  end loop;\n\n  IF v_cacca_effect_id IS NOT NULL THEN\n    UPDATE private.strumentopoli_target_effects\n    SET effect_consumed_at=pg_catalog.now()\n    WHERE id=v_cacca_effect_id AND effect_consumed_at IS NULL;\n    IF NOT FOUND THEN\n      RAISE EXCEPTION ''La bustina non ha potuto consumare Cacca ad orologeria. Nessuna bustina è stata registrata.''\n        USING errcode=''P0001'';\n    END IF;\n  END IF;\n\n  IF v_gift_guaranteed_rarity = ''omega'' THEN';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo il punto di chiusura del ciclo della bustina.';
  END IF;
  v_definition:=pg_catalog.replace(v_definition,v_anchor,v_replacement);

  EXECUTE v_definition;
  END IF;
END;
$migration$;

COMMIT;