-- Persist answers by clue while preserving the original private 7x7 catalog.
alter table private.crossword_games
  add column if not exists user_answers jsonb not null default '{}'::jsonb;

create or replace function public.crossword_get_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game private.crossword_games%rowtype;
  v_puzzle private.crossword_puzzles%rowtype;
begin
  if v_user_id is null then
    raise exception 'Devi accedere.' using errcode = '42501';
  end if;

  select * into v_game
  from private.crossword_games g
  where g.id = p_game_id and g.user_id = v_user_id;

  if not found then
    raise exception 'Partita non trovata.' using errcode = '42501';
  end if;

  select * into v_puzzle
  from private.crossword_puzzles p
  where p.id = v_game.puzzle_id;

  return pg_catalog.jsonb_build_object(
    'id', v_game.id,
    'status', v_game.status,
    'puzzle_number', v_game.puzzle_id,
    'grid', coalesce(v_game.user_grid, pg_catalog.to_jsonb(v_puzzle.grid_mask)),
    'answers', coalesce(v_game.user_answers, '{}'::jsonb),
    'clues', (
      select coalesce(pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'number', e.value->'number',
          'direction', e.value->'direction',
          'row', e.value->'row',
          'col', e.value->'col',
          'length', e.value->'length',
          'clue', e.value->'clue'
        )
        order by (e.value->>'number')::integer,
          case when e.value->>'direction' = 'across' then 0 else 1 end
      ), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(v_puzzle.clues) e
    ),
    'created_at', v_game.created_at,
    'completed_at', v_game.completed_at
  );
end;
$function$;

create or replace function public.crossword_submit_clues(
  p_game_id uuid,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game private.crossword_games%rowtype;
  v_puzzle private.crossword_puzzles%rowtype;
  v_entry jsonb;
  v_key text;
  v_given text;
  v_expected text;
  v_char text;
  v_row integer;
  v_col integer;
  v_offset integer;
  v_current text;
  v_grid text[];
  v_incorrect jsonb := '[]'::jsonb;
  v_conflict boolean := false;
  v_submit_result jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per inviare le risposte.'
      using errcode = '42501';
  end if;
  if p_answers is null or pg_catalog.jsonb_typeof(p_answers) <> 'object' then
    raise exception 'Formato delle risposte non valido.';
  end if;

  select * into v_game
  from private.crossword_games g
  where g.id = p_game_id and g.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Partita non trovata.' using errcode = '42501';
  end if;

  if v_game.status = 'completed' then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'completed', true,
      'reward', 0,
      'message', 'Questa griglia risulta già completata.'
    );
  end if;

  select * into v_puzzle
  from private.crossword_puzzles p
  where p.id = v_game.puzzle_id;

  v_grid := v_puzzle.grid_mask;

  for v_entry in
    select value from pg_catalog.jsonb_array_elements(v_puzzle.clues)
  loop
    v_key := (v_entry->>'direction') || '-' || (v_entry->>'number');
    v_given := pg_catalog.upper(pg_catalog.regexp_replace(
      coalesce(p_answers ->> v_key, ''),
      '[^A-Z]', '', 'g'
    ));
    v_expected := pg_catalog.upper(v_entry->>'answer');

    if v_given <> v_expected then
      v_incorrect := v_incorrect || pg_catalog.jsonb_build_array(v_key);
    end if;

    v_row := (v_entry->>'row')::integer + 1;
    v_col := (v_entry->>'col')::integer + 1;

    for v_offset in 1..least(pg_catalog.length(v_given), pg_catalog.length(v_expected)) loop
      v_char := pg_catalog.substr(v_given, v_offset, 1);
      if v_entry->>'direction' = 'across' then
        v_current := pg_catalog.substr(v_grid[v_row], v_col + v_offset - 1, 1);
        if v_current = '.' or v_current = v_char then
          v_grid[v_row] :=
            pg_catalog.substr(v_grid[v_row], 1, v_col + v_offset - 2)
            || v_char
            || pg_catalog.substr(v_grid[v_row], v_col + v_offset);
        else
          v_conflict := true;
          if not (v_incorrect @> pg_catalog.jsonb_build_array(v_key)) then
            v_incorrect := v_incorrect || pg_catalog.jsonb_build_array(v_key);
          end if;
        end if;
      else
        v_current := pg_catalog.substr(v_grid[v_row + v_offset - 1], v_col, 1);
        if v_current = '.' or v_current = v_char then
          v_grid[v_row + v_offset - 1] :=
            pg_catalog.substr(v_grid[v_row + v_offset - 1], 1, v_col - 1)
            || v_char
            || pg_catalog.substr(v_grid[v_row + v_offset - 1], v_col + 1);
        else
          v_conflict := true;
          if not (v_incorrect @> pg_catalog.jsonb_build_array(v_key)) then
            v_incorrect := v_incorrect || pg_catalog.jsonb_build_array(v_key);
          end if;
        end if;
      end if;
    end loop;
  end loop;

  update private.crossword_games
  set user_answers = p_answers,
      user_grid = pg_catalog.to_jsonb(v_grid)
  where id = p_game_id;

  if pg_catalog.jsonb_array_length(v_incorrect) > 0 or v_conflict then
    return pg_catalog.jsonb_build_object(
      'ok', false,
      'completed', false,
      'incorrect_ids', v_incorrect,
      'grid', pg_catalog.to_jsonb(v_grid),
      'message', 'Ci sono ancora definizioni da correggere. Le risposte sono state salvate.'
    );
  end if;

  -- The existing atomic settlement checks the complete 7x7 solution and
  -- credits 100 Aura only once, while preserving the old transaction ledger.
  v_submit_result := public.crossword_submit_game(p_game_id, pg_catalog.to_jsonb(v_grid));

  if coalesce((v_submit_result->>'ok')::boolean, false)
     and coalesce((v_submit_result->>'reward')::integer, 0) = 100 then
    return pg_catalog.jsonb_build_object(
      'ok', true,
      'completed', true,
      'reward', 100,
      'grid', pg_catalog.to_jsonb(v_grid),
      'message', 'Complimenti! Hai completato la griglia e vinto 100 Aura.'
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', false,
    'completed', false,
    'incorrect_ids', pg_catalog.jsonb_build_array(),
    'grid', pg_catalog.to_jsonb(v_grid),
    'message', coalesce(v_submit_result->>'message', 'Non tutte le caselle sono corrette.')
  );
end;
$function$;

revoke all on function public.crossword_get_state(uuid) from public, anon, authenticated;
revoke all on function public.crossword_submit_clues(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.crossword_get_state(uuid) to authenticated;
grant execute on function public.crossword_submit_clues(uuid,jsonb) to authenticated;
