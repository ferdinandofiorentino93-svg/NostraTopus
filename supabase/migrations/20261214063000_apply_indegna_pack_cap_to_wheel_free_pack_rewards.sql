-- Apply the same one-Indegna-per-pack guarantee to five-card free-pack prizes
-- awarded by the Wheel.

do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.spin_wheel(uuid)'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_indegna_drawn') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_card_id uuid;',
      '  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;'
    );
    v_definition := pg_catalog.replace(
      v_definition,
      '      v_card_id := public.draw_collectible_card_by_pull_rate(true);',
      '      v_card_id := public.draw_collectible_card_by_pull_rate(true, not v_indegna_drawn);
      select c.rarity_key into v_card_rarity
      from public.collectible_cards c
      where c.id = v_card_id;
      if v_card_rarity = ''indegna'' then
        v_indegna_drawn := true;
      end if;'
    );

    if pg_catalog.strpos(v_definition, 'draw_collectible_card_by_pull_rate(true, not v_indegna_drawn)') = 0 then
      raise exception 'Impossibile aggiornare il pacchetto premio della Ruota: schema inatteso.';
    end if;

    execute v_definition;
  end if;
end;
$migration$;
