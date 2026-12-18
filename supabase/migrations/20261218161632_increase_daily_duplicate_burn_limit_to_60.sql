-- Increase the daily duplicate-card burn limit from 50 to 60 cards per user (Europe/Rome day).
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.burn_collectible_duplicates(uuid,integer)'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_burned_today + p_quantity > 50') > 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      'v_burned_today + p_quantity > 50',
      'v_burned_today + p_quantity > 60'
    );
    v_definition := pg_catalog.replace(
      v_definition,
      'Hai raggiunto il limite giornaliero di 50 carte bruciate.',
      'Hai raggiunto il limite giornaliero di 60 carte bruciate.'
    );
  elsif pg_catalog.strpos(v_definition, 'v_burned_today + p_quantity > 60') = 0 then
    raise exception 'Impossibile aggiornare il limite: condizione giornaliera inattesa.';
  end if;

  execute v_definition;
end;
$migration$;

comment on function public.burn_collectible_duplicates(uuid,integer) is
  'Converts eligible duplicate cards to Aura: Non Dignitosa 2, Dignitosa 5, CMP 25, Profetica 100; max 60 individual duplicate cards burned per Europe/Rome day. Indegna, Omega and Forbidden remain protected.';
