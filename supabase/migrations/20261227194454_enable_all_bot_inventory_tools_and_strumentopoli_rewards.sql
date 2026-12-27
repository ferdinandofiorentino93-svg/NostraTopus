BEGIN;

ALTER TABLE private.strumentopoli_target_effects
  ALTER COLUMN source_user_id DROP NOT NULL;
ALTER TABLE private.strumentopoli_target_effects
  ADD COLUMN IF NOT EXISTS source_bot_id uuid
  REFERENCES public.enemy_bot_profiles(id) ON DELETE CASCADE;
ALTER TABLE private.strumentopoli_target_effects
  DROP CONSTRAINT IF EXISTS strumentopoli_effect_source_owner_check;
ALTER TABLE private.strumentopoli_target_effects
  ADD CONSTRAINT strumentopoli_effect_source_owner_check
  CHECK (
    (source_user_id IS NOT NULL AND source_bot_id IS NULL)
    OR
    (source_user_id IS NULL AND source_bot_id IS NOT NULL)
  );

ALTER TABLE private.enemy_bot_point_ledger
  DROP CONSTRAINT IF EXISTS enemy_bot_point_ledger_event_type_check;
ALTER TABLE private.enemy_bot_point_ledger
  ADD CONSTRAINT enemy_bot_point_ledger_event_type_check
  CHECK (event_type = ANY (ARRAY[
    'challenge_win'::text,'challenge_loss'::text,'challenge_no_participation'::text,
    'sabotage_macumba'::text,'sabotage_sbugbata'::text,'sabotage_other'::text,
    'sabotage_recovery'::text,'sabotage_trollata_reward'::text,'sabotage_cacca_indegna'::text
  ]));

INSERT INTO private.enemy_bot_inventory(bot_id, ability_code, quantity, updated_at)
SELECT b.id, stock.ability_code, 1, pg_catalog.now()
FROM public.enemy_bot_profiles b
CROSS JOIN (VALUES
  ('trollata'::text),('cacca_ad_orologia'::text),('scaccolata'::text)
) AS stock(ability_code)
WHERE b.status = 'active'
ON CONFLICT (bot_id, ability_code) DO UPDATE
SET quantity = greatest(private.enemy_bot_inventory.quantity, 1),
    updated_at = pg_catalog.now();

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('private.refill_enemy_bot_inventory()'::pg_catalog.regprocedure);
  v_anchor := E'      (''sbugbata_tecnofolle''::text)\n  ) as stock(ability_code)';
  v_replacement := E'      (''sbugbata_tecnofolle''::text),\n      (''trollata''::text),\n      (''cacca_ad_orologia''::text),\n      (''scaccolata''::text)\n  ) as stock(ability_code)';
  IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Non trovo l’elenco strumenti nel rifornimento inventario dei bot.';
  END IF;
  EXECUTE pg_catalog.replace(v_definition, v_anchor, v_replacement);
END;
$migration$;

