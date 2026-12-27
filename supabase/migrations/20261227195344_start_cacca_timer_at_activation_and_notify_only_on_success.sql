BEGIN;

DO $migration$
DECLARE
  v_definition text;
  v_anchor text;
  v_replacement text;
BEGIN
  v_definition := pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  );

  IF pg_catalog.strpos(v_definition, 'v_effect_activated_at timestamptz;') = 0 THEN
    v_anchor := '  v_total_lost integer := 0;';
    v_replacement := v_anchor || E'\n  v_effect_activated_at timestamptz;';
    IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
      RAISE EXCEPTION 'Dichiarazioni di activate_ability non riconosciute.';
    END IF;
    v_definition := pg_catalog.replace(v_definition, v_anchor, v_replacement);
  END IF;

  v_anchor := 'perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);';
  v_replacement := E'if v_item.ability_code <> ''cacca_ad_orologia'' then\n        perform private.notify_ability_attack(p_target_user_id,v_item.ability_code,true);\n      end if;';
  IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Notifica di blocco Strumentopoli non trovata in activate_ability.';
  END IF;
  v_definition := pg_catalog.replace(v_definition, v_anchor, v_replacement);

  v_anchor := E'    insert into private.strumentopoli_target_effects(\n      source_user_id,target_user_id,ability_instance_id,ability_code,\n      started_at,effect_expires_at,shield_expires_at\n    )\n    values (\n      v_user_id,p_target_user_id,p_inventory_id,v_item.ability_code,\n      pg_catalog.now(),\n      case\n        when v_item.ability_code = ''cacca_ad_orologia''\n          then pg_catalog.now() + interval ''1 hour''\n        else pg_catalog.now() + interval ''24 hours''\n      end,\n      pg_catalog.now() + interval ''3 days''\n    );';
  v_replacement := E'    -- Use wall-clock time at the exact successful activation point, after\n    -- target locks and protection checks. Transaction start time is too early.\n    v_effect_activated_at := pg_catalog.clock_timestamp();\n\n    insert into private.strumentopoli_target_effects(\n      source_user_id,target_user_id,ability_instance_id,ability_code,\n      started_at,effect_expires_at,shield_expires_at\n    )\n    values (\n      v_user_id,p_target_user_id,p_inventory_id,v_item.ability_code,\n      v_effect_activated_at,\n      case\n        when v_item.ability_code = ''cacca_ad_orologia''\n          then v_effect_activated_at + interval ''1 hour''\n        else v_effect_activated_at + interval ''24 hours''\n      end,\n      v_effect_activated_at + interval ''3 days''\n    );';
  IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Blocco di registrazione Strumentopoli non trovato in activate_ability.';
  END IF;
  v_definition := pg_catalog.replace(v_definition, v_anchor, v_replacement);

  v_anchor := E'          when v_item.ability_code = ''cacca_ad_orologia''\n            then pg_catalog.now() + interval ''1 hour''\n          else pg_catalog.now() + interval ''24 hours''\n        end,\n      ''shield_expires_at'',pg_catalog.now() + interval ''3 days'',';
  v_replacement := E'          when v_item.ability_code = ''cacca_ad_orologia''\n            then v_effect_activated_at + interval ''1 hour''\n          else v_effect_activated_at + interval ''24 hours''\n        end,\n      ''shield_expires_at'',v_effect_activated_at + interval ''3 days'',';
  IF pg_catalog.strpos(v_definition, v_anchor) = 0 THEN
    RAISE EXCEPTION 'Valori di scadenza restituiti da activate_ability non trovati.';
  END IF;
  v_definition := pg_catalog.replace(v_definition, v_anchor, v_replacement);

  EXECUTE v_definition;
END;
$migration$;

