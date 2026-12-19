update public.ability_catalog
set description = 'Rivela quali altri Topoloni hanno attivo uno scudo automatico di Sbugbata finale (3 giorni), uno scudo automatico di Smarmellata (3 giorni) e/o la protezione monouso Non è dignitoso. Mostra soltanto le protezioni ancora valide al momento della scansione e indica i Topoloni protetti. Si consuma con un solo utilizzo.'
where code = 'massimo_boldi';

do $migration$
declare
  v_definition text;
  v_old_json text := $old$
          'non_e_dignitoso_activated_at', non_e_dignitoso.activated_at,
          'shield_count',
            (case when sbugbata.last_hit_at is not null then 1 else 0 end) +
            (case when non_e_dignitoso.activated_at is not null then 1 else 0 end)
$old$;
  v_new_json text := $new$
          'non_e_dignitoso_activated_at', non_e_dignitoso.activated_at,
          'smarmellata_shield_active', smarmellata.last_hit_at is not null,
          'smarmellata_shield_expires_at', smarmellata.last_hit_at + interval '3 days',
          'shield_count',
            (case when sbugbata.last_hit_at is not null then 1 else 0 end) +
            (case when non_e_dignitoso.activated_at is not null then 1 else 0 end) +
            (case when smarmellata.last_hit_at is not null then 1 else 0 end)
$new$;
  v_old_join text := $old$
    ) non_e_dignitoso on true
    where player.id <> v_user_id
      and (sbugbata.last_hit_at is not null or non_e_dignitoso.activated_at is not null);
$old$;
  v_new_join text := $new$
    ) non_e_dignitoso on true
    left join lateral (
      select pg_catalog.max(hit.created_at) as last_hit_at
      from private.smarmellata_shield_log hit
      where hit.target_user_id = player.id
        and hit.created_at > pg_catalog.now() - interval '3 days'
    ) smarmellata on true
    where player.id <> v_user_id
      and (
        sbugbata.last_hit_at is not null
        or non_e_dignitoso.activated_at is not null
        or smarmellata.last_hit_at is not null
      );
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  into v_definition;

  if v_definition is null then
    raise exception 'Function private.activate_ability(uuid,uuid,uuid) not found.';
  end if;

  if pg_catalog.strpos(v_definition, v_old_json) = 0 then
    raise exception 'Could not locate Massimo Boldi JSON block; migration aborted.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old_json, v_new_json);

  if pg_catalog.strpos(v_definition, v_old_join) = 0 then
    raise exception 'Could not locate Massimo Boldi shield query; migration aborted.';
  end if;
  v_definition := pg_catalog.replace(v_definition, v_old_join, v_new_join);

  execute v_definition;
end;
$migration$;
