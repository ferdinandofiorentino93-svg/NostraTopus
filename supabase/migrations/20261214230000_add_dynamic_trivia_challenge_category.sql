
-- Trivia is a virtual category backed by a real topic row. Its question pool is
-- computed from every other active topic at runtime, so future uploads join it
-- automatically without editing this migration or maintaining a second bank.
insert into public.challenge_topics (slug, title, description, active)
values (
  'trivia',
  'Trivia',
  'Un mix casuale di 100 domande estratte da tutte le categorie attive della Sfida. Ogni nuova categoria attiva entra automaticamente nel sorteggio.',
  true
)
on conflict (slug) do update
set title = excluded.title,
    description = excluded.description,
    active = true;

create or replace function public.get_challenge_lobby()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_topics jsonb;
  v_duels jsonb;
  v_today_solo_count integer := 0;
  v_paid_opponent_ids jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere alla modalità Sfida.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,
    'slug',t.slug,
    'title',t.title,
    'description',t.description,
    'question_count',case
      when t.slug='trivia' then (
        select count(*)
        from public.challenge_questions q
        join public.challenge_topics source_topic on source_topic.id=q.topic_id
        where source_topic.active=true
          and source_topic.slug<>'trivia'
      )
      else (select count(*) from public.challenge_questions q where q.topic_id=t.id)
    end,
    'is_mixed',(t.slug='trivia'),
    'over_40_unlocked',(threshold.threshold_started_at is not null),
    'post_40_solo_runs_used',coalesce(extra.extra_runs_used,0),
    'post_40_solo_runs_remaining',case
      when threshold.threshold_started_at is null then null
      else greatest(0,3-coalesce(extra.extra_runs_used,0))
    end,
    'post_40_solo_runs_exhausted',(
      threshold.threshold_started_at is not null
      and coalesce(extra.extra_runs_used,0)>=3
    )
  ) order by (t.slug='trivia') desc,t.created_at desc),'[]'::jsonb)
  into v_topics
  from public.challenge_topics t
  left join lateral (
    select min(r.started_at) as threshold_started_at
    from public.challenge_runs r
    where r.user_id=v_user_id
      and r.topic_id=t.id
      and r.mode='solo'
      and r.status='finished'
      and r.score>40
  ) threshold on true
  left join lateral (
    select count(*)::integer as extra_runs_used
    from public.challenge_runs r
    where r.user_id=v_user_id
      and r.topic_id=t.id
      and r.mode='solo'
      and threshold.threshold_started_at is not null
      and r.started_at>threshold.threshold_started_at
  ) extra on true
  where t.active=true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',d.id,'topic_id',d.topic_id,'topic_title',t.title,
    'challenger_user_id',d.challenger_user_id,
    'challenger_name',pc.username,
    'opponent_user_id',d.opponent_user_id,
    'opponent_name',po.username,
    'challenger_score',d.challenger_score,
    'opponent_score',d.opponent_score,
    'winner_user_id',d.winner_user_id,
    'prize_points',d.prize_points,'status',d.status,
    'created_at',d.created_at,'completed_at',d.completed_at,
    'is_incoming',(d.opponent_user_id=v_user_id)
  ) order by d.created_at desc),'[]'::jsonb)
  into v_duels
  from public.challenge_duels d
  join public.challenge_topics t on t.id=d.topic_id
  join public.profiles pc on pc.id=d.challenger_user_id
  join public.profiles po on po.id=d.opponent_user_id
  where d.challenger_user_id=v_user_id or d.opponent_user_id=v_user_id;

  select count(*) into v_today_solo_count
  from public.challenge_runs
  where user_id=v_user_id
    and mode='solo'
    and (started_at at time zone 'Europe/Rome')::date =
        (now() at time zone 'Europe/Rome')::date;

  select coalesce(jsonb_agg(to_jsonb(paid.opponent_id)),'[]'::jsonb)
  into v_paid_opponent_ids
  from (
    select distinct
      case when d.challenger_user_id=v_user_id
        then d.opponent_user_id else d.challenger_user_id end as opponent_id
    from public.challenge_duels d
    where (d.challenger_user_id=v_user_id or d.opponent_user_id=v_user_id)
      and d.prize_points=30
      and d.status<>'declined'
      and (d.created_at at time zone 'Europe/Rome')::date =
          (now() at time zone 'Europe/Rome')::date
  ) paid;

  return jsonb_build_object(
    'topics',v_topics,
    'duels',v_duels,
    'daily_solo_runs',v_today_solo_count,
    'daily_solo_limit',3,
    'paid_duel_opponent_ids_today',v_paid_opponent_ids
  );
end;
$function$;

