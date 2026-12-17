
alter table public.challenge_duels
  drop constraint if exists challenge_duels_prize_points_check;
alter table public.challenge_duels
  add constraint challenge_duels_prize_points_valid_check
  check (prize_points in (0, 30));

create index if not exists challenge_runs_user_mode_started_idx
  on public.challenge_runs(user_id, mode, started_at);
create index if not exists challenge_duels_pair_created_idx
  on public.challenge_duels(challenger_user_id, opponent_user_id, created_at);
create index if not exists challenge_duels_reverse_pair_created_idx
  on public.challenge_duels(opponent_user_id, challenger_user_id, created_at);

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
  v_prize_points integer := 30;
  v_pair_key text;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per iniziare una Sfida.';
  end if;
  if p_mode not in ('solo','duel') then
    raise exception 'Modalità di gioco non valida.';
  end if;

  -- Serializza gli avvii dello stesso utente, anche tra modalità diverse.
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

  select array_agg(id order by random()) into v_order
  from public.challenge_questions
  where topic_id=p_topic_id;
  if coalesce(cardinality(v_order),0) <> 100 then
    raise exception 'Questo argomento non contiene ancora 100 domande complete.';
  end if;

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

    -- La coppia è ordinata: vale anche se, nello stesso giorno, si inverte chi lancia la sfida.
    v_pair_key := least(v_user_id::text, p_opponent_user_id::text)
                  || ':' ||
                  greatest(v_user_id::text, p_opponent_user_id::text);
    perform pg_advisory_xact_lock(hashtextextended(v_pair_key || ':challenge-reward', 0));

    -- La prima sfida non rifiutata della giornata riserva l'unico premio da 30 punti.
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

  insert into public.challenge_runs(topic_id,user_id,duel_id,mode,question_order,ends_at)
  values (
    p_topic_id,v_user_id,v_duel_id,
    case when p_mode='solo' then 'solo' else 'duel_challenger' end,
    v_order,v_ends_at
  )
  returning id into v_run_id;

  if v_duel_id is not null then
    update public.challenge_duels
    set challenger_run_id=v_run_id
    where id=v_duel_id;
  end if;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

  return jsonb_build_object(
    'run_id',v_run_id,'duel_id',v_duel_id,'mode',p_mode,
    'prize_points',case when p_mode='duel' then v_prize_points else 0 end,
    'topic_title',v_topic.title,'started_at',now(),'ends_at',v_ends_at,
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

  insert into public.challenge_runs(topic_id,user_id,duel_id,mode,question_order,ends_at)
  values (v_duel.topic_id,v_user_id,p_duel_id,'duel_opponent',v_duel.question_order,v_ends_at)
  returning id into v_run_id;

  update public.challenge_duels
  set opponent_run_id=v_run_id
  where id=p_duel_id;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_duel.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

  return jsonb_build_object(
    'run_id',v_run_id,'duel_id',p_duel_id,'mode','duel',
    'prize_points',v_duel.prize_points,
    'topic_title',(select title from public.challenge_topics where id=v_duel.topic_id),
    'started_at',now(),'ends_at',v_ends_at,'questions',v_questions
  );
end;
$function$;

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
    'id',t.id,'slug',t.slug,'title',t.title,'description',t.description,
    'question_count',(select count(*) from public.challenge_questions q where q.topic_id=t.id)
  ) order by t.created_at desc),'[]'::jsonb)
  into v_topics
  from public.challenge_topics t
  where t.active = true;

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
    'is_incoming',(d.opponent_user_id = v_user_id)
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
      and d.status <> 'declined'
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
begin
  if auth.uid() is null then
    raise exception 'Devi accedere alla modalità Sfida.';
  end if;

  select * into v_run
  from public.challenge_runs
  where user_id=auth.uid() and status='active'
  order by started_at desc
  limit 1;
  if not found then
    return null;
  end if;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_run.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

  if v_run.duel_id is not null then
    select status,prize_points
    into v_duel_status,v_duel_prize_points
    from public.challenge_duels
    where id=v_run.duel_id;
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
    'duel_status',v_duel_status,'questions',v_questions
  );
end;
$function$;

