-- Reduce Omega pull rate to 0.05%.
-- Reallocate the released 0.20 percentage points to Non Dignitosa,
-- leaving all other rarity probabilities and Forbidden's global one-copy rule unchanged.

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
  v_pairs text[][] := array[
    array['v_roll < 0.250005', 'v_roll < 0.050005'],
    array['v_roll < 0.750005', 'v_roll < 0.550005'],
    array['v_roll < 6.125005', 'v_roll < 5.925005'],
    array['v_roll < 22.750005', 'v_roll < 22.550005']
  ];
  v_pair text[];
begin
  select pg_catalog.pg_get_functiondef(
    'public.draw_collectible_card_by_pull_rate(boolean)'::pg_catalog.regprocedure
  ) into v_def;

  foreach v_pair slice 1 in array v_pairs loop
    v_old := v_pair[1];
    v_new := v_pair[2];

    if pg_catalog.strpos(v_def, v_old) = 0 then
      raise exception 'Expected pull-rate threshold not found: %', v_old;
    end if;

    v_def := pg_catalog.replace(v_def, v_old, v_new);
  end loop;

  execute v_def;
end;
$migration$;
