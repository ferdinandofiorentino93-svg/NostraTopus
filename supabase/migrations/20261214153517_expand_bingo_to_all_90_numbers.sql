-- Make the complete numbered catalog (1-90) available to every Bingo player.
-- The established rarity weights are intentionally unchanged.
DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- Return the full set of numbers in the client state, not just cards owned
  -- by the currently authenticated player.
  v_def := pg_catalog.pg_get_functiondef('public.get_bingo_state()'::pg_catalog.regprocedure);

  v_old := $old$    'my_available_numbers', coalesce(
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
    ),$old$;

  v_new := $new$    'my_available_numbers', coalesce(
      (
        select pg_catalog.jsonb_agg(
          (pool.value->>'number')::smallint
          order by (pool.value->>'number')::smallint
        )
        from pg_catalog.jsonb_array_elements(r.number_pool) as pool(value)
      ),
      '[]'::jsonb
    ),$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile aggiornare l''elenco dei numeri del Bingo.';
  END IF;
  EXECUTE pg_catalog.replace(v_def, v_old, v_new);

  -- Remove the requirement that the player own all six corresponding cards.
  v_def := pg_catalog.pg_get_functiondef(
    'public.join_bingo_round(uuid,smallint[])'::pg_catalog.regprocedure
  );

  v_old := $old$  select pg_catalog.count(distinct c.public_number)::integer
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
  end if;

$old$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile rimuovere il controllo di possesso delle carte.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, '');
  v_def := pg_catalog.replace(v_def, '  v_owned_count integer;' || pg_catalog.chr(10), '');
  EXECUTE v_def;

  -- New rounds can only be opened when all 90 distinct numbers are present.
  v_def := pg_catalog.pg_get_functiondef(
    'public.admin_create_bingo_round(text,timestamp with time zone,integer)'::pg_catalog.regprocedure
  );

  v_old := $old$  v_number_pool := private.build_bingo_number_pool();
  if jsonb_array_length(v_number_pool) < 6 then
    raise exception 'Servono almeno sei carte numerate tra Omega, Profetica, CMP, Dignitosa e Non Dignitosa.';
  end if;$old$;

  v_new := $new$  v_number_pool := private.build_bingo_number_pool();
  if jsonb_array_length(v_number_pool) <> 90
     or (
       select count(distinct (pool.value->>'number')::integer)
       from pg_catalog.jsonb_array_elements(v_number_pool) as pool(value)
     ) <> 90
     or (
       select min((pool.value->>'number')::integer)
       from pg_catalog.jsonb_array_elements(v_number_pool) as pool(value)
     ) <> 1
     or (
       select max((pool.value->>'number')::integer)
       from pg_catalog.jsonb_array_elements(v_number_pool) as pool(value)
     ) <> 90 then
    raise exception 'Il Bingo richiede tutti i 90 numeri distinti, da 1 a 90. Numeri attualmente disponibili: %.',
      pg_catalog.jsonb_array_length(v_number_pool);
  end if;$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0 THEN
    RAISE EXCEPTION 'Non è stato possibile aggiornare il controllo del catalogo completo.';
  END IF;
  EXECUTE pg_catalog.replace(v_def, v_old, v_new);
END;
$migration$;

-- Refresh the already-open round so the 15 numbers added after its creation
-- immediately become playable and eligible for the weighted draw.
DO $refresh$
DECLARE
  v_pool jsonb := private.build_bingo_number_pool();
BEGIN
  IF pg_catalog.jsonb_array_length(v_pool) <> 90 THEN
    RAISE EXCEPTION 'Il catalogo attuale non contiene tutti i 90 numeri.';
  END IF;

  UPDATE public.bingo_rounds
  SET number_pool = v_pool
  WHERE status = 'open';
END;
$refresh$;

COMMENT ON FUNCTION private.build_bingo_number_pool() IS
  'Includes all numbered cards from 1 to 90 and applies the established rarity weights: Omega 49.95%, Profetica 24.975%, CMP 14.985%, Dignitosa 9.99%, Non Dignitosa 0.10%. Each number receives its rarity weight divided by the number of cards in that rarity.';

COMMENT ON FUNCTION private.draw_bingo_numbers(jsonb) IS
  'Draws six distinct numbers without replacement from the full weighted 1-90 Bingo pool.';

COMMENT ON FUNCTION public.join_bingo_round(uuid,smallint[]) IS
  'Accepts six distinct numbers from the full 1-90 round pool, regardless of card ownership.';
