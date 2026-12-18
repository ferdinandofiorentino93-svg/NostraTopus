
-- Remove the overpowered "Ratto da collezione" ability from the game.
-- No player inventory, theft-effect log, or wheel gift currently references it.

do $migration$
declare
  v_definition text;
  v_updated_definition text;
begin
  if exists (
    select 1
    from public.user_abilities
    where ability_code = 'furto_collezione'
  ) then
    raise exception 'Impossibile rimuovere Ratto da collezione: esistono ancora strumenti assegnati agli utenti.';
  end if;

  if exists (
    select 1
    from public.ability_effect_log
    where ability_code = 'furto_collezione'
  ) then
    raise exception 'Impossibile rimuovere Ratto da collezione: esistono effetti storici associati.';
  end if;

  select pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  into v_definition;

  if pg_catalog.strpos(v_definition, 'furto_collezione') = 0 then
    raise exception 'Il ramo di attivazione di Ratto da collezione non è presente: verifica la funzione prima di procedere.';
  end if;

  v_updated_definition := pg_catalog.regexp_replace(
    v_definition,
    $pattern$  elsif v_item\.ability_code = 'furto_collezione' then.*?
  end if;

  raise exception$pattern$,
    $replacement$  end if;

  raise exception$replacement$,
    's'
  );

  if v_updated_definition = v_definition
     or pg_catalog.strpos(v_updated_definition, 'furto_collezione') > 0 then
    raise exception 'Non è stato possibile rimuovere in sicurezza il codice di attivazione di Ratto da collezione.';
  end if;

  execute v_updated_definition;
end;
$migration$;

drop function if exists private.get_collectible_theft_catalog(uuid);

delete from public.ability_catalog
where code = 'furto_collezione';

do $migration$
begin
  if exists (select 1 from public.ability_catalog where code = 'furto_collezione') then
    raise exception 'Ratto da collezione risulta ancora presente in Strumentopoli.';
  end if;
end;
$migration$;
