-- Massimo Boldi: one-shot inventory report of other players' active shields.
-- Sbugbata immunity lasts 72 hours after a successful hit; Non è dignitoso
-- remains active while its one-use charge is still available.

insert into public.ability_catalog (code, name, description, price, sort_order)
values (
  'massimo_boldi',
  'Massimo Boldi',
  'Rivela quali altri Topoloni hanno attivo lo scudo automatico di Sbugbata finale (3 giorni) e/o la protezione monouso Non è dignitoso. Mostra soltanto le protezioni ancora valide al momento della scansione. Si consuma con un solo utilizzo.',
  60,
  9
)
on conflict (code) do update
set name = excluded.name,
    description = excluded.description,
    price = excluded.price,
    sort_order = excluded.sort_order;

do $migration$
declare
  v_definition text;
  v_anchor text;
  v_replacement text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  into v_definition;

  if v_definition is null then
    raise exception 'Function private.activate_ability(uuid,uuid,uuid) not found.';
  end if;

  v_anchor := E'  end if;\n\n  raise exception ''Questo strumento non è ancora configurato.'';';
  if pg_catalog.strpos(v_definition, v_anchor) = 0 then
    raise exception 'Could not locate ability activation branch anchor; migration aborted without changing the function.';
  end if;

  v_replacement :=
    E'  elsif v_item.ability_code = ''massimo_boldi'' then\n' ||
    E'    select coalesce(\n' ||
    E'      jsonb_agg(\n' ||
    E'        jsonb_build_object(\n' ||
    E'          ''username'', player.username,\n' ||
    E'          ''sbugbata_shield_active'', sbugbata.last_hit_at is not null,\n' ||
    E'          ''sbugbata_shield_expires_at'', sbugbata.last_hit_at + interval ''3 days'',\n' ||
    E'          ''non_e_dignitoso_active'', non_e_dignitoso.activated_at is not null,\n' ||
    E'          ''non_e_dignitoso_activated_at'', non_e_dignitoso.activated_at,\n' ||
    E'          ''shield_count'',\n' ||
    E'            (case when sbugbata.last_hit_at is not null then 1 else 0 end) +\n' ||
    E'            (case when non_e_dignitoso.activated_at is not null then 1 else 0 end)\n' ||
    E'        ) order by pg_catalog.lower(player.username)\n' ||
    E'      ),\n' ||
    E'      ''[]''::jsonb\n' ||
    E'    )\n' ||
    E'    into v_answers\n' ||
    E'    from public.profiles player\n' ||
    E'    left join lateral (\n' ||
    E'      select pg_catalog.max(effect.created_at) as last_hit_at\n' ||
    E'      from public.ability_effect_log effect\n' ||
    E'      where effect.target_user_id = player.id\n' ||
    E'        and effect.ability_code = ''sbugbata_finale''\n' ||
    E'        and effect.created_at > pg_catalog.now() - interval ''3 days''\n' ||
    E'    ) sbugbata on true\n' ||
    E'    left join lateral (\n' ||
    E'      select pg_catalog.max(protection.activated_at) as activated_at\n' ||
    E'      from public.user_abilities protection\n' ||
    E'      where protection.user_id = player.id\n' ||
    E'        and protection.ability_code = ''non_e_dignitoso''\n' ||
    E'        and protection.status = ''active''\n' ||
    E'        and protection.remaining_uses > 0\n' ||
    E'        and (protection.expires_at is null or protection.expires_at > pg_catalog.now())\n' ||
    E'    ) non_e_dignitoso on true\n' ||
    E'    where player.id <> v_user_id\n' ||
    E'      and (sbugbata.last_hit_at is not null or non_e_dignitoso.activated_at is not null);\n\n' ||
    E'    update public.user_abilities\n' ||
    E'    set status = ''used'',\n' ||
    E'        activated_at = pg_catalog.now(),\n' ||
    E'        used_at = pg_catalog.now(),\n' ||
    E'        remaining_uses = 0\n' ||
    E'    where id = p_inventory_id and user_id = v_user_id;\n\n' ||
    E'    return jsonb_build_object(\n' ||
    E'      ''ability'', ''massimo_boldi'',\n' ||
    E'      ''players'', v_answers,\n' ||
    E'      ''scanned_at'', pg_catalog.now(),\n' ||
    E'      ''message'', case\n' ||
    E'        when pg_catalog.jsonb_array_length(v_answers) = 0 then ''Massimo Boldi attivato: nessun altro Topolone ha scudi attivi.''\n' ||
    E'        else ''Massimo Boldi attivato: individuati '' || pg_catalog.jsonb_array_length(v_answers) || '' Topoloni con protezioni attive.''\n' ||
    E'      end\n' ||
    E'    );\n\n' ||
    E'  end if;\n\n' ||
    E'  raise exception ''Questo strumento non è ancora configurato.'';';

  execute pg_catalog.replace(v_definition, v_anchor, v_replacement);
end;
$migration$;
