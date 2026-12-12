create or replace function public.get_active_challenge_run()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_run public.challenge_runs%rowtype;
  v_questions jsonb;
  v_duel_status text;
begin
  if auth.uid() is null then raise exception 'Devi accedere alla modalità Sfida.'; end if;
  select * into v_run
  from public.challenge_runs
  where user_id=auth.uid() and status='active'
  order by started_at desc
  limit 1;
  if not found then return null; end if;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_run.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

  if v_run.duel_id is not null then
    select status into v_duel_status from public.challenge_duels where id=v_run.duel_id;
  end if;

  return jsonb_build_object(
    'run_id',v_run.id,'duel_id',v_run.duel_id,
    'mode',case when v_run.mode='solo' then 'solo' else 'duel' end,
    'run_mode',v_run.mode,
    'topic_title',(select title from public.challenge_topics where id=v_run.topic_id),
    'started_at',v_run.started_at,'ends_at',v_run.ends_at,
    'answered_count',v_run.answered_count,'score',v_run.score,
    'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
    'duel_status',v_duel_status,'questions',v_questions
  );
end;
$function$;
grant execute on function public.get_active_challenge_run() to authenticated;