create or replace function public.finish_challenge_run(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_run public.challenge_runs%rowtype;
  v_balance integer := 0;
  v_wallet_delta integer := 0;
  v_duel public.challenge_duels%rowtype;
  v_winner uuid;
  v_status text;
  v_other_score integer;
  v_actual_prize integer := 0;
  v_forfeit boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per concludere la partita.';
  end if;

  select * into v_run
  from public.challenge_runs
  where id=p_run_id and user_id=auth.uid()
  for update;
  if not found then
    raise exception 'Partita non trovata.';
  end if;

  v_forfeit := coalesce(current_setting('app.challenge_forfeit', true), 'false') = 'true';

  if v_run.status='finished' then
    if v_run.mode='solo' then
      return jsonb_build_object(
        'run_id',v_run.id,'score',v_run.score,
        'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
        'answered_count',v_run.answered_count,'wallet_delta',v_run.wallet_delta,
        'mode','solo','already_finished',true
      );
    end if;

    select * into v_duel
    from public.challenge_duels
    where id=v_run.duel_id;
    if not found then
      raise exception 'Sfida tra Topoloni non trovata.';
    end if;
    v_other_score := case when v_run.mode='duel_challenger'
      then v_duel.opponent_score else v_duel.challenger_score end;
    v_actual_prize := case
      when v_run.mode='duel_challenger' and v_duel.status='waiting' then v_duel.prize_points
      when v_duel.winner_user_id is not null then v_duel.prize_points
      else 0 end;
    return jsonb_build_object(
      'run_id',v_run.id,'duel_id',v_duel.id,'score',v_run.score,
      'other_score',v_other_score,'winner_user_id',v_duel.winner_user_id,
      'prize_points',v_actual_prize,'status',v_duel.status,
      'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
      'answered_count',v_run.answered_count,'already_finished',true
    );
  end if;

  update public.challenge_runs
  set status='finished',finished_at=now()
  where id=p_run_id;

  if v_run.mode='solo' then
    select balance into v_balance
    from public.bet_wallets
    where user_id=v_run.user_id
    for update;
    if not found then
      raise exception 'Portafoglio non disponibile.';
    end if;

    if v_forfeit then
      v_wallet_delta := -least(v_balance, greatest(abs(v_run.score), 1));
    elsif v_run.score>=0 then
      v_wallet_delta:=v_run.score;
    else
      v_wallet_delta:=-least(v_balance,abs(v_run.score));
    end if;

    if v_wallet_delta<>0 then
      update public.bet_wallets
      set balance=balance+v_wallet_delta,updated_at=now()
      where user_id=v_run.user_id;

      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_run.user_id,v_wallet_delta,'challenge_game',
        case when v_forfeit then 'Sfida individuale abbandonata: puntata persa. Punteggio maturato: '||v_run.score||' (' else 'Sfida individuale: '||v_run.score||' punti netti (' end||
        v_run.correct_count||' corrette, '||v_run.wrong_count||' errate).'
      );
    end if;

    update public.challenge_runs
    set wallet_delta=v_wallet_delta
    where id=p_run_id;

    return jsonb_build_object(
      'run_id',p_run_id,'score',v_run.score,
      'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
      'answered_count',v_run.answered_count,'wallet_delta',v_wallet_delta,
      'mode','solo'
    );
  end if;

  select * into v_duel
  from public.challenge_duels
  where id=v_run.duel_id
  for update;
  if not found then
    raise exception 'Sfida tra Topoloni non trovata.';
  end if;

  if v_run.mode='duel_challenger' then
    if v_duel.status<>'challenger_playing' then
      raise exception 'Stato della Sfida non valido.';
    end if;

    update public.challenge_duels
    set challenger_score=v_run.score,status='waiting'
    where id=v_duel.id;

    insert into public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    )
    values (
      v_duel.opponent_user_id,'challenge','UNA NUOVA SFIDA!',
      (select username from public.profiles where id=v_duel.challenger_user_id)||
      ' ti ha lanciato una Sfida su '||
      (select title from public.challenge_topics where id=v_duel.topic_id)||
      '. Devi superare il punteggio di '||v_run.score||
      ' punti in 90 secondi '||
      case when v_duel.prize_points=30
        then 'per vincere 30 punti.'
        else 'per una partita solo per divertimento, senza premio in punti.' end,
      'challenge',v_duel.id
    );

    return jsonb_build_object(
      'run_id',p_run_id,'duel_id',v_duel.id,
      'score',v_run.score,'correct_count',v_run.correct_count,
      'wrong_count',v_run.wrong_count,'answered_count',v_run.answered_count,
      'status','waiting','prize_points',v_duel.prize_points,
      'message','Sfida inviata! Ora il Topolone scelto deve superare il tuo punteggio.'
    );
  end if;

  if v_run.mode='duel_opponent' then
    if v_duel.status<>'opponent_playing' then
      raise exception 'Stato della Sfida non valido.';
    end if;

    v_other_score:=v_duel.challenger_score;
    if v_run.score>v_other_score then
      v_winner:=v_run.user_id;
      v_status:='completed';
    elsif v_run.score<v_other_score then
      v_winner:=v_duel.challenger_user_id;
      v_status:='completed';
    else
      v_winner:=null;
      v_status:='tie';
    end if;

    if v_winner is not null and v_duel.prize_points=30 then
      update public.bet_wallets
      set balance=balance+30,updated_at=now()
      where user_id=v_winner;

      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_winner,30,'challenge_reward',
        'Vittoria nella Sfida contro '||
        case when v_winner=v_duel.challenger_user_id
          then (select username from public.profiles where id=v_duel.opponent_user_id)
          else (select username from public.profiles where id=v_duel.challenger_user_id)
        end||': premio di 30 punti.'
      );
    end if;

    update public.challenge_duels
    set opponent_score=v_run.score,winner_user_id=v_winner,
        status=v_status,completed_at=now()
    where id=v_duel.id;

    if v_winner is not null then
      insert into public.user_notifications(
        user_id,notification_type,title,body,reference_type,reference_id
      )
      values (
        v_winner,'challenge',
        case when v_duel.prize_points=30 then 'HAI VINTO LA SFIDA!' else 'HAI VINTO PER DIVERTIMENTO!' end,
        case when v_duel.prize_points=30
          then 'Hai superato il tuo avversario e hai ricevuto 30 punti nel portafoglio.'
          else 'Hai superato il tuo avversario! Questa sfida era solo per divertimento: nessun punto premio è stato assegnato.' end,
        'challenge',v_duel.id
      );
    end if;

    insert into public.user_notifications(
      user_id,notification_type,title,body,reference_type,reference_id
    )
    values (
      case when v_winner=v_duel.challenger_user_id then v_duel.opponent_user_id
           when v_winner=v_duel.opponent_user_id then v_duel.challenger_user_id
           else v_duel.challenger_user_id end,
      'challenge',
      case when v_status='tie' then 'SFIDA IN PARITÀ' else 'LA SFIDA È TERMINATA' end,
      case when v_status='tie'
        then 'La sfida è finita in parità: non è stato assegnato alcun premio.'
        else 'Risultato finale: '||v_duel.challenger_score||' a '||v_run.score||'. '||
          case when v_duel.prize_points=30
            then 'Il vincitore riceve 30 punti.'
            else 'Questa sfida era solo per divertimento: nessun premio in punti.' end
      end,
      'challenge',v_duel.id
    );

    v_actual_prize:=case
      when v_winner is not null then v_duel.prize_points
      else 0 end;

    return jsonb_build_object(
      'run_id',p_run_id,'duel_id',v_duel.id,
      'score',v_run.score,'other_score',v_other_score,
      'winner_user_id',v_winner,'prize_points',v_actual_prize,
      'status',v_status,'correct_count',v_run.correct_count,
      'wrong_count',v_run.wrong_count,'answered_count',v_run.answered_count
    );
  end if;

  raise exception 'Modalità partita sconosciuta.';
end;
$function$;

create or replace function public.forfeit_challenge_run(p_run_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare la Sfida.'; end if;
  perform set_config('app.challenge_forfeit','true',true);
  return public.finish_challenge_run(p_run_id);
end;
$function$;
revoke all on function public.forfeit_challenge_run(uuid) from public, anon;
grant execute on function public.forfeit_challenge_run(uuid) to authenticated;


grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;
grant execute on function public.accept_challenge(uuid) to authenticated;
grant execute on function public.get_challenge_lobby() to authenticated;
grant execute on function public.get_active_challenge_run() to authenticated;
grant execute on function public.finish_challenge_run(uuid) to authenticated;
