-- Add an explicit abandon action for active crossword games.
alter table public.crossword_games
  add column if not exists abandoned_at timestamptz;

alter table public.crossword_games
  drop constraint if exists crossword_games_status_check;

alter table public.crossword_games
  add constraint crossword_games_status_check
  check (status = any (array['active'::text, 'completed'::text, 'abandoned'::text]));

alter table public.crossword_games
  drop constraint if exists crossword_games_completed_fields;

alter table public.crossword_games
  add constraint crossword_games_completed_fields check (
    (status = 'active' and completed_at is null and abandoned_at is null and reward_amount = 0)
    or (status = 'completed' and completed_at is not null and abandoned_at is null and reward_amount = 100)
    or (status = 'abandoned' and completed_at is null and abandoned_at is not null and reward_amount = 0)
  );

create or replace function public.crossword_submit_answers(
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
  v_game public.crossword_games%rowtype;
  v_puzzle public.crossword_puzzles%rowtype;
  v_entry jsonb;
  v_given text;
  v_expected text;
  v_incorrect jsonb := '[]'::jsonb;
  v_balance integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per inviare le risposte.'
      using errcode = '42501';
  end if;
  if p_answers is null or pg_catalog.jsonb_typeof(p_answers) <> 'object' then
    raise exception 'Formato delle risposte non valido.';
  end if;

  select * into v_game
  from public.crossword_games g
  where g.id = p_game_id and g.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Partita non trovata.' using errcode = '42501';
  end if;

  if v_game.status = 'completed' then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'completed', true, 'reward', 100,
      'message', 'Questa griglia risulta già completata.'
    );
  end if;

  if v_game.status <> 'active' then
    raise exception 'Questa partita è stata abbandonata e non può più essere completata.';
  end if;

  select * into v_puzzle
  from public.crossword_puzzles p
  where p.id = v_game.puzzle_id;

  update public.crossword_games
  set answers = p_answers
  where id = p_game_id and user_id = v_user_id;

  for v_entry in
    select value from pg_catalog.jsonb_array_elements(v_puzzle.clues)
  loop
    v_given := pg_catalog.upper(pg_catalog.regexp_replace(
      coalesce(p_answers ->> (v_entry ->> 'id'), ''),
      '[^A-Z]', '', 'g'
    ));
    v_expected := v_puzzle.answer_key ->> (v_entry ->> 'id');

    if v_given <> v_expected then
      v_incorrect := v_incorrect || pg_catalog.jsonb_build_array(v_entry ->> 'id');
    end if;
  end loop;

  if pg_catalog.jsonb_array_length(v_incorrect) > 0 then
    return pg_catalog.jsonb_build_object(
      'ok', false, 'completed', false,
      'incorrect_ids', v_incorrect,
      'message', 'Ci sono ancora alcune definizioni da correggere. Le risposte inserite sono state salvate.'
    );
  end if;

  -- The game row is locked above, so this reward can only be issued once.
  select w.balance into v_balance
  from public.bet_wallets w where w.user_id = v_user_id for update;
  if not found then
    raise exception 'Portafoglio Aura non trovato.';
  end if;

  update public.bet_wallets
  set balance = balance + 100, updated_at = pg_catalog.now()
  where user_id = v_user_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(v_user_id,100,'crossword_reward','Parole crociate: griglia completata.');

  update public.crossword_games
  set status = 'completed',
      reward_amount = 100,
      completed_at = pg_catalog.now()
  where id = p_game_id and status = 'active';

  if not found then
    raise exception 'La partita non è più attiva.';
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true, 'completed', true, 'reward', 100,
    'message', 'Complimenti! Hai completato la griglia e vinto 100 Aura.'
  );
end;
$function$;

create or replace function public.crossword_abandon_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game public.crossword_games%rowtype;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per abbandonare la partita.'
      using errcode = '42501';
  end if;

  select * into v_game
  from public.crossword_games g
  where g.id = p_game_id and g.user_id = v_user_id
  for update;

  if not found then
    raise exception 'Partita non trovata.' using errcode = '42501';
  end if;

  if v_game.status = 'completed' then
    raise exception 'Una partita completata non può essere abbandonata.';
  end if;

  if v_game.status = 'abandoned' then
    return pg_catalog.jsonb_build_object(
      'ok', true, 'already_abandoned', true,
      'message', 'Questa partita era già stata abbandonata.'
    );
  end if;

  update public.crossword_games
  set status = 'abandoned',
      abandoned_at = pg_catalog.now()
  where id = p_game_id
    and user_id = v_user_id
    and status = 'active';

  if not found then
    raise exception 'La partita non è più attiva.';
  end if;

  return pg_catalog.jsonb_build_object(
    'ok', true,
    'already_abandoned', false,
    'refunded', false,
    'reward', 0,
    'message', 'Partita abbandonata. I 5 Aura di ingresso non vengono rimborsati.'
  );
end;
$function$;

revoke all on function public.crossword_abandon_game(uuid) from public, anon, authenticated;
grant execute on function public.crossword_abandon_game(uuid) to authenticated;

revoke all on function public.crossword_submit_answers(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.crossword_submit_answers(uuid,jsonb) to authenticated;
