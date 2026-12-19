-- Allow a participant to resign from an active JumanJi game without blocking the remaining players.
alter table public.jumanji_players
  add column if not exists status text not null default 'active';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.jumanji_players'::regclass
      and conname = 'jumanji_players_status_check'
  ) then
    alter table public.jumanji_players
      add constraint jumanji_players_status_check
      check (status in ('active', 'resigned'));
  end if;
end;
$$;

create or replace function private.jumanji_advance_turn(p_game_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_player public.jumanji_players%rowtype;
  v_next_user uuid;
begin
  select *
    into v_player
  from public.jumanji_players
  where game_id = p_game_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Giocatore JumanJi non trovato.';
  end if;

  if v_player.status = 'active'
     and cardinality(v_player.degree_topic_ids) >= 6 then
    update public.jumanji_games
    set status = 'completed',
        winner_user_id = p_user_id,
        current_turn_user_id = null,
        completed_at = pg_catalog.now()
    where id = p_game_id;

    return pg_catalog.jsonb_build_object(
      'completed', true,
      'winner_user_id', p_user_id
    );
  end if;

  select p.user_id
    into v_next_user
  from public.jumanji_players p
  where p.game_id = p_game_id
    and p.status = 'active'
    and p.seat > v_player.seat
  order by p.seat
  limit 1;

  if v_next_user is null then
    select p.user_id
      into v_next_user
    from public.jumanji_players p
    where p.game_id = p_game_id
      and p.status = 'active'
    order by p.seat
    limit 1;
  end if;

  if v_next_user is null then
    update public.jumanji_games
    set status = 'cancelled',
        winner_user_id = null,
        current_turn_user_id = null,
        completed_at = pg_catalog.now()
    where id = p_game_id;

    return pg_catalog.jsonb_build_object('completed', true, 'cancelled', true);
  end if;

  update public.jumanji_games
  set current_turn_user_id = v_next_user
  where id = p_game_id;

  return pg_catalog.jsonb_build_object(
    'completed', false,
    'next_user_id', v_next_user
  );
end;
$function$;

create or replace function public.jumanji_get_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game public.jumanji_games%rowtype;
begin
  if v_user_id is null then
    raise exception 'Devi accedere a JumanJi.';
  end if;

  select *
    into v_game
  from public.jumanji_games
  where id = p_game_id;

  if not found then
    raise exception 'Partita JumanJi non trovata.';
  end if;

  if not exists (
    select 1
    from public.jumanji_players p
    where p.game_id = p_game_id
      and p.user_id = v_user_id
  ) then
    raise exception 'Non partecipi a questa partita.' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'game', pg_catalog.jsonb_build_object(
      'id', v_game.id,
      'status', v_game.status,
      'created_by', v_game.created_by,
      'max_players', v_game.max_players,
      'current_turn_user_id', v_game.current_turn_user_id,
      'turn_no', v_game.turn_no,
      'winner_user_id', v_game.winner_user_id,
      'created_at', v_game.created_at,
      'started_at', v_game.started_at,
      'completed_at', v_game.completed_at
    ),
    'players', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'user_id', p.user_id,
          'username', p.username,
          'seat', p.seat,
          'status', p.status,
          'position', p.board_position,
          'steps_total', p.steps_total,
          'degrees', coalesce((
            select pg_catalog.jsonb_agg(
              pg_catalog.jsonb_build_object('id', t.id, 'title', t.title)
              order by t.title
            )
            from public.challenge_topics t
            where t.id = any(p.degree_topic_ids)
          ), '[]'::jsonb),
          'degree_count', cardinality(p.degree_topic_ids),
          'sbugbata_shield_until', p.sbugbata_shield_until,
          'smarmellata_shield_until', p.smarmellata_shield_until,
          'is_current_turn', p.user_id = v_game.current_turn_user_id
        )
        order by p.seat
      )
      from public.jumanji_players p
      where p.game_id = p_game_id
    ), '[]'::jsonb),
    'board', coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'index', b.space_index,
          'type', b.space_type,
          'title', b.title,
          'description', b.description
        )
        order by b.space_index
      )
      from public.jumanji_board_spaces b
      where b.active
    ), '[]'::jsonb),
    'pending', (
      select pg_catalog.jsonb_build_object(
        'turn_id', tr.id,
        'turn_no', tr.turn_no,
        'space_index', tr.space_index,
        'space_type', tr.space_type,
        'topic_id', tr.topic_id,
        'topic_title', ct.title,
        'question_id', tr.question_id,
        'prompt', coalesce(cq.prompt, rd.riddle_text),
        'options', coalesce(cq.options, rd.options),
        'difficulty', coalesce(cq.difficulty, rd.difficulty)
      )
      from public.jumanji_turns tr
      left join public.challenge_questions cq on cq.id = tr.question_id
      left join public.challenge_topics ct on ct.id = tr.topic_id
      left join public.jumanji_riddles rd on rd.id = tr.riddle_id
      where tr.game_id = p_game_id
        and tr.user_id = v_game.current_turn_user_id
        and tr.status = 'pending'
      order by tr.turn_no desc
      limit 1
    ),
    'my_user_id', v_user_id
  );
