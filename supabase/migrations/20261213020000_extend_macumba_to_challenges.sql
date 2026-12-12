-- Estende Macumba alle Sfide da 90 secondi e a Tokyo.
-- L'effetto viene fissato all'avvio della singola prova/partita: non cambia a metà partita.

alter table public.challenge_runs
  add column if not exists macumba_applied boolean not null default false;

alter table public.challenge_run_answers
  drop constraint if exists challenge_run_answers_points_delta_check;

alter table public.challenge_run_answers
  add constraint challenge_run_answers_points_delta_check
  check (points_delta between -3 and 2);

alter table public.tokyo_game_players
  add column if not exists macumba_applied boolean not null default false;

create or replace function private.user_has_active_macumba(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.user_abilities ua
    where ua.target_user_id = p_user_id
      and ua.ability_code = 'macumba'
      and ua.status = 'active'
      and ua.expires_at > now()
  );
$function$;

revoke all on function private.user_has_active_macumba(uuid) from public, anon, authenticated;

update public.ability_catalog
set description =
  'Maledizione anonima della durata di un mese. Nelle Sfide da 90 secondi ogni risposta vale un punto in meno: +1 invece di +2 per una risposta corretta e -2 invece di -1 per una risposta errata. Nelle prove dopo i 40 punti: 0 per una risposta corretta e -3 per una errata. A Tokyo il bersaglio inizia ogni nuova partita con 4 vite invece di 5.'
where code = 'macumba';

create or replace function private.notify_ability_attack(
  p_target_user_id uuid,
  p_ability_code text,
  p_blocked boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ability_name text;
  v_title text;
  v_body text;
begin
  if p_target_user_id is null then return; end if;

  v_ability_name := case p_ability_code
    when 'macumba' then 'Macumba'
    when 'stalking' then 'Stalking'
    when 'smarmellata' then 'Smarmellata'
    when 'sbugbata_finale' then 'Sbugbata finale'
    else null
  end;
  if v_ability_name is null then return; end if;

  if p_blocked then
    v_title := 'IL TUO SCUDO HA RESPINTO UN ATTACCO';
    v_body := 'Qualcuno ha tentato di usare ' || v_ability_name ||
      ' contro di te, ma la tua protezione Non è dignitoso ha respinto l’effetto. ' ||
      'Nessun effetto applicato. L’identità resta nell’ombra.';
  else
    v_title := 'QUESTO STRUMENTOPOLO È STATO USATO CONTRO DI TE';
    v_body := case p_ability_code
      when 'macumba' then
        'Strumento utilizzato: Macumba. Per un mese, nelle Sfide da 90 secondi ogni risposta vale un punto in meno; a Tokyo inizi le nuove partite con 4 vite invece di 5. ' ||
        'Non cercare il colpevole: l’identità resta nell’ombra.'
      when 'stalking' then
        'Strumento utilizzato: Stalking. Qualcuno ha frugato tra le tue previsioni. ' ||
        'L’identità resta nell’ombra.'
      when 'smarmellata' then
        'Strumento utilizzato: Smarmellata. Una tua puntata è stata annullata e rimborsata; ' ||
        'la scommessa resta aperta per gli altri. Chi ha mosso il colpo resta nell’ombra.'
      when 'sbugbata_finale' then
        'Strumento utilizzato: Sbugbata finale. I tuoi punti totali sono stati dimezzati. ' ||
        'Il mittente resta anonimo.'
      else
        'Strumento utilizzato: ' || v_ability_name || '. L’identità resta nell’ombra.'
    end;
  end if;

  insert into public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id
  )
  values (
    p_target_user_id, 'ability_attack', v_title, v_body,
    'ability_attack', gen_random_uuid()
  );
end;
$function$;

