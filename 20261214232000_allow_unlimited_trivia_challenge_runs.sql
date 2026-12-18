
-- Trivia is intentionally exempt from the solo attempt caps.
-- All other topics keep the original global daily limit and per-topic post-40 cap.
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
    -- Trivia is an open practice mode: no daily cap and no post-40 attempt cap.
    if v_topic.slug <> 'trivia' then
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

revoke all on function public.start_challenge_run(uuid,text,uuid) from public, anon;
grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;