create or replace function public.start_challenge_run(
  p_topic_id uuid,
  p_mode text,
  p_opponent_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_order uuid[];
  v_run_id uuid;
  v_duel_id uuid;
  v_ends_at timestamptz := now() + interval '90 seconds';
  v_questions jsonb;
  v_topic public.challenge_topics%rowtype;
  v_daily_solo_count integer := 0;
  v_threshold_started_at timestamptz;
  v_post_40_attempts_used integer := 0;
  v_scoring_mode text := 'standard';
  v_prize_points integer := 30;
  v_pair_key text;
  v_macumba_applied boolean := false;
  v_points_correct integer;
  v_points_wrong integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per iniziare una Sfida.';
  end if;
  if p_mode not in ('solo','duel') then
    raise exception 'Modalità di gioco non valida.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':challenge-start', 0));

  if exists (
    select 1 from public.challenge_runs
    where user_id=v_user_id and status='active'
  ) then
    raise exception 'Hai già una partita in corso. Termina quella partita prima di iniziarne un’altra.';
  end if;

  select * into v_topic
  from public.challenge_topics
  where id=p_topic_id and active=true;
  if not found then
    raise exception 'Questo argomento non è disponibile.';
  end if;

  if v_topic.slug='trivia' then
    -- Every active topic except Trivia itself contributes to the same pool.
    -- The newest uploads become eligible immediately because this is queried
    -- when each run starts, rather than when Trivia is first created.
    select array_agg(pool.question_id order by pool.random_rank)
    into v_order
    from (
      select q.id as question_id, random() as random_rank
      from public.challenge_questions q
      join public.challenge_topics source_topic on source_topic.id=q.topic_id
      where source_topic.active=true
        and source_topic.slug<>'trivia'
      order by random_rank
      limit 100
    ) pool;
  else
    select array_agg(id order by random()) into v_order
    from public.challenge_questions
    where topic_id=p_topic_id;
  end if;

  if coalesce(cardinality(v_order),0) <> 100 then
    raise exception 'Questo argomento non contiene ancora 100 domande complete. Per Trivia servono almeno 100 domande complessive nelle altre categorie attive.';
  end if;

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  if p_mode='solo' then
    select count(*) into v_daily_solo_count
    from public.challenge_runs
    where user_id=v_user_id
      and mode='solo'
      and (started_at at time zone 'Europe/Rome')::date =
          (now() at time zone 'Europe/Rome')::date;

    if v_daily_solo_count >= 3 then
      raise exception 'Hai già completato il limite di 3 prove personali per oggi. Potrai giocare di nuovo domani.';
    end if;

    select min(started_at) into v_threshold_started_at
    from public.challenge_runs
    where user_id=v_user_id
      and topic_id=p_topic_id
      and mode='solo'
      and status='finished'
      and score>40;

    if v_threshold_started_at is not null then
      select count(*) into v_post_40_attempts_used
      from public.challenge_runs
      where user_id=v_user_id
        and topic_id=p_topic_id
        and mode='solo'
        and started_at>v_threshold_started_at;

      if v_post_40_attempts_used >= 3 then
        raise exception 'Hai superato i 40 punti in questo argomento e hai già utilizzato le 3 prove individuali aggiuntive disponibili.';
      end if;

      v_scoring_mode := 'post_40';
    end if;
  else
    if p_opponent_user_id is null or p_opponent_user_id=v_user_id then
      raise exception 'Scegli un altro Topolone da sfidare.';
    end if;
    if not exists (select 1 from public.profiles where id=p_opponent_user_id) then
      raise exception 'Il Topolone selezionato non esiste.';
    end if;
    if not exists (select 1 from public.bet_wallets where user_id=p_opponent_user_id) then
      raise exception 'Il portafoglio del destinatario non è disponibile.';
    end if;

    v_pair_key := least(v_user_id::text, p_opponent_user_id::text)
                  || ':' ||
                  greatest(v_user_id::text, p_opponent_user_id::text);
    perform pg_advisory_xact_lock(hashtextextended(v_pair_key || ':challenge-reward', 0));

    if exists (
      select 1
      from public.challenge_duels d
      where (
          (d.challenger_user_id=v_user_id and d.opponent_user_id=p_opponent_user_id)
          or
          (d.challenger_user_id=p_opponent_user_id and d.opponent_user_id=v_user_id)
        )
        and d.prize_points=30
        and d.status <> 'declined'
        and (d.created_at at time zone 'Europe/Rome')::date =
            (now() at time zone 'Europe/Rome')::date
    ) then
      v_prize_points := 0;
    end if;

    insert into public.challenge_duels(
      topic_id,challenger_user_id,opponent_user_id,question_order,prize_points
    )
    values (p_topic_id,v_user_id,p_opponent_user_id,v_order,v_prize_points)
    returning id into v_duel_id;
  end if;

  v_points_correct := case when v_scoring_mode='post_40' then 1 else 2 end;
  v_points_wrong := case when v_scoring_mode='post_40' then -2 else -1 end;
  if v_macumba_applied then
    v_points_correct := greatest(v_points_correct - 1, 0);
    v_points_wrong := v_points_wrong - 1;
  end if;

  insert into public.challenge_runs(
    topic_id,user_id,duel_id,mode,question_order,ends_at,scoring_mode,macumba_applied
  )
  values (
    p_topic_id,v_user_id,v_duel_id,
    case when p_mode='solo' then 'solo' else 'duel_challenger' end,
    v_order,v_ends_at,v_scoring_mode,v_macumba_applied
  )
  returning id into v_run_id;

  if v_duel_id is not null then
    update public.challenge_duels
    set challenger_run_id=v_run_id
    where id=v_duel_id;
  end if;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality,
    'category_title',source_topic.title
  ) order by s.ordinality)
  into v_questions
  from unnest(v_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id
  join public.challenge_topics source_topic on source_topic.id=q.topic_id;

  return jsonb_build_object(
    'run_id',v_run_id,'duel_id',v_duel_id,'mode',p_mode,
    'prize_points',case when p_mode='duel' then v_prize_points else 0 end,
    'topic_title',v_topic.title,'started_at',now(),'ends_at',v_ends_at,
    'scoring_mode',v_scoring_mode,
    'points_correct',v_points_correct,
    'points_wrong',v_points_wrong,
    'macumba_applied',v_macumba_applied,
    'questions',v_questions
  );
end;
$function$;

create or replace function public.accept_challenge(p_duel_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_duel public.challenge_duels%rowtype;
  v_run_id uuid;
  v_ends_at timestamptz := now()+interval '90 seconds';
  v_questions jsonb;
  v_macumba_applied boolean := false;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per accettare una Sfida.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':challenge-start', 0));

  if exists (
    select 1 from public.challenge_runs
    where user_id=v_user_id and status='active'
  ) then
    raise exception 'Hai già una partita in corso.';
  end if;

  select * into v_duel
  from public.challenge_duels
  where id=p_duel_id
  for update;
  if not found or v_duel.opponent_user_id<>v_user_id then
    raise exception 'Questa Sfida non è indirizzata a te.';
  end if;
  if v_duel.status<>'waiting' then
    raise exception 'Questa Sfida non è più disponibile.';
  end if;

  update public.challenge_duels
  set status='opponent_playing',accepted_at=now()
  where id=p_duel_id;

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  insert into public.challenge_runs(
    topic_id,user_id,duel_id,mode,question_order,ends_at,macumba_applied
  )
  values (
    v_duel.topic_id,v_user_id,p_duel_id,'duel_opponent',
    v_duel.question_order,v_ends_at,v_macumba_applied
  )
  returning id into v_run_id;

  update public.challenge_duels
  set opponent_run_id=v_run_id
  where id=p_duel_id;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality,
    'category_title',source_topic.title
  ) order by s.ordinality)
  into v_questions
  from unnest(v_duel.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id
  join public.challenge_topics source_topic on source_topic.id=q.topic_id;

  return jsonb_build_object(
    'run_id',v_run_id,'duel_id',p_duel_id,'mode','duel',
    'prize_points',v_duel.prize_points,
    'topic_title',(select title from public.challenge_topics where id=v_duel.topic_id),
    'started_at',now(),'ends_at',v_ends_at,
    'macumba_applied',v_macumba_applied,
    'questions',v_questions
  );
end;
$function$;

create or replace function public.answer_challenge_question(
  p_run_id uuid,
  p_question_id uuid,
  p_selected_index smallint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_run public.challenge_runs%rowtype;
  v_answer_index smallint;
  v_explanation text;
  v_is_correct boolean;
  v_delta integer;
  v_points_correct integer;
  v_points_wrong integer;
  v_new_score integer;
  v_correct integer;
  v_wrong integer;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per rispondere.';
  end if;
  if p_selected_index not between 0 and 3 then
    raise exception 'Selezione non valida.';
  end if;

  select * into v_run
  from public.challenge_runs
  where id=p_run_id and user_id=auth.uid()
  for update;

  if not found then raise exception 'Partita non trovata.'; end if;
  if v_run.status<>'active' then raise exception 'Questa partita è già terminata.'; end if;
  if now()>v_run.ends_at then raise exception 'Tempo scaduto. Concludi la partita per vedere il risultato.'; end if;
  if v_run.answered_count>=cardinality(v_run.question_order) then raise exception 'Hai già risposto a tutte le domande.'; end if;
  if v_run.question_order[v_run.answered_count+1]<>p_question_id then
    raise exception 'Rispondi alle domande nell’ordine previsto.';
  end if;

  -- question_order is server-generated and the exact next ID was checked above.
  -- This also allows Trivia to use questions belonging to other active topics.
  select answer_index,explanation into v_answer_index,v_explanation
  from public.challenge_questions
  where id=p_question_id;
  if not found then raise exception 'Domanda non valida per questo argomento.'; end if;

  v_is_correct := p_selected_index=v_answer_index;
  v_points_correct := case when v_run.scoring_mode='post_40' then 1 else 2 end;
  v_points_wrong := case when v_run.scoring_mode='post_40' then -2 else -1 end;
  if v_run.macumba_applied then
    v_points_correct := greatest(v_points_correct - 1, 0);
    v_points_wrong := v_points_wrong - 1;
  end if;
  v_delta := case when v_is_correct then v_points_correct else v_points_wrong end;

  insert into public.challenge_run_answers(
    run_id,question_id,selected_index,is_correct,points_delta
  )
  values (p_run_id,p_question_id,p_selected_index,v_is_correct,v_delta);

  v_new_score := v_run.score+v_delta;
  v_correct := v_run.correct_count+case when v_is_correct then 1 else 0 end;
  v_wrong := v_run.wrong_count+case when v_is_correct then 0 else 1 end;

  update public.challenge_runs
  set score=v_new_score,
      correct_count=v_correct,
      wrong_count=v_wrong,
      answered_count=answered_count+1
  where id=p_run_id;

  return jsonb_build_object(
    'is_correct',v_is_correct,'points_delta',v_delta,'score',v_new_score,
    'correct_count',v_correct,'wrong_count',v_wrong,
    'correct_index',v_answer_index,'explanation',v_explanation,
    'answered_count',v_run.answered_count+1,
    'scoring_mode',v_run.scoring_mode,
    'points_correct',v_points_correct,'points_wrong',v_points_wrong,
    'macumba_applied',v_run.macumba_applied
  );
end;
$function$;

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
  v_duel_prize_points integer := 0;
  v_points_correct integer;
  v_points_wrong integer;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere alla modalità Sfida.';
  end if;

  select * into v_run
  from public.challenge_runs
  where user_id=auth.uid() and status='active'
  order by started_at desc
  limit 1;
  if not found then return null; end if;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality,
    'category_title',source_topic.title
  ) order by s.ordinality)
  into v_questions
  from unnest(v_run.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id
  join public.challenge_topics source_topic on source_topic.id=q.topic_id;

  if v_run.duel_id is not null then
    select status,prize_points
    into v_duel_status,v_duel_prize_points
    from public.challenge_duels
    where id=v_run.duel_id;
  end if;

  v_points_correct := case when v_run.scoring_mode='post_40' then 1 else 2 end;
  v_points_wrong := case when v_run.scoring_mode='post_40' then -2 else -1 end;
  if v_run.macumba_applied then
    v_points_correct := greatest(v_points_correct - 1, 0);
    v_points_wrong := v_points_wrong - 1;
  end if;

  return jsonb_build_object(
    'run_id',v_run.id,'duel_id',v_run.duel_id,
    'mode',case when v_run.mode='solo' then 'solo' else 'duel' end,
    'run_mode',v_run.mode,
    'prize_points',coalesce(v_duel_prize_points,0),
    'topic_title',(select title from public.challenge_topics where id=v_run.topic_id),
    'started_at',v_run.started_at,'ends_at',v_run.ends_at,
    'answered_count',v_run.answered_count,'score',v_run.score,
    'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
    'scoring_mode',v_run.scoring_mode,
    'points_correct',v_points_correct,
    'points_wrong',v_points_wrong,
    'macumba_applied',v_run.macumba_applied,
    'duel_status',v_duel_status,'questions',v_questions
  );
end;
$function$;

revoke all on function public.get_challenge_lobby() from public, anon;
revoke all on function public.start_challenge_run(uuid,text,uuid) from public, anon;
revoke all on function public.accept_challenge(uuid) from public, anon;
revoke all on function public.answer_challenge_question(uuid,uuid,smallint) from public, anon;
revoke all on function public.get_active_challenge_run() from public, anon;

grant execute on function public.get_challenge_lobby() to authenticated;
grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;
grant execute on function public.accept_challenge(uuid) to authenticated;
grant execute on function public.answer_challenge_question(uuid,uuid,smallint) to authenticated;
grant execute on function public.get_active_challenge_run() to authenticated;
