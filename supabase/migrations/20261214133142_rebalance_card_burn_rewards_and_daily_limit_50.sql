-- Rebalance duplicate-card Aura rewards and raise the Rome-local daily
-- duplicate burn limit from 30 to 50. Profetica and protected rarities stay unchanged.

do $migration$
declare
  v_definition text;
  v_reward_old text := E'  v_reward := case v_rarity\n    when ''non-dignitosa'' then 2\n    when ''dignitosa'' then 20\n    when ''cmp'' then 50\n    when ''profetica'' then 100\n    else null end;';
  v_reward_new text := E'  v_reward := case v_rarity\n    when ''non-dignitosa'' then 2\n    when ''dignitosa'' then 5\n    when ''cmp'' then 25\n    when ''profetica'' then 100\n    else null end;';
begin
  select pg_catalog.pg_get_functiondef(
    'public.burn_collectible_duplicates(uuid,integer)'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, v_reward_new) = 0 then
    if pg_catalog.strpos(v_definition, v_reward_old) = 0 then
      raise exception 'Impossibile aggiornare le ricompense: struttura della funzione di bruciatura inattesa.';
    end if;
    v_definition := pg_catalog.replace(v_definition, v_reward_old, v_reward_new);
  end if;

  if pg_catalog.strpos(v_definition, 'v_burned_today + p_quantity > 30') > 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      'v_burned_today + p_quantity > 30',
      'v_burned_today + p_quantity > 50'
    );
    v_definition := pg_catalog.replace(
      v_definition,
      'Hai raggiunto il limite giornaliero di 30 carte bruciate.',
      'Hai raggiunto il limite giornaliero di 50 carte bruciate.'
    );
  elsif pg_catalog.strpos(v_definition, 'v_burned_today + p_quantity > 50') = 0 then
    raise exception 'Impossibile aggiornare il limite: condizione giornaliera inattesa.';
  end if;

  execute v_definition;
end;
$migration$;

comment on function public.burn_collectible_duplicates(uuid,integer) is
  'Converts eligible duplicate cards to Aura: Non Dignitosa 2, Dignitosa 5, CMP 25, Profetica 100; max 50 individual duplicate cards burned per Europe/Rome day. Indegna, Omega and Forbidden remain protected.';
