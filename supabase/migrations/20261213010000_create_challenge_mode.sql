-- NostraTopus: Modalita Sfida
create table if not exists public.challenge_topics (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  active boolean not null default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.challenge_questions (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.challenge_topics(id) on delete cascade,
  position integer not null check (position between 1 and 100),
  prompt text not null,
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  answer_index smallint not null check (answer_index between 0 and 3),
  difficulty text not null default 'difficile' check (difficulty in ('medio','difficile','molto difficile')),
  explanation text not null default '',
  source_url text,
  created_at timestamptz not null default now(),
  unique(topic_id, position)
);

create table if not exists public.challenge_duels (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.challenge_topics(id),
  challenger_user_id uuid not null references public.profiles(id),
  opponent_user_id uuid not null references public.profiles(id),
  question_order uuid[] not null,
  challenger_run_id uuid,
  opponent_run_id uuid,
  challenger_score integer,
  opponent_score integer,
  winner_user_id uuid references public.profiles(id),
  prize_points integer not null default 30 check (prize_points = 30),
  status text not null default 'challenger_playing'
    check (status in ('challenger_playing','waiting','opponent_playing','completed','tie','declined')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  completed_at timestamptz,
  constraint challenge_duel_no_self check (challenger_user_id <> opponent_user_id)
);

create table if not exists public.challenge_runs (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.challenge_topics(id),
  user_id uuid not null references public.profiles(id),
  duel_id uuid references public.challenge_duels(id),
  mode text not null check (mode in ('solo','duel_challenger','duel_opponent')),
  question_order uuid[] not null,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  finished_at timestamptz,
  status text not null default 'active' check (status in ('active','finished')),
  score integer not null default 0,
  correct_count integer not null default 0,
  wrong_count integer not null default 0,
  answered_count integer not null default 0,
  wallet_delta integer not null default 0
);

alter table public.challenge_duels
  drop constraint if exists challenge_duels_challenger_run_id_fkey;
alter table public.challenge_duels
  add constraint challenge_duels_challenger_run_id_fkey
  foreign key (challenger_run_id) references public.challenge_runs(id);
alter table public.challenge_duels
  drop constraint if exists challenge_duels_opponent_run_id_fkey;
alter table public.challenge_duels
  add constraint challenge_duels_opponent_run_id_fkey
  foreign key (opponent_run_id) references public.challenge_runs(id);

create table if not exists public.challenge_run_answers (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.challenge_runs(id) on delete cascade,
  question_id uuid not null references public.challenge_questions(id),
  selected_index smallint not null check (selected_index between 0 and 3),
  is_correct boolean not null,
  points_delta integer not null check (points_delta in (-1,2)),
  answered_at timestamptz not null default now(),
  unique(run_id, question_id)
);

create index if not exists challenge_runs_user_status_idx
  on public.challenge_runs(user_id, status, started_at desc);
create index if not exists challenge_duels_opponent_status_idx
  on public.challenge_duels(opponent_user_id, status, created_at desc);
create index if not exists challenge_duels_challenger_status_idx
  on public.challenge_duels(challenger_user_id, status, created_at desc);

alter table public.challenge_topics enable row level security;
alter table public.challenge_questions enable row level security;
alter table public.challenge_duels enable row level security;
alter table public.challenge_runs enable row level security;
alter table public.challenge_run_answers enable row level security;
revoke all on public.challenge_topics from public, anon, authenticated;
revoke all on public.challenge_questions from public, anon, authenticated;
revoke all on public.challenge_duels from public, anon, authenticated;
revoke all on public.challenge_runs from public, anon, authenticated;
revoke all on public.challenge_run_answers from public, anon, authenticated;

alter table public.bet_transactions drop constraint if exists bet_transactions_transaction_type_check;
alter table public.bet_transactions add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund',
    'wheel_reward','wheel_gift','challenge_game','challenge_reward'
  ]::text[]));

alter table public.user_notifications drop constraint if exists user_notifications_notification_type_check;
alter table public.user_notifications add constraint user_notifications_notification_type_check
  check (notification_type = any (array[
    'new_bet','new_prediction','ability_attack','wheel_reward','challenge'
  ]::text[]));
alter table public.user_notifications drop constraint if exists user_notifications_reference_type_check;
alter table public.user_notifications add constraint user_notifications_reference_type_check
  check (reference_type = any (array[
    'bet','prediction','ability_attack','wheel','challenge'
  ]::text[]));

