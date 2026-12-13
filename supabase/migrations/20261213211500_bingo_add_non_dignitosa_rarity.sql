-- Add Non Dignitosa cards to Bingo with an intentionally tiny 0.10% category weight.
-- Existing entries, ticket costs, prize distribution and rollover balances remain untouched.
create or replace function private.build_bingo_number_pool()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  with rarity_weights(rarity_key, category_weight) as (
    values
      ('omega'::text, 49.95::numeric),
      ('profetica'::text, 24.975::numeric),
      ('cmp'::text, 14.985::numeric),
      ('dignitosa'::text, 9.99::numeric),
      ('non-dignitosa'::text, 0.10::numeric)
  ),
  eligible as (
    select
      c.public_number,
      c.rarity_key,
      w.category_weight,
      count(*) over (partition by c.rarity_key) as rarity_count
    from public.collectible_cards c
    join rarity_weights w on w.rarity_key = c.rarity_key
    where c.public_number between 1 and 90
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'number', public_number,
        'rarity_key', rarity_key,
        'weight', category_weight / rarity_count
      )
      order by public_number
    ),
    '[]'::jsonb
  )
  from eligible;
$function$;

comment on function private.build_bingo_number_pool() is
  'Builds the Bingo number pool with Non Dignitosa at 0.10% total weight and existing rarities proportionally adjusted.';

-- Apply the updated pool to any currently open round. This only changes the
-- draw pool and weights; it does not touch entries, selected numbers, stakes,
-- prize distribution, carryover or wallet balances.
update public.bingo_rounds
set number_pool = private.build_bingo_number_pool()
where status = 'open';

-- Keep the administrator validation message aligned with the expanded pool.
do $migration$
declare
  v_def text;
  v_old text := 'Servono almeno sei carte numerate tra Omega, Profetica, CMP e Dignitosa.';
  v_new text := 'Servono almeno sei carte numerate tra Omega, Profetica, CMP, Dignitosa e Non Dignitosa.';
begin
  select pg_catalog.pg_get_functiondef(
    'public.admin_create_bingo_round(text,timestamp with time zone,integer)'::pg_catalog.regprocedure
  ) into v_def;

  if pg_catalog.strpos(v_def, v_old) > 0 then
    v_def := pg_catalog.replace(v_def, v_old, v_new);
    execute v_def;
  end if;
end;
$migration$;