CREATE OR REPLACE FUNCTION private.notify_ability_attack(
  p_target_user_id uuid,
  p_ability_code text,
  p_blocked boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_ability_name text;
  v_title text;
  v_body text;
BEGIN
  IF p_target_user_id IS NULL THEN RETURN; END IF;
  v_ability_name := CASE p_ability_code
    WHEN 'macumba' THEN 'Macumba'
    WHEN 'stalking' THEN 'Stalking'
    WHEN 'smarmellata' THEN 'Smarmellata'
    WHEN 'sbugbata_finale' THEN 'Sbugbata finale'
    WHEN 'sbugbata_tecnofolle' THEN 'Sbugbata Tecnofolle'
    WHEN 'trollata' THEN 'Trollata'
    WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
    WHEN 'scaccolata' THEN 'Scaccolata'
    ELSE NULL
  END;
  IF v_ability_name IS NULL THEN RETURN; END IF;

  IF p_blocked THEN
    v_title := 'IL TUO SCUDO HA RESPINTO UN ATTACCO';
    v_body := 'Qualcuno ha tentato di usare ' || v_ability_name ||
      ' contro di te, ma la tua protezione Non è dignitoso ha respinto l’effetto. ' ||
      'Nessun effetto applicato. L’identità resta nell’ombra.';
  ELSE
    v_title := 'QUESTO STRUMENTOPOLO È STATO USATO CONTRO DI TE';
    v_body := CASE p_ability_code
      WHEN 'macumba' THEN
        'Strumento utilizzato: Macumba. Per un mese, nelle Sfide da 90 secondi perdi un punto per ogni risposta; a Tokyo inizi con una vita in meno, a UNO con una carta in più e a Risiko con un rinforzo in meno al primo turno. Ogni penalità trasferisce un punto classifica a chi ha lanciato Macumba. Non cercare il colpevole: l’identità resta nell’ombra.'
      WHEN 'stalking' THEN
        'Strumento utilizzato: Stalking. Qualcuno ha frugato tra le tue previsioni. L’identità resta nell’ombra.'
      WHEN 'smarmellata' THEN
        'Strumento utilizzato: Smarmellata. Una tua puntata è stata annullata e rimborsata; la scommessa resta aperta per gli altri. Chi ha mosso il colpo resta nell’ombra.'
      WHEN 'sbugbata_finale' THEN
        'Strumento utilizzato: Sbugbata finale. I tuoi punti totali sono stati dimezzati. Il mittente resta nell’ombra.'
      WHEN 'sbugbata_tecnofolle' THEN
        'Strumento utilizzato: Sbugbata Tecnofolle. La sua potenza equivale a tre Sbugbate Finali e può azzerare tutta l’Aura disponibile. Il mittente resta nell’ombra.'
      WHEN 'trollata' THEN
        'Strumento utilizzato: Trollata. Per 24 ore, ogni 3 Aura che perdi o spendi dal portafoglio fanno guadagnare 1 punto Aura a chi ti ha colpito. Le frazioni si accumulano. L’identità resta nell’ombra.'
      WHEN 'cacca_ad_orologia' THEN
        'Strumento utilizzato: Cacca ad orologeria. La prima bustina che apri entro un’ora ha il 70% di probabilità di contenere una carta Indegna per ciascuna carta estratta, senza limite di una Indegna per bustina. L’identità resta nell’ombra.'
      WHEN 'scaccolata' THEN
        'Strumento utilizzato: Scaccolata. Per 24 ore puoi bruciare soltanto carte Dignitose e Non Dignitose. L’identità resta nell’ombra.'
      ELSE
        'Strumento utilizzato: ' || v_ability_name || '. L’identità resta nell’ombra.'
    END;
  END IF;

  INSERT INTO public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id
  )
  VALUES (
    p_target_user_id, 'ability_attack', v_title, v_body,
    'ability_attack', pg_catalog.gen_random_uuid()
  );
END;
$function$;

