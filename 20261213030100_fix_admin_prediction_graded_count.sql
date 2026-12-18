-- Fix the processed-answer counter in the admin prediction settlement RPC.

create or replace function public.admin_close_prediction(
  p_question_id uuid,
  p_correct_answer text,
  p_awards jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_question public.questions%rowtype;
  v_pending_count integer := 0;
  v_award_count integer := 0;
  v_distinct_award_count integer := 0;
  v_graded_count integer := 0;
  v_award record;
begin
  if auth.uid() is null or not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Solo un amministratore può chiudere una previsione.';
  end if;

  select * into v_question
  from public.questions
  where id = p_question_id
  for update;

  if not found then
    raise exception 'Previsione non trovata.';
  end if;
  if v_question.published is not true then
    raise exception 'Puoi correggere soltanto una previsione pubblicata.';
  end if;
  if exists (
    select 1 from public.question_solutions
    where question_id = p_question_id
  ) then
    raise exception 'Questa previsione è già stata chiusa.';
  end if;
  if nullif(trim(p_correct_answer), '') is null then
    raise exception 'Inserisci il risultato corretto prima di chiudere la previsione.';
  end if;

  if v_question.question_type = 'choice' then
    if not coalesce(v_question.options @> to_jsonb(trim(p_correct_answer)), false) then
      raise exception 'Il risultato selezionato non è tra le opzioni della previsione.';
    end if;
    if p_awards is null or jsonb_typeof(p_awards) <> 'array'
       or jsonb_array_length(p_awards) <> 0 then
      raise exception 'Per le previsioni a scelta multipla i punti vengono assegnati automaticamente.';
    end if;

    insert into public.question_solutions(question_id, correct_answer, updated_at)
    values (p_question_id, to_jsonb(trim(p_correct_answer)), now());

    perform public.grade_question(p_question_id);

    select count(*) into v_graded_count
    from public.answers
    where question_id = p_question_id
      and graded_at is not null;

  elsif v_question.question_type = 'open' then
    if p_awards is null or jsonb_typeof(p_awards) <> 'array' then
      raise exception 'I punteggi manuali devono essere inviati come elenco.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_awards) a(value)
      where jsonb_typeof(a.value) <> 'object'
         or coalesce(a.value->>'answer_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         or coalesce(a.value->>'points', '') !~ '^-?[0-9]+$'
    ) then
      raise exception 'Una o più valutazioni non sono valide.';
    end if;

    select count(*) into v_pending_count
    from public.answers
    where question_id = p_question_id
      and graded_at is null;

    select count(*), count(distinct a.value->>'answer_id')
      into v_award_count, v_distinct_award_count
    from jsonb_array_elements(p_awards) a(value);

    if v_award_count <> v_distinct_award_count then
      raise exception 'Hai inserito la stessa risposta più di una volta.';
    end if;
    if v_award_count <> v_pending_count then
      raise exception 'Assegna un punteggio a tutte le risposte ancora da correggere.';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_awards) a(value)
      left join public.answers answer_row
        on answer_row.id = (a.value->>'answer_id')::uuid
       and answer_row.question_id = p_question_id
       and answer_row.graded_at is null
       and answer_row.answer_text is not null
      where answer_row.id is null
    ) then
      raise exception 'Una o più risposte non appartengono a questa previsione o sono già state corrette.';
    end if;

    insert into public.question_solutions(question_id, correct_answer, updated_at)
    values (p_question_id, to_jsonb(trim(p_correct_answer)), now());

    for v_award in
      select
        (a.value->>'answer_id')::uuid as answer_id,
        (a.value->>'points')::integer as points
      from jsonb_array_elements(p_awards) a(value)
    loop
      perform public.grade_open_answer(v_award.answer_id, v_award.points);
      v_graded_count := v_graded_count + 1;
    end loop;

  else
    raise exception 'Tipo di previsione non supportato.';
  end if;

  update public.questions
  set closes_at = case
        when closes_at is null or closes_at > now() then now()
        else closes_at
      end,
      updated_at = now()
  where id = p_question_id;

  return jsonb_build_object(
    'question_id', p_question_id,
    'graded_answers', v_graded_count,
    'question_type', v_question.question_type
  );
end;
$function$;

revoke all on function public.admin_close_prediction(uuid, text, jsonb) from public, anon;
grant execute on function public.admin_close_prediction(uuid, text, jsonb) to authenticated;
