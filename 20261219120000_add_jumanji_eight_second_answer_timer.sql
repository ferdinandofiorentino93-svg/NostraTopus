-- Enforce an eight-second answer window for every JumanJi question and riddle.
CREATE OR REPLACE FUNCTION public.jumanji_get_state(p_game_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
        'created_at', tr.created_at,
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
$function$
;
CREATE OR REPLACE FUNCTION public.jumanji_answer(p_game_id uuid, p_selected_index smallint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 v_user_id uuid:=auth.uid(); v_game public.jumanji_games%rowtype; v_player public.jumanji_players%rowtype;
 v_turn public.jumanji_turns%rowtype; v_answer_index smallint; v_explanation text; v_correct boolean;
 v_actual integer:=0; v_degree_awarded boolean:=false; v_topic_title text; v_feedback jsonb; v_timed_out boolean:=false;
begin
 if v_user_id is null then raise exception 'Devi accedere per rispondere.'; end if;
 if p_selected_index not between 0 and 3 and p_selected_index <> -1 then raise exception 'Risposta non valida.'; end if;
 select * into v_game from public.jumanji_games where id=p_game_id for update;
 if not found or v_game.status<>'active' or v_game.current_turn_user_id<>v_user_id then raise exception 'Non puoi rispondere in questa partita.'; end if;
 select * into v_player from public.jumanji_players where game_id=p_game_id and user_id=v_user_id for update;
 select * into v_turn from public.jumanji_turns where game_id=p_game_id and user_id=v_user_id and status='pending'
  order by turn_no desc limit 1 for update;
 if not found then raise exception 'Non hai prove in sospeso.'; end if;
 v_timed_out := p_selected_index = -1 or v_turn.created_at <= pg_catalog.now() - interval '8 seconds';
 if p_selected_index = -1 and v_turn.created_at > pg_catalog.now() - interval '8 seconds' then raise exception 'Il tempo per rispondere non è ancora scaduto.'; end if;
 if v_turn.question_id is not null then
  select q.answer_index,q.explanation,t.title into v_answer_index,v_explanation,v_topic_title
   from public.challenge_questions q join public.challenge_topics t on t.id=q.topic_id
   where q.id=v_turn.question_id and q.topic_id=v_turn.topic_id;
 else
  select r.answer_index,r.explanation into v_answer_index,v_explanation from public.jumanji_riddles r
   where r.id=v_turn.riddle_id and r.active=true;
 end if;
 if v_answer_index is null then raise exception 'La domanda non è più disponibile.'; end if;
 v_correct:=not v_timed_out and p_selected_index=v_answer_index;
 if v_turn.question_id is not null then
  if v_correct and not (v_turn.topic_id=any(v_player.degree_topic_ids)) then
   update public.jumanji_players set degree_topic_ids=array_append(degree_topic_ids,v_turn.topic_id)
    where game_id=p_game_id and user_id=v_user_id; v_degree_awarded:=true;
  elsif not v_correct then v_actual:=private.jumanji_change_aura(v_user_id,-3,'JumanJi: risposta errata all''esame');
  end if;
  v_feedback:=pg_catalog.jsonb_build_object('type','degree','is_correct',v_correct,'degree_awarded',v_degree_awarded,
   'topic_title',v_topic_title,'aura_delta',v_actual,'correct_index',v_answer_index,'explanation',v_explanation,
   'message',case when v_timed_out then 'Tempo scaduto: perdi fino a 3 Aura.' when v_degree_awarded then 'Laurea conquistata!' when v_correct then 'Risposta corretta, ma avevi già questa laurea.' else 'Risposta errata: perdi fino a 3 Aura.' end);
  insert into public.jumanji_effects(game_id,turn_id,user_id,effect_key,effect_type,amount,metadata)
   values(p_game_id,v_turn.id,v_user_id,'answer',case when v_correct then 'degree_passed' else 'wrong_answer' end,
    case when v_degree_awarded then 1 else v_actual end,v_feedback) on conflict(turn_id,effect_key) do nothing;
 else
  if v_correct then v_actual:=private.jumanji_change_aura(v_user_id,10,'JumanJi: indovinello risolto');
  else v_actual:=private.jumanji_change_aura(v_user_id,-5,'JumanJi: indovinello fallito'); end if;
  v_feedback:=pg_catalog.jsonb_build_object('type','riddle','is_correct',v_correct,'aura_delta',v_actual,
   'correct_index',v_answer_index,'explanation',v_explanation,
   'message',case when v_timed_out then 'Tempo scaduto: perdi fino a 5 Aura.' when v_correct then 'Enigma risolto: guadagni 10 Aura.' else 'Enigma fallito: perdi fino a 5 Aura.' end);
  insert into public.jumanji_effects(game_id,turn_id,user_id,effect_key,effect_type,amount,metadata)
   values(p_game_id,v_turn.id,v_user_id,'answer',case when v_correct then 'riddle_reward' else 'riddle_penalty' end,v_actual,v_feedback)
   on conflict(turn_id,effect_key) do nothing;
 end if;
 update public.jumanji_turns set status='completed',is_correct=v_correct,result=v_feedback,completed_at=pg_catalog.now() where id=v_turn.id;
 perform private.jumanji_advance_turn(p_game_id,v_user_id);
 return pg_catalog.jsonb_build_object('feedback',v_feedback,'state',public.jumanji_get_state(p_game_id));
end;
$function$
;
revoke all on function public.jumanji_get_state(uuid) from public, anon, authenticated;
grant execute on function public.jumanji_get_state(uuid) to authenticated;
revoke all on function public.jumanji_answer(uuid,smallint) from public, anon, authenticated;
grant execute on function public.jumanji_answer(uuid,smallint) to authenticated;
