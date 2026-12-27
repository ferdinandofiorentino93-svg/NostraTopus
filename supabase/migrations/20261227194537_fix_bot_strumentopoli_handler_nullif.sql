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
        CASE p_ability_code WHEN 'trollata' THEN 'Trollata'
          WHEN 'cacca_ad_orologia' THEN 'Cacca ad orologeria' ELSE 'Scaccolata' END ||
        ' ha respinto un nuovo attacco. La protezione resta attiva.',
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