end;
$function$;

create or replace function public.jumanji_get_my_games()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Devi accedere a JumanJi.';
  end if;

  return coalesce((
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', g.id,
        'status', g.status,
        'created_by', g.created_by,
        'creator_name', coalesce(creator.username, creator.display_name, 'Topolone'),
        'max_players', g.max_players,
        'player_count', (
          select count(*)
          from public.jumanji_players jp2
          where jp2.game_id = g.id
            and jp2.status = 'active'
        ),
        'current_turn_user_id', g.current_turn_user_id,
        'turn_no', g.turn_no,
        'winner_user_id', g.winner_user_id,
        'is_creator', g.created_by = v_user_id,
        'my_seat', mine.seat,
        'my_player_status', mine.status,
        'created_at', g.created_at,
        'completed_at', g.completed_at
      )
      order by
        case g.status when 'active' then 0 when 'lobby' then 1 else 2 end,
        g.created_at desc
    )
    from public.jumanji_games g
    join public.jumanji_players mine
      on mine.game_id = g.id
     and mine.user_id = v_user_id
    join public.profiles creator
      on creator.id = g.created_by
    where g.status in ('lobby', 'active')
       or (g.status in ('completed', 'cancelled')
           and g.completed_at > pg_catalog.now() - interval '2 days')
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.jumanji_resign(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game public.jumanji_games%rowtype;
  v_player public.jumanji_players%rowtype;
  v_remaining_count integer := 0;
  v_last_player uuid;
  v_message text;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per abbandonare JumanJi.';
  end if;

  select *
    into v_game
  from public.jumanji_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'active' then
    raise exception 'Non c’è una partita JumanJi attiva da abbandonare.';
  end if;

  select *
    into v_player
  from public.jumanji_players
  where game_id = p_game_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Non partecipi a questa spedizione.';
  end if;

  if v_player.status = 'resigned' then
    raise exception 'Ti sei già ritirato da questa spedizione.';
  end if;

  update public.jumanji_players
  set status = 'resigned'
  where game_id = p_game_id
    and user_id = v_user_id;

  update public.jumanji_turns
  set status = 'completed',
      result = pg_catalog.jsonb_build_object(
        'resigned', true,
        'message', v_player.username || ' si è ritirato dalla spedizione.'
      ),
      completed_at = pg_catalog.now()
  where game_id = p_game_id
    and user_id = v_user_id
    and status = 'pending';

  select count(*), (pg_catalog.array_agg(user_id order by seat))[1]
    into v_remaining_count, v_last_player
  from public.jumanji_players
  where game_id = p_game_id
    and status = 'active';

  if v_remaining_count = 0 then
    update public.jumanji_games
    set status = 'cancelled',
        winner_user_id = null,
        current_turn_user_id = null,
        completed_at = pg_catalog.now()
    where id = p_game_id;

    v_message := v_player.username ||
      ' si è ritirato. La spedizione è stata interrotta perché non restano partecipanti attivi.';
  elsif v_remaining_count = 1 then
    update public.jumanji_games
    set status = 'completed',
        winner_user_id = v_last_player,
        current_turn_user_id = null,
        completed_at = pg_catalog.now()
    where id = p_game_id;

    select username into v_message
    from public.jumanji_players
    where game_id = p_game_id
      and user_id = v_last_player;

    v_message := v_player.username || ' si è ritirato. ' ||
      v_message || ' vince la spedizione per ritiro degli avversari.';
  else
    if v_game.current_turn_user_id = v_user_id then
      perform private.jumanji_advance_turn(p_game_id, v_user_id);
    end if;

    v_message := v_player.username ||
      ' si è ritirato dalla spedizione. Gli altri partecipanti continuano a giocare.';
  end if;

  return pg_catalog.jsonb_build_object(
    'message', v_message,
    'completed', v_remaining_count <= 1,
    'state', public.jumanji_get_state(p_game_id)
  );
end;
$function$;

revoke all on function public.jumanji_resign(uuid) from public, anon;
grant execute on function public.jumanji_resign(uuid) to authenticated;