create or replace function private.activate_ability(
  p_inventory_id uuid,
  p_target_user_id uuid default null,
  p_target_entry_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_item public.user_abilities%rowtype;
  v_target_name text;
  v_answers jsonb;
  v_affected integer := 0;
  v_total_lost integer := 0;
  v_recovered integer := 0;
  v_effect record;
  v_target_entry record;
  v_points_to_remove integer;
  v_shields_used integer := 0;
  v_user record;
begin
  if v_user_id is null then raise exception 'Devi accedere per usare uno strumento.'; end if;

  select * into v_item
  from public.user_abilities
  where id = p_inventory_id and user_id = v_user_id
  for update;

  if not found then raise exception 'Strumento non presente nel tuo inventario.'; end if;
  if v_item.status <> 'purchased' then
    raise exception 'Questo strumento è già stato utilizzato o attivato.';
  end if;

  if v_item.ability_code in ('macumba', 'stalking') then
    if p_target_user_id is null or p_target_user_id = v_user_id then
      raise exception 'Scegli un altro Topolone.';
    end if;

    select username into v_target_name
    from public.profiles
    where id = p_target_user_id;

    if not found then raise exception 'Giocatore non trovato.'; end if;

    if private.consume_non_e_dignitoso(p_target_user_id) then
      perform private.notify_ability_attack(p_target_user_id, v_item.ability_code, true);
      return jsonb_build_object(
        'blocked', true,
        'ability', v_item.ability_code,
        'message', v_item.ability_code || ' è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;
  end if;

  if v_item.ability_code = 'macumba' then
    if exists (
      select 1
      from public.user_abilities
      where user_id = v_user_id
        and ability_code = 'macumba'
        and status = 'active'
        and expires_at > now()
    ) then
      raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.';
    end if;

    update public.user_abilities
    set status = 'active',
        target_user_id = p_target_user_id,
        activated_at = now(),
        expires_at = now() + interval '1 month'
    where id = p_inventory_id;

    perform private.notify_ability_attack(p_target_user_id, 'macumba', false);

    return jsonb_build_object(
      'ability', 'macumba',
      'message', 'Macumba attivata su ' || v_target_name || '.',
      'target_username', v_target_name,
      'expires_at', now() + interval '1 month'
    );

  elsif v_item.ability_code = 'stalking' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'question_title', q.title,
      'answer', coalesce(a.answer_choice, a.answer_text, a.answer::text, '—'),
      'is_correct', a.is_correct,
      'points', a.awarded_points,
      'submitted_at', a.submitted_at
    ) order by a.submitted_at desc), '[]'::jsonb)
    into v_answers
    from public.answers a
    join public.questions q on q.id = a.question_id
    where a.user_id = p_target_user_id;

    update public.user_abilities
    set status = 'used',
        activated_at = now(),
        used_at = now(),
        target_user_id = p_target_user_id,
        remaining_uses = 0
    where id = p_inventory_id;

    perform private.notify_ability_attack(p_target_user_id, 'stalking', false);

    return jsonb_build_object(
      'ability', 'stalking',
      'target_username', v_target_name,
      'answers', v_answers,
      'message', 'Stalking utilizzato: ecco le risposte di ' || v_target_name || '.'
    );

  elsif v_item.ability_code = 'dignita' then
    update public.user_abilities
    set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'dignita',
      'message', 'Dignità attivata. La prossima scommessa persa ti verrà rimborsata.'
    );

  elsif v_item.ability_code = 'non_e_dignitoso' then
    update public.user_abilities
    set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'non_e_dignitoso',
      'message', 'Non è dignitoso attivato: il prossimo effetto di un’abilità diretto contro di te verrà annullato.'
    );

  elsif v_item.ability_code = 'dentro_il_prepuzio' then
    for v_effect in
      select id, points_removed
      from public.ability_effect_log
      where target_user_id = v_user_id
        and ability_code = 'sbugbata_finale'
        and recovered_at is null
      order by created_at, id
      for update
    loop
      v_recovered := v_recovered + v_effect.points_removed;
      update public.ability_effect_log
      set recovered_at = now(), recovered_by_ability_id = p_inventory_id
      where id = v_effect.id;
    end loop;

    if v_recovered = 0 then
      raise exception 'Non hai punti persi per Sbugbata finale da recuperare.';
    end if;

    insert into public.bonus_adjustments(user_id, points, note, created_by)
    values (
      v_user_id, v_recovered,
      'Dentro il prepuzio: recupero punti persi con Sbugbata finale',
      v_user_id
    );

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'dentro_il_prepuzio',
      'points_recovered', v_recovered,
      'message', 'Dentro il prepuzio attivato: recuperati ' || v_recovered || ' punti.'
    );

  elsif v_item.ability_code = 'sbugbata_finale' then
    for v_user in
      select user_id, total_points
      from public.leaderboard
      where user_id <> v_user_id and total_points > 0
      order by user_id
      for update
    loop
      if private.consume_non_e_dignitoso(v_user.user_id) then
        v_shields_used := v_shields_used + 1;
        perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', true);
      else
        v_points_to_remove := ceil(greatest(v_user.total_points, 0)::numeric / 2)::integer;
        if v_points_to_remove > 0 then
          insert into public.bonus_adjustments(user_id, points, note, created_by)
          values (
            v_user.user_id, -v_points_to_remove,
            'Sbugbata finale: dimezzamento dei punti',
            v_user_id
          );

          insert into public.ability_effect_log(
            ability_code, ability_instance_id, source_user_id, target_user_id, points_removed
          )
          values ('sbugbata_finale', p_inventory_id, v_user_id, v_user.user_id, v_points_to_remove);

          perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', false);
          v_affected := v_affected + 1;
          v_total_lost := v_total_lost + v_points_to_remove;
        end if;
      end if;
    end loop;

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    return jsonb_build_object(
      'ability', 'sbugbata_finale',
      'affected_users', v_affected,
      'points_removed', v_total_lost,
      'shields_used', v_shields_used,
      'message', 'Sbugbata finale: colpiti ' || v_affected || ' Topoloni; ' ||
        v_shields_used || ' protezioni hanno annullato l’effetto.'
    );

  elsif v_item.ability_code = 'smarmellata' then
    if p_target_entry_id is null then
      raise exception 'Seleziona la puntata di un altro utente da annullare.';
    end if;

    select
      e.id, e.user_id, e.stake, e.voided,
      b.id as bet_id, b.title as bet_title,
      b.status as bet_status, b.closes_at,
      p.username as target_username
    into v_target_entry
    from public.betting_entries e
    join public.betting_questions b on b.id = e.bet_id
    join public.profiles p on p.id = e.user_id
    where e.id = p_target_entry_id
    for update of e, b;

    if not found then raise exception 'Puntata non trovata.'; end if;
    if v_target_entry.user_id = v_user_id then
      raise exception 'Puoi annullare soltanto la puntata di un altro utente.';
    end if;
    if v_target_entry.voided or v_target_entry.bet_status <> 'open' or v_target_entry.closes_at <= now() then
      raise exception 'Questa puntata non è più annullabile.';
    end if;

    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', true);
      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'message', 'Smarmellata è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;

    update public.betting_entries
    set voided = true, voided_by = v_user_id, voided_at = now(),
        is_winner = null, payout = stake
    where id = p_target_entry_id;

    update public.bet_wallets
    set balance = balance + v_target_entry.stake, updated_at = now()
    where user_id = v_target_entry.user_id;

    update public.leaderboard
    set total_points = total_points - v_target_entry.stake
    where user_id = v_target_entry.user_id;

    insert into public.bet_transactions(user_id, bet_id, amount, transaction_type, note)
    values (
      v_target_entry.user_id, v_target_entry.bet_id, v_target_entry.stake, 'refund',
      'Smarmellata: puntata annullata su ' || v_target_entry.bet_title
    );

    update public.user_abilities
    set status = 'used', activated_at = now(), used_at = now(), remaining_uses = 0
    where id = p_inventory_id;

    perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', false);

    return jsonb_build_object(
      'ability', 'smarmellata',
      'target_username', v_target_entry.target_username,
      'bet_title', v_target_entry.bet_title,
      'stake_refunded', v_target_entry.stake,
      'message', 'Smarmellata riuscita: puntata di ' || v_target_entry.target_username ||
        ' annullata e rimborsata.'
    );
  end if;

  raise exception 'Questo strumento non è ancora configurato.';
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

  select array_agg(id order by random()) into v_order
  from public.challenge_questions
  where topic_id=p_topic_id;
  if coalesce(cardinality(v_order),0) <> 100 then
    raise exception 'Questo argomento non contiene ancora 100 domande complete.';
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
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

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
    'difficulty',q.difficulty,'position',s.ordinality
  ) order by s.ordinality)
  into v_questions
  from unnest(v_duel.question_order) with ordinality s(question_id,ordinality)
  join public.challenge_questions q on q.id=s.question_id;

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
  if auth.uid() is null then raise exception 'Devi accedere per rispondere.'; end if;
  if p_selected_index not between 0 and 3 then raise exception 'Selezione non valida.'; end if;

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

  select answer_index,explanation into v_answer_index,v_explanation
  from public.challenge_questions
  where id=p_question_id and topic_id=v_run.topic_id;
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

