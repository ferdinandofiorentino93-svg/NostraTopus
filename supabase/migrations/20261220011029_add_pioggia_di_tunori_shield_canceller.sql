-- Pioggia di tunori: invalidate all active shields for one selected player.
-- Shield history is retained for audit; invalidated shield records no longer block attacks.
alter table public.ability_effect_log
  add column if not exists shield_invalidated_at timestamptz;
alter table private.smarmellata_shield_log
  add column if not exists shield_invalidated_at timestamptz;

insert into public.ability_catalog (code, name, description, price, sort_order)
values (
  'pioggia_di_tunori',
  'Pioggia di tunori',
  'Scegli un altro Topolone e disattiva tutte le sue protezioni ancora attive: scudo automatico di Sbugbata finale, scudo automatico di Smarmellata, protezione monouso Non è dignitoso e scudi temporanei di JumanJi. Un solo utilizzo.',
  280,
  10
)
on conflict (code) do update
set name = excluded.name,
    description = excluded.description,
    price = excluded.price,
    sort_order = excluded.sort_order;

update public.ability_catalog
set description = 'Rivela quali altri Topoloni hanno attivo lo scudo automatico di Sbugbata finale (3 giorni), lo scudo automatico di Smarmellata (3 giorni), la protezione monouso Non è dignitoso e gli scudi temporanei di Sbugbata/Smarmellata nelle partite di JumanJi. Mostra soltanto le protezioni ancora valide al momento della scansione.'
where code = 'massimo_boldi';