CREATE OR REPLACE FUNCTION private.execute_enemy_bot_strumentopoli(
  p_bot_id uuid,
  p_target_user_id uuid,
  p_ability_code text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_bot public.enemy_bot_profiles%rowtype;
  v_target_name text;
  v_effect_activated_at timestamptz;
  v_shield_expires_at timestamptz;
  v_effect_expires_at timestamptz;
  v_event jsonb;
BEGIN
  IF p_ability_code IS NULL
     OR p_ability_code NOT IN ('trollata', 'cacca_ad_orologia', 'scaccolata')
     OR p_target_user_id IS NULL
     OR NULLIF(pg_catalog.btrim(p_idempotency_key), '') IS NULL THEN
    RAISE EXCEPTION 'Parametri dello Strumentopoli bot non validi.';
  END IF;

  SELECT * INTO v_bot
  FROM public.enemy_bot_profiles
  WHERE id = p_bot_id
  FOR UPDATE;

  IF NOT FOUND OR v_bot.status <> 'active' THEN
    RETURN pg_catalog.jsonb_build_object('activated', false, 'reason', 'bot_not_active');
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_target_user_id::text || ':enemy-bot-sabotage', 0)
  );

  SELECT p.username INTO v_target_name
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Topolone bersaglio non trovato.';
  END IF;

  IF NOT private.enemy_bot_sabotage_available(p_target_user_id) THEN
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'reason', 'target_sabotage_cooldown'
    );
  END IF;

  IF EXISTS (
    SELECT 1
    FROM private.strumentopoli_target_effects shield
    WHERE shield.target_user_id = p_target_user_id
      AND shield.ability_code = p_ability_code
      AND shield.shield_expires_at > pg_catalog.now()
      AND shield.shield_invalidated_at IS NULL
  ) THEN
    IF p_ability_code <> 'cacca_ad_orologia' THEN
      INSERT INTO public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      VALUES (
        p_target_user_id,
        'ability_attack',
        'SCUDO AUTOMATICO: ATTACCO RESPINTO',
        'Il tuo scudo automatico di 72 ore contro ' ||
          CASE p_ability_code
            WHEN 'trollata' THEN 'Trollata'
            WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria'
            ELSE 'Scaccolata'
          END ||
          ' ha respinto un nuovo attacco. La protezione resta attiva.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'blocked', true,
      'reason', 'same_ability_shield'
    );
  END IF;

  IF private.consume_non_e_dignitoso(p_target_user_id) THEN
    IF p_ability_code <> 'cacca_ad_orologia' THEN
      PERFORM private.notify_ability_attack(p_target_user_id, p_ability_code, true);
    END IF;
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'blocked', true,
      'reason', 'non_e_dignitoso'
    );
  END IF;

  v_event := private.enemy_bot_record_sabotage_success(
    p_bot_id, p_target_user_id, p_ability_code, 0, p_idempotency_key, NULL
  );
  IF COALESCE((v_event ->> 'success')::boolean, false) IS NOT TRUE THEN
    RETURN pg_catalog.jsonb_build_object(
      'activated', false,
      'reason', COALESCE(v_event ->> 'reason', 'sabotage_not_recorded')
    );
  END IF;

  v_effect_activated_at := pg_catalog.clock_timestamp();
  v_effect_expires_at := CASE
    WHEN p_ability_code = 'cacca_ad_orologia'
      THEN v_effect_activated_at + interval '1 hour'
    ELSE v_effect_activated_at + interval '24 hours'
  END;
  v_shield_expires_at := v_effect_activated_at + interval '72 hours';

  INSERT INTO private.strumentopoli_target_effects(
    source_user_id, source_bot_id, target_user_id, ability_instance_id,
    ability_code, started_at, effect_expires_at, shield_expires_at
  )
  VALUES (
    NULL, p_bot_id, p_target_user_id, NULL,
    p_ability_code, v_effect_activated_at, v_effect_expires_at, v_shield_expires_at
  );

  PERFORM private.notify_ability_attack(p_target_user_id, p_ability_code, false);

  RETURN pg_catalog.jsonb_build_object(
    'activated', true,
    'ability', p_ability_code,
    'target_username', v_target_name,
    'started_at', v_effect_activated_at,
    'effect_expires_at', v_effect_expires_at,
    'shield_expires_at', v_shield_expires_at,
    'points_awarded_on_activation', 30
  );
END;
$function$;

REVOKE ALL ON FUNCTION private.execute_enemy_bot_strumentopoli(uuid,uuid,text,text)
  FROM PUBLIC, anon, authenticated;

COMMIT;