CREATE OR REPLACE FUNCTION private.execute_enemy_bot_strumentopoli(
  p_bot_id uuid,p_target_user_id uuid,p_ability_code text,p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_shield_expires_at timestamptz;
  v_effect_expires_at timestamptz;
  v_event jsonb;
BEGIN
  IF p_ability_code IS NULL
     OR p_ability_code NOT IN ('trollata','cacca_ad_orologia','scaccolata')
     OR p_target_user_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL THEN
    RAISE EXCEPTION 'Parametri dello Strumentopoli bot non validi.';
  END IF;
  SELECT * INTO v_bot FROM public.enemy_bot_profiles WHERE id=p_bot_id FOR UPDATE;
  IF NOT FOUND OR v_bot.status <> 'active' THEN
    RETURN pg_catalog.jsonb_build_object('activated',false,'reason','bot_not_active');
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage',0)
  );
  SELECT p.username INTO v_target_name
  FROM public.profiles p WHERE p.id=p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Topolone bersaglio non trovato.'; END IF;
  IF NOT private.enemy_bot_sabotage_available(p_target_user_id) THEN
    RETURN pg_catalog.jsonb_build_object('activated',false,'reason','target_sabotage_cooldown');
  END IF;
  IF EXISTS (
    SELECT 1 FROM private.strumentopoli_target_effects shield
    WHERE shield.target_user_id=p_target_user_id
      AND shield.ability_code=p_ability_code
      AND shield.shield_expires_at>pg_catalog.now()
      AND shield.shield_invalidated_at IS NULL
  ) THEN
    INSERT INTO public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    ) VALUES (
      p_target_user_id,'ability_attack','SCUDO AUTOMATICO: ATTACCO RESPINTO',
      'Il tuo scudo automatico di 72 ore contro ' ||
        CASE p_ability_code
          WHEN 'trollata' THEN 'Trollata'
          WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
          ELSE 'Scaccolata'
        END || ' ha respinto un nuovo attacco. La protezione resta attiva.',
      'ability_attack',pg_catalog.gen_random_uuid()
    );
    RETURN pg_catalog.jsonb_build_object('activated',false,'blocked',true,'reason','same_ability_shield');
  END IF;
  IF private.consume_non_e_dignitoso(p_target_user_id) THEN
    PERFORM private.notify_ability_attack(p_target_user_id,p_ability_code,true);
    RETURN pg_catalog.jsonb_build_object('activated',false,'blocked',true,'reason','non_e_dignitoso');
  END IF;
  v_event := private.enemy_bot_record_sabotage_success(
    p_bot_id,p_target_user_id,p_ability_code,0,p_idempotency_key,NULL
  );
  IF COALESCE((v_event->>'success')::boolean,false) IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object(
      'activated',false,'reason',COALESCE(v_event->>'reason','sabotage_not_recorded')
    );
  END IF;
  v_effect_expires_at := CASE
    WHEN p_ability_code='cacca_ad_orologia' THEN pg_catalog.now()+interval '1 hour'
    ELSE pg_catalog.now()+interval '24 hours'
  END;
  v_shield_expires_at := pg_catalog.now()+interval '72 hours';
  INSERT INTO private.strumentopoli_target_effects(
    source_user_id,source_bot_id,target_user_id,ability_instance_id,
    ability_code,started_at,effect_expires_at,shield_expires_at
  ) VALUES (
    NULL,p_bot_id,p_target_user_id,NULL,p_ability_code,
    pg_catalog.now(),v_effect_expires_at,v_shield_expires_at
  );
  PERFORM private.notify_ability_attack(p_target_user_id,p_ability_code,false);
  RETURN pg_catalog.jsonb_build_object(
    'activated',true,'ability',p_ability_code,'target_username',v_target_name,
    'effect_expires_at',v_effect_expires_at,'shield_expires_at',v_shield_expires_at,
    'points_awarded_on_activation',30
  );
END;
$function$;
REVOKE ALL ON FUNCTION private.execute_enemy_bot_strumentopoli(uuid,uuid,text,text)
  FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.track_enemy_bot_trollata_wallet_debit()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  v_effect record;
  v_loss bigint;
  v_new_total bigint;
  v_reward_due bigint;
  v_reward integer;
  v_result jsonb;
BEGIN
  IF NEW.balance>=OLD.balance THEN RETURN NEW; END IF;
  v_loss := OLD.balance::bigint-NEW.balance::bigint;
  FOR v_effect IN
    SELECT e.id,e.source_bot_id,e.aura_loss_total,e.aura_rewarded_total
    FROM private.strumentopoli_target_effects e
    JOIN public.enemy_bot_profiles b ON b.id=e.source_bot_id AND b.status='active'
    WHERE e.target_user_id=NEW.user_id
      AND e.ability_code='trollata'
      AND e.effect_expires_at>pg_catalog.now()
      AND e.effect_consumed_at IS NULL
      AND e.source_bot_id IS NOT NULL
    ORDER BY e.started_at,e.id
    FOR UPDATE OF e
  LOOP
    v_new_total := v_effect.aura_loss_total+v_loss;
    v_reward_due := pg_catalog.floor(v_new_total::numeric/3)::bigint;
    v_reward := 0;
    IF v_reward_due>v_effect.aura_rewarded_total THEN
      v_result := private.enemy_bot_add_points(
        v_effect.source_bot_id,(v_reward_due-v_effect.aura_rewarded_total)::integer,
        'sabotage_trollata_reward',
        'bot-trollata:'||v_effect.id::text||':'||v_reward_due::text,
        NULL,v_effect.id
      );
      v_reward := greatest(COALESCE((v_result->>'applied_delta')::integer,0),0);
    END IF;
    UPDATE private.strumentopoli_target_effects
    SET aura_loss_total=v_new_total,aura_rewarded_total=aura_rewarded_total+v_reward
    WHERE id=v_effect.id;
  END LOOP;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION private.track_enemy_bot_trollata_wallet_debit()
  FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS track_enemy_bot_trollata_wallet_debit ON public.bet_wallets;
