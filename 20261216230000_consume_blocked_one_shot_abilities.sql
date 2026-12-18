-- One-shot offensive tools are consumed even when Non è dignitoso blocks them.
-- Keep the used records for audit, but the client hides them from the Laboratory.

DO $patch$
DECLARE
  v_definition text;
  v_old_target text := $old_target$
      -- A shield that blocks Macumba consumes the attack item as well:
      -- the shield and the one-shot activation cannot be replayed on another target.
      if v_item.ability_code = 'macumba' then
        update public.user_abilities
        set status = 'used',
            activated_at = now(),
            used_at = now(),
            target_user_id = p_target_user_id,
            remaining_uses = 0,
            expires_at = null
        where id = p_inventory_id and user_id = v_user_id;

        insert into private.macumba_attack_attempts(
          ability_instance_id, source_user_id, target_user_id, outcome
        )
        values (
          p_inventory_id, v_user_id, p_target_user_id, 'blocked_by_non_e_dignitoso'
        );
      end if;
$old_target$;
  v_new_target text := $new_target$
      -- A one-shot offensive tool is consumed even when Non è dignitoso blocks it.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          target_user_id = p_target_user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      -- Keep the private Macumba audit specific to Macumba.
      if v_item.ability_code = 'macumba' then
        insert into private.macumba_attack_attempts(
          ability_instance_id, source_user_id, target_user_id, outcome
        )
        values (
          p_inventory_id, v_user_id, p_target_user_id, 'blocked_by_non_e_dignitoso'
        );
      end if;
$new_target$;
  v_old_smarmellata text := $old_smarmellata$
    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', true);
      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'message', 'Smarmellata è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;
$old_smarmellata$;
  v_new_smarmellata text := $new_smarmellata$
    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      -- Smarmellata is one-shot even when the target's shield blocks its effect.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          remaining_uses = 0
      where id = p_inventory_id and user_id = v_user_id;

      perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', true);
      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'message', 'Smarmellata è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;
$new_smarmellata$;
BEGIN
  SELECT pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::regprocedure
  )
  INTO v_definition;

  IF pg_catalog.strpos(v_definition, v_old_target) = 0 THEN
    RAISE EXCEPTION 'Patch non applicata: blocco di protezione Macumba/Stalking non riconosciuto.';
  END IF;
  IF pg_catalog.strpos(v_definition, v_old_smarmellata) = 0 THEN
    RAISE EXCEPTION 'Patch non applicata: blocco di protezione Smarmellata non riconosciuto.';
  END IF;

  v_definition := pg_catalog.replace(v_definition, v_old_target, v_new_target);
  v_definition := pg_catalog.replace(v_definition, v_old_smarmellata, v_new_smarmellata);

  EXECUTE v_definition;
END;
$patch$;