create or replace function public.tokyo_state_json(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype;
  v_players jsonb;
  v_player_count integer;
  v_current_name text;
  v_claimed_name text;
  v_winner_name text;
  v_creator_name text;
begin
  select * into v_game
  from public.tokyo_games
  where id=p_game_id;
  if not found then raise exception 'Partita Tokyo non trovata.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id',p.user_id,
    'username',coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),
    'seat',p.seat,
    'lives',p.lives,
    'eliminated',p.lives=0,
    'macumba_applied',p.macumba_applied
  ) order by p.seat),'[]'::jsonb),count(*)
  into v_players,v_player_count
  from public.tokyo_game_players p
  join public.profiles pr on pr.id=p.user_id
  where p.game_id=p_game_id;

  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_current_name from public.profiles where id=v_game.current_turn_user_id;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_claimed_name from public.profiles where id=v_game.claimed_by;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_winner_name from public.profiles where id=v_game.winner_user_id;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_creator_name from public.profiles where id=v_game.creator_user_id;

  return jsonb_build_object(
    'id',v_game.id,'creator_user_id',v_game.creator_user_id,'creator_name',v_creator_name,
    'target_opponents',v_game.target_opponents,'target_players',v_game.target_opponents+1,
    'stake',v_game.stake,'pot',v_game.pot,'status',v_game.status,'phase',v_game.phase,
    'current_turn_user_id',v_game.current_turn_user_id,'current_turn_name',v_current_name,
    'claimed_value',v_game.claimed_value,
    'claimed_label',case when v_game.claimed_value=21 then '21 · TOKYO'
      when v_game.claimed_value is not null then v_game.claimed_value::text else null end,
    'claimed_by',v_game.claimed_by,'claimed_by_name',v_claimed_name,
    'private_dice',case when v_game.phase='announce' and v_game.roll_by=auth.uid()
      then jsonb_build_array(v_game.roll_die_one,v_game.roll_die_two) else null end,
    'private_actual_value',case when v_game.phase='announce' and v_game.roll_by=auth.uid()
      then greatest(v_game.roll_die_one,v_game.roll_die_two)::integer*10+
           least(v_game.roll_die_one,v_game.roll_die_two)::integer else null end,
    'players',v_players,'player_count',v_player_count,'round_number',v_game.round_number,
    'winner_user_id',v_game.winner_user_id,'winner_name',v_winner_name,
    'last_message',v_game.last_message,'created_at',v_game.created_at,
    'started_at',v_game.started_at,'completed_at',v_game.completed_at
  );