CREATE TRIGGER track_enemy_bot_trollata_wallet_debit
AFTER UPDATE OF balance ON public.bet_wallets
FOR EACH ROW WHEN (NEW.balance<OLD.balance)
EXECUTE FUNCTION private.track_enemy_bot_trollata_wallet_debit();

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('private.track_trollata_wallet_debit()'::pg_catalog.regprocedure);
  v_anchor := E'      AND e.effect_consumed_at IS NULL\n    ORDER BY e.started_at,e.id';
  v_replacement := E'      AND e.effect_consumed_at IS NULL\n      AND e.source_bot_id IS NULL\n    ORDER BY e.started_at,e.id';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN
    RAISE EXCEPTION 'Non trovo il filtro del trigger Trollata dei giocatori.';
  END IF;
  EXECUTE pg_catalog.replace(v_definition,v_anchor,v_replacement);
END;
$migration$;

CREATE OR REPLACE FUNCTION private.reward_enemy_bot_for_cacca_indegna(
  p_effect_id uuid,p_card_count integer
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $function$
DECLARE
  v_bot_id uuid;
  v_index integer;
  v_result jsonb;
  v_total_awarded integer := 0;
BEGIN
  IF p_effect_id IS NULL OR COALESCE(p_card_count,0)<=0 THEN RETURN 0; END IF;
  SELECT effect.source_bot_id INTO v_bot_id
  FROM private.strumentopoli_target_effects effect
  WHERE effect.id=p_effect_id AND effect.ability_code='cacca_ad_orologia';
  IF v_bot_id IS NULL THEN RETURN 0; END IF;
  FOR v_index IN 1..least(p_card_count,5) LOOP
    v_result := private.enemy_bot_add_points(
      v_bot_id,10,'sabotage_cacca_indegna',
      'bot-cacca-indegna:'||p_effect_id::text||':'||v_index::text,
      NULL,p_effect_id
    );
    v_total_awarded := v_total_awarded + greatest(
      COALESCE((v_result->>'applied_delta')::integer,0),0
    );
  END LOOP;
  RETURN v_total_awarded;
END;
$function$;
REVOKE ALL ON FUNCTION private.reward_enemy_bot_for_cacca_indegna(uuid,integer)
  FROM PUBLIC,anon,authenticated;

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('private.nt_api_secdef_impl_18532()'::pg_catalog.regprocedure);
  IF pg_catalog.strpos(v_definition,'v_cacca_source_bot_id')=0 THEN
    v_anchor := '  v_cacca_effect_id uuid;';
    v_replacement := E'  v_cacca_effect_id uuid;\n  v_cacca_source_bot_id uuid;\n  v_cacca_indegna_count integer := 0;';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Dichiarazione Cacca non trovata.'; END IF;
    v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);

    v_anchor := '  select effect.id into v_cacca_effect_id';
    v_replacement := '  select effect.id,effect.source_bot_id into v_cacca_effect_id,v_cacca_source_bot_id';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Selezione Cacca non trovata.'; END IF;
    v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);

    v_anchor := E'    if v_card_rarity = ''indegna'' then\n      v_indegna_drawn := true;\n    end if;';
    v_replacement := E'    if v_card_rarity = ''indegna'' then\n      v_indegna_drawn := true;\n      if v_cacca_source_bot_id is not null then\n        v_cacca_indegna_count := v_cacca_indegna_count + 1;\n      end if;\n    end if;';
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Conteggio Indegne non trovato.'; END IF;
    v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);

    v_anchor := E'  IF v_gift_guaranteed_rarity = ''omega'' THEN';
    v_replacement := E'  IF v_cacca_source_bot_id IS NOT NULL AND v_cacca_indegna_count > 0 THEN\n    PERFORM private.reward_enemy_bot_for_cacca_indegna(v_cacca_effect_id,v_cacca_indegna_count);\n  END IF;\n\n'||v_anchor;
    IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Punto premio bustina non trovato.'; END IF;
    v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);
    EXECUTE v_definition;
  END IF;