do $migration$
declare
  v_definition text;
  v_jumanji_definition text;
  v_anchor text;
  v_branch text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  into v_definition;

  if v_definition is null then
    raise exception 'Function private.activate_ability(uuid,uuid,uuid) not found.';
  end if;

  v_anchor := '  v_reserved_copies integer := 0;';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate activate_ability declaration anchor.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_anchor,
    v_anchor || E'\n  v_tunori_sbugbata integer := 0;\n  v_tunori_smarmellata integer := 0;\n  v_tunori_non_dignitoso integer := 0;\n  v_tunori_jumanji_sbugbata integer := 0;\n  v_tunori_jumanji_smarmellata integer := 0;');

  v_definition := pg_catalog.replace(
    v_definition,
    'and previous_hit.created_at > pg_catalog.now() - interval ''3 days''',
    'and previous_hit.created_at > pg_catalog.now() - interval ''3 days'' and previous_hit.shield_invalidated_at is null'
  );
  v_definition := pg_catalog.replace(
    v_definition,
    'and effect.created_at > pg_catalog.now() - interval ''3 days''',
    'and effect.created_at > pg_catalog.now() - interval ''3 days'' and effect.shield_invalidated_at is null'
  );
  v_definition := pg_catalog.replace(
    v_definition,
    'and hit.created_at > pg_catalog.now() - interval ''3 days''',
    'and hit.created_at > pg_catalog.now() - interval ''3 days'' and hit.shield_invalidated_at is null'
  );
  if pg_catalog.strpos(v_definition, 'previous_hit.shield_invalidated_at is null') = 0
     or pg_catalog.strpos(v_definition, 'effect.shield_invalidated_at is null') = 0
     or pg_catalog.strpos(v_definition, 'hit.shield_invalidated_at is null') = 0 then
    raise exception 'Could not update all automatic-shield checks in activate_ability.';
  end if;

  v_anchor := E'          ''smarmellata_shield_expires_at'', smarmellata.last_hit_at + interval ''3 days'',';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate Massimo Boldi JSON anchor.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_anchor,
    v_anchor || E'\n          ''jumanji_sbugbata_shield_active'', jumanji.sbugbata_shield_until is not null,\n          ''jumanji_sbugbata_shield_expires_at'', jumanji.sbugbata_shield_until,\n          ''jumanji_smarmellata_shield_active'', jumanji.smarmellata_shield_until is not null,\n          ''jumanji_smarmellata_shield_expires_at'', jumanji.smarmellata_shield_until,');

  v_anchor := E'            (case when smarmellata.last_hit_at is not null then 1 else 0 end)';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate Massimo Boldi shield counter anchor.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_anchor,
    v_anchor || E' +\n            (case when jumanji.sbugbata_shield_until is not null then 1 else 0 end) +\n            (case when jumanji.smarmellata_shield_until is not null then 1 else 0 end)');

  v_anchor := E'    ) smarmellata on true\n    where player.id <> v_user_id';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate Massimo Boldi JumanJi join anchor.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_anchor,
    E'    ) smarmellata on true\n    left join lateral (\n      select\n        pg_catalog.max(jp.sbugbata_shield_until) filter (where jp.sbugbata_shield_until > pg_catalog.now()) as sbugbata_shield_until,\n        pg_catalog.max(jp.smarmellata_shield_until) filter (where jp.smarmellata_shield_until > pg_catalog.now()) as smarmellata_shield_until\n      from public.jumanji_players jp\n      join public.jumanji_games game on game.id = jp.game_id and game.status = 'active'\n      where jp.user_id = player.id\n    ) jumanji on true\n    where player.id <> v_user_id');

  v_anchor := E'        or smarmellata.last_hit_at is not null\n      );';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate Massimo Boldi shield filter anchor.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_anchor,
    E'        or smarmellata.last_hit_at is not null\n        or jumanji.sbugbata_shield_until is not null\n        or jumanji.smarmellata_shield_until is not null\n      );');

  v_anchor := E'  elsif v_item.ability_code = ''prep_time'' then';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate activate_ability branch anchor.';
  end if;

  v_branch :=
    E'  elsif v_item.ability_code = ''pioggia_di_tunori'' then\n' ||
    E'    if p_target_user_id is null or p_target_user_id = v_user_id then\n' ||
    E'      raise exception ''Scegli un altro Topolone da colpire.'';\n' ||
    E'    end if;\n\n' ||
    E'    select username into v_target_name\n' ||
    E'    from public.profiles\n' ||
    E'    where id = p_target_user_id\n' ||
    E'    for update;\n' ||
    E'    if not found then raise exception ''Topolone non trovato.''; end if;\n\n' ||
    E'    update public.ability_effect_log\n' ||
    E'    set shield_invalidated_at = pg_catalog.now()\n' ||
    E'    where target_user_id = p_target_user_id\n' ||
    E'      and ability_code = ''sbugbata_finale''\n' ||
    E'      and created_at > pg_catalog.now() - interval ''3 days''\n' ||
    E'      and shield_invalidated_at is null;\n' ||
    E'    get diagnostics v_tunori_sbugbata = row_count;\n\n' ||
    E'    update private.smarmellata_shield_log\n' ||
    E'    set shield_invalidated_at = pg_catalog.now()\n' ||
    E'    where target_user_id = p_target_user_id\n' ||
    E'      and created_at > pg_catalog.now() - interval ''3 days''\n' ||
    E'      and shield_invalidated_at is null;\n' ||
    E'    get diagnostics v_tunori_smarmellata = row_count;\n\n' ||
    E'    update public.user_abilities\n' ||
    E'    set status = ''used'', remaining_uses = 0, used_at = pg_catalog.now(), expires_at = null\n' ||
    E'    where user_id = p_target_user_id\n' ||
    E'      and ability_code = ''non_e_dignitoso''\n' ||
    E'      and status = ''active'' and remaining_uses > 0\n' ||
    E'      and (expires_at is null or expires_at > pg_catalog.now());\n' ||
    E'    get diagnostics v_tunori_non_dignitoso = row_count;\n\n' ||
    E'    update public.jumanji_players\n' ||
    E'    set sbugbata_shield_until = null\n' ||
    E'    where user_id = p_target_user_id and sbugbata_shield_until > pg_catalog.now();\n' ||
    E'    get diagnostics v_tunori_jumanji_sbugbata = row_count;\n\n' ||
    E'    update public.jumanji_players\n' ||
    E'    set smarmellata_shield_until = null\n' ||
    E'    where user_id = p_target_user_id and smarmellata_shield_until > pg_catalog.now();\n' ||
    E'    get diagnostics v_tunori_jumanji_smarmellata = row_count;\n\n' ||
    E'    update public.user_abilities\n' ||
    E'    set status = ''used'', activated_at = pg_catalog.now(), used_at = pg_catalog.now(), remaining_uses = 0\n' ||
    E'    where id = p_inventory_id and user_id = v_user_id;\n\n' ||
    E'    insert into public.user_notifications(\n' ||
    E'      user_id, notification_type, title, body, reference_type, reference_id\n' ||
    E'    ) values (\n' ||
    E'      p_target_user_id, ''ability_attack'', ''PIOGGIA DI TUNORI: SCUDI DISATTIVATI'',\n' ||
    E'      ''Pioggia di tunori ha disattivato tutte le tue protezioni attive.'',\n' ||
    E'      ''ability_attack'', pg_catalog.gen_random_uuid()\n' ||
    E'    );\n\n' ||
    E'    return jsonb_build_object(\n' ||
    E'      ''ability'', ''pioggia_di_tunori'',\n' ||
    E'      ''target_username'', v_target_name,\n' ||
    E'      ''sbugbata_shields_cancelled'', v_tunori_sbugbata,\n' ||
    E'      ''smarmellata_shields_cancelled'', v_tunori_smarmellata,\n' ||
    E'      ''non_e_dignitoso_shields_cancelled'', v_tunori_non_dignitoso,\n' ||
    E'      ''jumanji_sbugbata_shields_cancelled'', v_tunori_jumanji_sbugbata,\n' ||
    E'      ''jumanji_smarmellata_shields_cancelled'', v_tunori_jumanji_smarmellata,\n' ||
    E'      ''total_shields_cancelled'', v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata,\n' ||
    E'      ''message'', case\n' ||
    E'        when v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata = 0\n' ||
    E'        then ''Pioggia di tunori su '' || v_target_name || '': nessuno scudo era attivo.''\n' ||
    E'        else ''Pioggia di tunori! Tutte le protezioni di '' || v_target_name || '' sono state disattivate ('' ||\n' ||
    E'          (v_tunori_sbugbata + v_tunori_smarmellata + v_tunori_non_dignitoso + v_tunori_jumanji_sbugbata + v_tunori_jumanji_smarmellata) || '' scudi).''\n' ||
    E'      end\n' ||
    E'    );\n\n';

  v_definition := pg_catalog.replace(v_definition, v_anchor, v_branch || v_anchor);
  execute v_definition;

  select pg_catalog.pg_get_functiondef(
    'private.nt_api_secdef_impl_22023(uuid)'::pg_catalog.regprocedure
  )
  into v_jumanji_definition;
  if v_jumanji_definition is null then
    raise exception 'JumanJi implementation function not found.';
  end if;

  v_anchor := 'and l.created_at>pg_catalog.now()-interval ''3 days''';
  if pg_catalog.strpos(v_jumanji_definition, v_anchor) = 0 then
    raise exception 'Could not locate JumanJi Sbugbata/Smarmellata shield checks.';
  end if;
  v_jumanji_definition := pg_catalog.replace(
    v_jumanji_definition,
    v_anchor,
    v_anchor || ' and l.shield_invalidated_at is null'
  );
  if pg_catalog.strpos(v_jumanji_definition, 'l.shield_invalidated_at is null') < 2 then
    raise exception 'Could not update both JumanJi automatic-shield checks.';
  end if;

  execute v_jumanji_definition;
end;
$migration$;