create or replace function public.admin_upload_challenge_topic(
  p_slug text,
  p_title text,
  p_description text,
  p_questions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_topic_id uuid;
  v_count integer;
begin
  if not public.is_admin() then
    raise exception 'Solo l’amministratore può caricare gli argomenti della Sfida.';
  end if;
  if nullif(trim(p_slug),'') is null or nullif(trim(p_title),'') is null then
    raise exception 'Inserisci un titolo e un identificativo per l’argomento.';
  end if;
  if jsonb_typeof(p_questions) <> 'array' then
    raise exception 'Le domande devono essere caricate come elenco JSON.';
  end if;
  select count(*) into v_count from jsonb_array_elements(p_questions);
  if v_count <> 100 then
    raise exception 'Ogni argomento deve contenere esattamente 100 domande. Ne hai inviate %.', v_count;
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_questions) q(value)
    where nullif(trim(q.value->>'prompt'),'') is null
       or jsonb_typeof(q.value->'options') <> 'array'
       or jsonb_array_length(q.value->'options') <> 4
       or coalesce(q.value->>'answer_index','') !~ '^[0-3]$'
       or coalesce(q.value->>'difficulty','difficile') not in ('medio','difficile','molto difficile')
  ) then
    raise exception 'Una o più domande non sono valide: servono testo, quattro opzioni e risposta corretta da 0 a 3.';
  end if;
  if exists (select 1 from public.challenge_topics where slug = lower(trim(p_slug))) then
    raise exception 'Esiste già un argomento con questo identificativo.';
  end if;
  insert into public.challenge_topics(slug,title,description,created_by)
  values (lower(trim(p_slug)),trim(p_title),coalesce(p_description,''),auth.uid())
  returning id into v_topic_id;

  insert into public.challenge_questions(topic_id,position,prompt,options,answer_index,difficulty,explanation,source_url)
  select
    v_topic_id,
    row_number() over ()::integer,
    q.value->>'prompt',
    q.value->'options',
    (q.value->>'answer_index')::smallint,
    coalesce(q.value->>'difficulty','difficile'),
    coalesce(q.value->>'explanation',''),
    nullif(q.value->>'source_url','')
  from jsonb_array_elements(p_questions) q(value);

  return jsonb_build_object('topic_id',v_topic_id,'title',trim(p_title),'questions_loaded',v_count);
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
begin
  if v_user_id is null then raise exception 'Devi accedere alla modalità Sfida.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',t.id,'slug',t.slug,'title',t.title,'description',t.description,
    'question_count',(select count(*) from public.challenge_questions q where q.topic_id=t.id)
  ) order by t.created_at desc),'[]'::jsonb)
  into v_topics from public.challenge_topics t where t.active = true;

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

  return jsonb_build_object('topics',v_topics,'duels',v_duels);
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
begin
  if v_user_id is null then raise exception 'Devi accedere per iniziare una Sfida.'; end if;
  if p_mode not in ('solo','duel') then raise exception 'Modalità di gioco non valida.'; end if;
  if exists (select 1 from public.challenge_runs where user_id=v_user_id and status='active') then
    raise exception 'Hai già una partita in corso. Termina quella partita prima di iniziarne un’altra.';
  end if;
  select * into v_topic from public.challenge_topics where id=p_topic_id and active=true;
  if not found then raise exception 'Questo argomento non è disponibile.'; end if;
  select array_agg(id order by random()) into v_order
  from public.challenge_questions where topic_id=p_topic_id;
  if coalesce(cardinality(v_order),0) <> 100 then
    raise exception 'Questo argomento non contiene ancora 100 domande complete.';
  end if;

  if p_mode='duel' then
    if p_opponent_user_id is null or p_opponent_user_id=v_user_id then
      raise exception 'Scegli un altro Topolone da sfidare.';
    end if;
    if not exists (select 1 from public.profiles where id=p_opponent_user_id) then
      raise exception 'Il Topolone selezionato non esiste.';
    end if;
    if not exists (select 1 from public.bet_wallets where user_id=p_opponent_user_id) then
      raise exception 'Il portafoglio del destinatario non è disponibile.';
    end if;
    insert into public.challenge_duels(topic_id,challenger_user_id,opponent_user_id,question_order)
    values (p_topic_id,v_user_id,p_opponent_user_id,v_order)
    returning id into v_duel_id;
  end if;

  insert into public.challenge_runs(topic_id,user_id,duel_id,mode,question_order,ends_at)
  values (p_topic_id,v_user_id,v_duel_id,case when p_mode='solo' then 'solo' else 'duel_challenger' end,v_order,v_ends_at)
  returning id into v_run_id;
  if v_duel_id is not null then
    update public.challenge_duels set challenger_run_id=v_run_id where id=v_duel_id;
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
  if v_user_id is null then raise exception 'Devi accedere per accettare una Sfida.'; end if;
  if exists (select 1 from public.challenge_runs where user_id=v_user_id and status='active') then
    raise exception 'Hai già una partita in corso.';
  end if;
  select * into v_duel from public.challenge_duels where id=p_duel_id for update;
  if not found or v_duel.opponent_user_id<>v_user_id then raise exception 'Questa Sfida non è indirizzata a te.'; end if;
  if v_duel.status<>'waiting' then raise exception 'Questa Sfida non è più disponibile.'; end if;
  update public.challenge_duels set status='opponent_playing',accepted_at=now() where id=p_duel_id;

  insert into public.challenge_runs(topic_id,user_id,duel_id,mode,question_order,ends_at)
  values (v_duel.topic_id,v_user_id,p_duel_id,'duel_opponent',v_duel.question_order,v_ends_at)
  returning id into v_run_id;
  update public.challenge_duels set opponent_run_id=v_run_id where id=p_duel_id;

  select jsonb_agg(jsonb_build_object(
    'id',q.id,'prompt',q.prompt,'options',q.options,
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_duel.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

  return jsonb_build_object('run_id',v_run_id,'duel_id',p_duel_id,'mode','duel',
    'topic_title',(select title from public.challenge_topics where id=v_duel.topic_id),
    'started_at',now(),'ends_at',v_ends_at,'questions',v_questions);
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
  v_new_score integer;
  v_correct integer;
  v_wrong integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per rispondere.'; end if;
  if p_selected_index not between 0 and 3 then raise exception 'Selezione non valida.'; end if;
  select * into v_run from public.challenge_runs where id=p_run_id and user_id=auth.uid() for update;
  if not found then raise exception 'Partita non trovata.'; end if;
  if v_run.status<>'active' then raise exception 'Questa partita è già terminata.'; end if;
  if now()>v_run.ends_at then raise exception 'Tempo scaduto. Concludi la partita per vedere il risultato.'; end if;
  if v_run.answered_count>=cardinality(v_run.question_order) then raise exception 'Hai già risposto a tutte le domande.'; end if;
  if v_run.question_order[v_run.answered_count+1]<>p_question_id then
    raise exception 'Rispondi alle domande nell’ordine previsto.';
  end if;
  select answer_index,explanation into v_answer_index,v_explanation
  from public.challenge_questions
  where id=p_question_id and topic_id=v_run.topic_id;
  if not found then raise exception 'Domanda non valida per questo argomento.'; end if;
  v_is_correct := p_selected_index=v_answer_index;
  v_delta := case when v_is_correct then 2 else -1 end;
  insert into public.challenge_run_answers(run_id,question_id,selected_index,is_correct,points_delta)
  values (p_run_id,p_question_id,p_selected_index,v_is_correct,v_delta);
  v_new_score := v_run.score+v_delta;
  v_correct := v_run.correct_count+case when v_is_correct then 1 else 0 end;
  v_wrong := v_run.wrong_count+case when v_is_correct then 0 else 1 end;
  update public.challenge_runs
  set score=v_new_score,correct_count=v_correct,wrong_count=v_wrong,
      answered_count=answered_count+1
  where id=p_run_id;
  return jsonb_build_object(
    'is_correct',v_is_correct,'points_delta',v_delta,'score',v_new_score,
    'correct_count',v_correct,'wrong_count',v_wrong,
    'correct_index',v_answer_index,'explanation',v_explanation,
    'answered_count',v_run.answered_count+1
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
begin
  if auth.uid() is null then raise exception 'Devi accedere per concludere la partita.'; end if;
  select * into v_run from public.challenge_runs where id=p_run_id and user_id=auth.uid() for update;
  if not found then raise exception 'Partita non trovata.'; end if;
  if v_run.status='finished' then
    return jsonb_build_object('run_id',v_run.id,'score',v_run.score,
      'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
      'answered_count',v_run.answered_count,'wallet_delta',v_run.wallet_delta,
      'already_finished',true);
  end if;
  update public.challenge_runs set status='finished',finished_at=now() where id=p_run_id;

  if v_run.mode='solo' then
    select balance into v_balance from public.bet_wallets where user_id=v_run.user_id for update;
    if not found then raise exception 'Portafoglio non disponibile.'; end if;
    if v_run.score>=0 then v_wallet_delta:=v_run.score;
    else v_wallet_delta:=-least(v_balance,abs(v_run.score)); end if;
    if v_wallet_delta<>0 then
      update public.bet_wallets set balance=balance+v_wallet_delta,updated_at=now()
      where user_id=v_run.user_id;
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (v_run.user_id,v_wallet_delta,'challenge_game',
        'Sfida individuale: '||v_run.score||' punti netti ('||v_run.correct_count||' corrette, '||v_run.wrong_count||' errate).');
    end if;
    update public.challenge_runs set wallet_delta=v_wallet_delta where id=p_run_id;
    return jsonb_build_object('run_id',p_run_id,'score',v_run.score,
      'correct_count',v_run.correct_count,'wrong_count',v_run.wrong_count,
      'answered_count',v_run.answered_count,'wallet_delta',v_wallet_delta,
      'mode','solo');
  end if;

  select * into v_duel from public.challenge_duels where id=v_run.duel_id for update;
  if not found then raise exception 'Sfida tra Topoloni non trovata.'; end if;

  if v_run.mode='duel_challenger' then
    if v_duel.status<>'challenger_playing' then raise exception 'Stato della Sfida non valido.'; end if;
    update public.challenge_duels set challenger_score=v_run.score,status='waiting' where id=v_duel.id;
    insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
    values (v_duel.opponent_user_id,'challenge','UNA NUOVA SFIDA!',
      (select username from public.profiles where id=v_duel.challenger_user_id)||
      ' ti ha lanciato una Sfida su '||(select title from public.challenge_topics where id=v_duel.topic_id)||
      '. Devi superare il punteggio di '||v_run.score||' punti in 90 secondi per vincere 30 punti.',
      'challenge',v_duel.id);
    return jsonb_build_object('run_id',p_run_id,'duel_id',v_duel.id,
      'score',v_run.score,'correct_count',v_run.correct_count,
      'wrong_count',v_run.wrong_count,'answered_count',v_run.answered_count,
      'status','waiting','message','Sfida inviata! Ora il Topolone scelto deve superare il tuo punteggio.');
  end if;

  if v_run.mode='duel_opponent' then
    if v_duel.status<>'opponent_playing' then raise exception 'Stato della Sfida non valido.'; end if;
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
    if v_winner is not null then
      update public.bet_wallets set balance=balance+30,updated_at=now()
      where user_id=v_winner;
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (v_winner,30,'challenge_reward',
        'Vittoria nella Sfida contro '||
        case when v_winner=v_duel.challenger_user_id
          then (select username from public.profiles where id=v_duel.opponent_user_id)
          else (select username from public.profiles where id=v_duel.challenger_user_id)
        end||': premio di 30 punti.');
      insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
      values (v_winner,'challenge','HAI VINTO LA SFIDA!',
        'Hai superato il tuo avversario e hai ricevuto 30 punti nel portafoglio.',
        'challenge',v_duel.id);
    end if;
    update public.challenge_duels
    set opponent_score=v_run.score,winner_user_id=v_winner,status=v_status,completed_at=now()
    where id=v_duel.id;
    insert into public.user_notifications(user_id,notification_type,title,body,reference_type,reference_id)
    values (
      case when v_winner=v_duel.challenger_user_id then v_duel.opponent_user_id
           when v_winner=v_duel.opponent_user_id then v_duel.challenger_user_id
           else v_duel.challenger_user_id end,
      'challenge',
      case when v_status='tie' then 'SFIDA IN PARITÀ' else 'LA SFIDA È TERMINATA' end,
      case when v_status='tie'
        then 'La sfida è finita in parità: non è stato assegnato alcun premio.'
        else 'Risultato finale: '||v_duel.challenger_score||' a '||v_run.score||'.'
      end,
      'challenge',v_duel.id
    );
    return jsonb_build_object('run_id',p_run_id,'duel_id',v_duel.id,
      'score',v_run.score,'other_score',v_other_score,'winner_user_id',v_winner,
      'prize_points',case when v_winner is null then 0 else 30 end,
      'status',v_status,'correct_count',v_run.correct_count,
      'wrong_count',v_run.wrong_count,'answered_count',v_run.answered_count);
  end if;

  raise exception 'Modalità partita sconosciuta.';
end;
$function$;

create or replace function public.decline_challenge(p_duel_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_duel public.challenge_duels%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per rifiutare una Sfida.'; end if;
  select * into v_duel from public.challenge_duels where id=p_duel_id for update;
  if not found or v_duel.opponent_user_id<>auth.uid() then raise exception 'Questa Sfida non è indirizzata a te.'; end if;
  if v_duel.status<>'waiting' then raise exception 'Questa Sfida non può essere rifiutata.'; end if;
  update public.challenge_duels set status='declined',completed_at=now() where id=p_duel_id;
  return jsonb_build_object('success',true);
end;
$function$;

grant execute on function public.admin_upload_challenge_topic(text,text,text,jsonb) to authenticated;
grant execute on function public.get_challenge_lobby() to authenticated;
grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;
grant execute on function public.accept_challenge(uuid) to authenticated;
grant execute on function public.answer_challenge_question(uuid,uuid,smallint) to authenticated;
grant execute on function public.finish_challenge_run(uuid) to authenticated;
grant execute on function public.decline_challenge(uuid) to authenticated;