END;
$migration$;

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef('private.run_enemy_bot_sabotage_cycle()'::pg_catalog.regprocedure);
  v_anchor := E'          )\n        )\n      order by\n';
  v_replacement := E'          )\n          or (\n            i.ability_code = ''trollata''\n            and exists (select 1 from public.bet_wallets wallet where wallet.user_id=v_target_user_id and wallet.balance>0)\n            and not exists (select 1 from private.strumentopoli_target_effects shield where shield.target_user_id=v_target_user_id and shield.ability_code=''trollata'' and shield.shield_expires_at>pg_catalog.now() and shield.shield_invalidated_at is null)\n          )\n          or (\n            i.ability_code = ''cacca_ad_orologia''\n            and not exists (select 1 from private.strumentopoli_target_effects shield where shield.target_user_id=v_target_user_id and shield.ability_code=''cacca_ad_orologia'' and shield.shield_expires_at>pg_catalog.now() and shield.shield_invalidated_at is null)\n          )\n          or (\n            i.ability_code = ''scaccolata''\n            and not exists (select 1 from private.strumentopoli_target_effects shield where shield.target_user_id=v_target_user_id and shield.ability_code=''scaccolata'' and shield.shield_expires_at>pg_catalog.now() and shield.shield_invalidated_at is null)\n          )\n        )\n      order by\n';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Selezione strumenti del ciclo bot non trovata.'; END IF;
  v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);

  v_anchor := E'            when ''smarmellata'' then 1\n            when ''sbugbata_tecnofolle'' then 2\n            when ''macumba'' then 3\n            when ''sbugbata_finale'' then 4\n            when ''stalking'' then 5';
  v_replacement := E'            when ''cacca_ad_orologia'' then 1\n            when ''scaccolata'' then 2\n            when ''trollata'' then 3\n            when ''smarmellata'' then 4\n            when ''sbugbata_tecnofolle'' then 5\n            when ''macumba'' then 6\n            when ''sbugbata_finale'' then 7\n            when ''stalking'' then 8';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Priorità del Tenente Gba non trovata.'; END IF;
  v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);

  v_anchor := E'        elsif v_ability = ''stalking'' then\n          v_result := private.execute_enemy_bot_stalking(v_bot.id, v_target_user_id, v_key);\n          v_success := coalesce((v_result ->> ''executed'')::boolean, false);\n        end if;';
  v_replacement := E'        elsif v_ability = ''stalking'' then\n          v_result := private.execute_enemy_bot_stalking(v_bot.id, v_target_user_id, v_key);\n          v_success := coalesce((v_result ->> ''executed'')::boolean, false);\n        elsif v_ability in (''trollata'', ''cacca_ad_orologia'', ''scaccolata'') then\n          v_result := private.execute_enemy_bot_strumentopoli(v_bot.id, v_target_user_id, v_ability, v_key);\n          v_success := coalesce((v_result ->> ''activated'')::boolean, false);\n        end if;';
  IF pg_catalog.strpos(v_definition,v_anchor)=0 THEN RAISE EXCEPTION 'Dispatch strumenti bot non trovato.'; END IF;
  v_definition := pg_catalog.replace(v_definition,v_anchor,v_replacement);
  EXECUTE v_definition;
END;
$migration$;

COMMIT;