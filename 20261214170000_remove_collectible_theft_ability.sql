
-- Remove the experimental "Ratto da collezione" ability everywhere.
-- It is not currently present in the store or any user inventory, but clean
-- up stale records/endpoints and notification copy so it cannot be reintroduced
-- through the old RPC surface.

delete from public.user_abilities
where ability_code = 'furto_collezione';

delete from public.ability_effect_log
where ability_code = 'furto_collezione';

delete from public.ability_catalog
where code = 'furto_collezione';

drop function if exists public.get_collectible_theft_catalog(uuid);
drop function if exists private.get_collectible_theft_catalog(uuid);

do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'private.notify_ability_attack(uuid,text,boolean)'::pg_catalog.regprocedure
  ) into v_definition;

  v_definition := pg_catalog.replace(
    v_definition,
    $old$    when 'furto_collezione' then 'Ratto da collezione'
$old$,
    ''
  );

  v_definition := pg_catalog.replace(
    v_definition,
    $old$      when 'furto_collezione' then
        'Strumento utilizzato: Ratto da collezione. Qualcuno ha tentato di sottrarti una carta, ma la protezione ha respinto l’effetto. ' ||
        'L’identità resta nell’ombra.'
$old$,
    ''
  );

  if pg_catalog.strpos(v_definition, 'furto_collezione') > 0
     or pg_catalog.strpos(v_definition, 'Ratto da collezione') > 0 then
    raise exception 'Impossibile rimuovere tutti i riferimenti al Ratto da collezione dalle notifiche.';
  end if;

  execute v_definition;
end;
$migration$;
