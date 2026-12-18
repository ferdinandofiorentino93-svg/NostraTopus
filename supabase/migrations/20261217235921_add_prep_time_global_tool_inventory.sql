insert into public.ability_catalog (code, name, description, price, sort_order)
values (
  'prep_time',
  'Prep Time',
  'Rivela gli strumenti attualmente posseduti da tutti i Topoloni, con il numero di copie disponibili e attive per ciascuno. Gli strumenti consumati o scaduti non vengono mostrati. Si consuma con un solo utilizzo.',
  100,
  8
)
on conflict (code) do update
set name = excluded.name,
    description = excluded.description,
    price = excluded.price,
    sort_order = excluded.sort_order;

do $migration$
declare
  v_def text;
  v_anchor text;
  v_replacement text;
begin
  v_def := pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::regprocedure
  );

  v_anchor := E'  end if;\n\n  raise exception ''Questo strumento non è ancora configurato.'';';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate ability activation branch anchor; migration aborted.';
  end if;

  v_replacement :=
    E'  elsif v_item.ability_code = ''prep_time'' then\n' ||
    E'    select coalesce(\n' ||
    E'      jsonb_agg(\n' ||
    E'        jsonb_build_object(\n' ||
    E'          ''username'', player.username,\n' ||
    E'          ''total_tools'', coalesce(inventory.total_tools, 0),\n' ||
    E'          ''tools'', coalesce(inventory.tools, ''[]''::jsonb)\n' ||
    E'        ) order by pg_catalog.lower(player.username)\n' ||
    E'      ),\n' ||
    E'      ''[]''::jsonb\n' ||
    E'    )\n' ||
    E'    into v_answers\n' ||
    E'    from public.profiles player\n' ||
    E'    left join lateral (\n' ||
    E'      select\n' ||
    E'        coalesce(pg_catalog.sum(grouped.total_count), 0)::integer as total_tools,\n' ||
    E'        coalesce(\n' ||
    E'          jsonb_agg(\n' ||
    E'            jsonb_build_object(\n' ||
    E'              ''code'', grouped.ability_code,\n' ||
    E'              ''name'', coalesce(catalog.name, grouped.ability_code),\n' ||
    E'              ''count'', grouped.total_count,\n' ||
    E'              ''available'', grouped.purchased_count,\n' ||
    E'              ''active'', grouped.active_count\n' ||
    E'            ) order by catalog.sort_order nulls last, catalog.name\n' ||
    E'          ),\n' ||
    E'          ''[]''::jsonb\n' ||
    E'        ) as tools\n' ||
    E'      from (\n' ||
    E'        select\n' ||
    E'          ua.ability_code,\n' ||
    E'          pg_catalog.count(*)::integer as total_count,\n' ||
    E'          pg_catalog.count(*) filter (where ua.status = ''purchased'')::integer as purchased_count,\n' ||
    E'          pg_catalog.count(*) filter (where ua.status = ''active'')::integer as active_count\n' ||
    E'        from public.user_abilities ua\n' ||
    E'        where ua.user_id = player.id\n' ||
    E'          and ua.remaining_uses > 0\n' ||
    E'          and (\n' ||
    E'            ua.status = ''purchased''\n' ||
    E'            or (ua.status = ''active'' and (ua.expires_at is null or ua.expires_at > pg_catalog.now()))\n' ||
    E'          )\n' ||
    E'        group by ua.ability_code\n' ||
    E'      ) grouped\n' ||
    E'      left join public.ability_catalog catalog on catalog.code = grouped.ability_code\n' ||
    E'    ) inventory on true;\n\n' ||
    E'    update public.user_abilities\n' ||
    E'    set status = ''used'', activated_at = pg_catalog.now(), used_at = pg_catalog.now(), remaining_uses = 0\n' ||
    E'    where id = p_inventory_id and user_id = v_user_id;\n\n' ||
    E'    return jsonb_build_object(\n' ||
    E'      ''ability'', ''prep_time'',\n' ||
    E'      ''players'', v_answers,\n' ||
    E'      ''message'', ''Prep Time attivato: ecco gli strumenti posseduti da tutti i Topoloni.''\n' ||
    E'    );\n\n' ||
    E'  end if;\n\n' ||
    E'  raise exception ''Questo strumento non è ancora configurato.'';';

  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);
  execute v_def;
end;
$migration$;