end;
$function$;

create or replace function public.create_tokyo_game(p_stake integer,p_target_opponents integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_available integer;
  v_game_id uuid;
  v_creator_name text;
  v_macumba_applied boolean := false;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una sfida Tokyo.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_target_opponents is null or p_target_opponents<1 then raise exception 'Scegli almeno un avversario.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':tokyo-active',0));
  if exists (
    select 1
    from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then
    raise exception 'Hai già una partita Tokyo aperta o in corso.';
  end if;

  select count(*) into v_available
  from public.profiles p
  join public.bet_wallets w on w.user_id=p.id
  where p.id<>v_user_id
    and not exists (
      select 1
      from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id=gp.game_id
      where gp.user_id=p.id and gg.status in ('open','active')
    );

  if p_target_opponents>v_available then
    raise exception 'Il numero di avversari supera quello dei Topoloni attualmente liberi.';
  end if;

  select balance into v_balance
  from public.bet_wallets
  where user_id=v_user_id
  for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  update public.bet_wallets
  set balance=balance-p_stake,updated_at=now()
  where user_id=v_user_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (v_user_id,-p_stake,'wager','Puntata versata per una partita Tokyo.');

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  insert into public.tokyo_games(creator_user_id,target_opponents,stake,pot)
  values (v_user_id,p_target_opponents,p_stake,p_stake)
  returning id into v_game_id;

  insert into public.tokyo_game_players(
    game_id,user_id,seat,lives,stake_paid,macumba_applied
  )
  values (
    v_game_id,v_user_id,1,case when v_macumba_applied then 4 else 5 end,p_stake,v_macumba_applied
  );

  select coalesce(nullif(username,''),nullif(display_name,''),'Un Topolone')
  into v_creator_name
  from public.profiles
  where id=v_user_id;

  insert into public.user_notifications(
    user_id,notification_type,title,body,reference_type,reference_id
  )
  select
    p.id,'challenge','TOKYO: NUOVA PARTITA',
    v_creator_name||' ha aperto una partita Tokyo. Puntata: '||p_stake||
    ' Aura a testa · Posti: '||(p_target_opponents+1)||'. Entra nella modalità Sfida per unirti.',
    'challenge',v_game_id
  from public.profiles p
  join public.bet_wallets w on w.user_id=p.id
  where p.id<>v_user_id
    and not exists (
      select 1
      from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id=gp.game_id
      where gp.user_id=p.id and gg.status in ('open','active')
    );

  return public.tokyo_state_json(v_game_id);
end;
$function$;

create or replace function public.join_tokyo_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.tokyo_games%rowtype;
  v_balance integer;
  v_player_count integer;
  v_seat integer;
  v_macumba_applied boolean := false;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti a Tokyo.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':tokyo-active',0));
  if exists (
    select 1
    from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then
    raise exception 'Hai già una partita Tokyo aperta o in corso.';
  end if;

  select * into v_game
  from public.tokyo_games
  where id=p_game_id
  for update;
  if not found or v_game.status<>'open' then
    raise exception 'Questa sala Tokyo non è più disponibile.';
  end if;
  if v_game.creator_user_id=v_user_id then
    raise exception 'Non puoi unirti alla tua stessa sala.';
  end if;

  select count(*),coalesce(max(seat),0)+1
  into v_player_count,v_seat
  from public.tokyo_game_players
  where game_id=p_game_id;

  if v_player_count>=v_game.target_opponents+1 then
    raise exception 'La sala ha già raggiunto il numero massimo di giocatori.';
  end if;

  select balance into v_balance
  from public.bet_wallets
  where user_id=v_user_id
  for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  update public.bet_wallets
  set balance=balance-v_game.stake,updated_at=now()
  where user_id=v_user_id;

  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (v_user_id,-v_game.stake,'wager','Puntata versata per una partita Tokyo.');

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  insert into public.tokyo_game_players(
    game_id,user_id,seat,lives,stake_paid,macumba_applied
  )
  values (
    p_game_id,v_user_id,v_seat,
    case when v_macumba_applied then 4 else 5 end,
    v_game.stake,v_macumba_applied
  );

  update public.tokyo_games
  set pot=pot+v_game.stake,
      last_message=coalesce((select username from public.profiles where id=v_user_id),'Un Topolone')||
        ' si è unito alla sala.'
  where id=p_game_id;

  return public.tokyo_state_json(p_game_id);
end;
$function$;

grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;
grant execute on function public.accept_challenge(uuid) to authenticated;
grant execute on function public.answer_challenge_question(uuid,uuid,smallint) to authenticated;
grant execute on function public.get_active_challenge_run() to authenticated;
