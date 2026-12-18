-- Bingo tickets may only use numbers from cards owned by the submitting player.
-- The global draw pool remains unchanged; each player receives a personal selectable subset.

do $migration$
declare
  v_def text;
  v_old text;
  v_new text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.get_bingo_state()'::pg_catalog.regprocedure
  ) into v_def;

  v_old := $old$    'number_pool', r.number_pool,$old$;
  v_new := $new$    'number_pool', r.number_pool,
    'my_available_numbers', coalesce(
      (
        select pg_catalog.jsonb_agg(c.public_number order by c.public_number)
        from public.user_collectible_cards uc
        join public.collectible_cards c on c.id = uc.card_id
        where uc.user_id = v_user_id
          and uc.quantity > 0
          and c.public_number between 1 and 90
          and exists (
            select 1
            from pg_catalog.jsonb_array_elements(r.number_pool) as pool(value)
            where (pool.value->>'number')::smallint = c.public_number
          )
      ),
      '[]'::jsonb
    ),$new$;

  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find Bingo state number pool field.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  execute v_def;

  select pg_catalog.pg_get_functiondef(
    'public.join_bingo_round(uuid,smallint[])'::pg_catalog.regprocedure
  ) into v_def;

  v_old := $old$  v_valid_count integer;$old$;
  v_new := $new$  v_valid_count integer;
  v_owned_count integer;$new$;
  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find Bingo join validation variable.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$  if v_valid_count <> 6 then
    raise exception 'Uno o più numeri scelti non appartengono al catalogo ammesso per questa estrazione.';
  end if;$old$;
  v_new := $new$  if v_valid_count <> 6 then
    raise exception 'Uno o più numeri scelti non appartengono al catalogo ammesso per questa estrazione.';
  end if;

  select pg_catalog.count(distinct c.public_number)::integer
    into v_owned_count
  from pg_catalog.unnest(p_numbers) as selected(number)
  join public.collectible_cards c
    on c.public_number = selected.number
  join public.user_collectible_cards uc
    on uc.card_id = c.id
   and uc.user_id = v_user_id
   and uc.quantity > 0;

  if v_owned_count <> 6 then
    raise exception 'Puoi scegliere soltanto numeri delle carte numerate che possiedi nel tuo album.';
  end if;$new$;

  if pg_catalog.strpos(v_def, v_old) = 0 then
    raise exception 'Could not find Bingo join number-pool validation block.';
  end if;
  v_def := pg_catalog.replace(v_def, v_old, v_new);
  execute v_def;
end;
$migration$;

comment on function public.get_bingo_state() is
  'Returns current Bingo state plus the authenticated player''s owned numbers eligible for the active round.';
comment on function public.join_bingo_round(uuid,smallint[]) is
  'Accepts six distinct numbers only when they are in the round pool and belong to the authenticated player.';
