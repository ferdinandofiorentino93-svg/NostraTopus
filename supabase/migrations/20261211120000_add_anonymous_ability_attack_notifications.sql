alter table public.user_notifications
  drop constraint if exists user_notifications_notification_type_check;
alter table public.user_notifications
  add constraint user_notifications_notification_type_check
  check (notification_type = any (array['new_bet','new_prediction','ability_attack']::text[]));

alter table public.user_notifications
  drop constraint if exists user_notifications_reference_type_check;
alter table public.user_notifications
  add constraint user_notifications_reference_type_check
  check (reference_type = any (array['bet','prediction','ability_attack']::text[]));

create or replace function private.notify_ability_attack(
  p_target_user_id uuid,
  p_ability_code text,
  p_blocked boolean default false
)
returns void language plpgsql security definer set search_path = ''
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
        'Strumento utilizzato: Macumba. Le tue risposte sono finite nel mirino per un mese. ' ||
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
returns jsonb language plpgsql security definer set search_path = ''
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
  select * into v_item from public.user_abilities
  where id = p_inventory_id and user_id = v_user_id for update;
  if not found then raise exception 'Strumento non presente nel tuo inventario.'; end if;
  if v_item.status <> 'purchased' then raise exception 'Questo strumento è già stato utilizzato o attivato.'; end if;

  if v_item.ability_code in ('macumba', 'stalking') then
    if p_target_user_id is null or p_target_user_id = v_user_id then raise exception 'Scegli un altro Topolone.'; end if;
    select username into v_target_name from public.profiles where id = p_target_user_id;
    if not found then raise exception 'Giocatore non trovato.'; end if;
    if v_item.ability_code = 'stalking' and private.consume_non_e_dignitoso(p_target_user_id) then
      perform private.notify_ability_attack(p_target_user_id, 'stalking', true);
      return jsonb_build_object('blocked', true, 'ability', 'stalking',
        'message', 'Stalking è stato bloccato da Non è dignitoso. La protezione del bersaglio è stata consumata.');
    end if;
  end if;

  if v_item.ability_code = 'macumba' then
    if exists (
      select 1 from public.user_abilities
      where user_id = v_user_id and ability_code = 'macumba'
        and status = 'active' and expires_at > now()
    ) then raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.'; end if;
    update public.user_abilities set status = 'active', target_user_id = p_target_user_id,
      activated_at = now(), expires_at = now() + interval '1 month'
    where id = p_inventory_id;
    perform private.notify_ability_attack(p_target_user_id, 'macumba', false);
    return jsonb_build_object('ability', 'macumba',
      'message', 'Macumba attivata su ' || v_target_name || '.',
      'target_username', v_target_name, 'expires_at', now() + interval '1 month');

  elsif v_item.ability_code = 'stalking' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'question_title', q.title,
      'answer', coalesce(a.answer_choice, a.answer_text, a.answer::text, '—'),
      'is_correct', a.is_correct, 'points', a.awarded_points, 'submitted_at', a.submitted_at
    ) order by a.submitted_at desc), '[]'::jsonb)
    into v_answers
    from public.answers a join public.questions q on q.id = a.question_id
    where a.user_id = p_target_user_id;

    update public.user_abilities set status = 'used', activated_at = now(), used_at = now(),
      target_user_id = p_target_user_id, remaining_uses = 0
    where id = p_inventory_id;
    perform private.notify_ability_attack(p_target_user_id, 'stalking', false);
    return jsonb_build_object('ability', 'stalking', 'target_username', v_target_name,
      'answers', v_answers,
      'message', 'Stalking utilizzato: ecco le risposte di ' || v_target_name || '.');

  elsif v_item.ability_code = 'dignita' then
    update public.user_abilities set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;
    return jsonb_build_object('ability', 'dignita',
      'message', 'Dignità attivata. La prossima scommessa persa ti verrà rimborsata.');

  elsif v_item.ability_code = 'non_e_dignitoso' then
    update public.user_abilities set status = 'active', activated_at = now(), remaining_uses = 1
    where id = p_inventory_id;
    return jsonb_build_object('ability', 'non_e_dignitoso',
      'message', 'Non è dignitoso attivato: il prossimo effetto di un’abilità diretto contro di te verrà annullato.');

  elsif v_item.ability_code = 'dentro_il_prepuzio' then
    for v_effect in
      select id, points_removed from public.ability_effect_log
      where target_user_id = v_user_id and ability_code = 'sbugbata_finale' and recovered_at is null
      order by created_at, id for update
    loop
      v_recovered := v_recovered + v_effect.points_removed;
      update public.ability_effect_log set recovered_at = now(),
        recovered_by_ability_id = p_inventory_id where id = v_effect.id;
    end loop;
    if v_recovered = 0 then raise exception 'Non hai punti persi per Sbugbata finale da recuperare.'; end if;
    insert into public.bonus_adjustments(user_id, points, note, created_by)
    values (v_user_id, v_recovered,
      'Dentro il prepuzio: recupero punti persi con Sbugbata finale', v_user_id);
    update public.user_abilities set status = 'used', activated_at = now(),
      used_at = now(), remaining_uses = 0 where id = p_inventory_id;
    return jsonb_build_object('ability', 'dentro_il_prepuzio', 'points_recovered', v_recovered,
      'message', 'Dentro il prepuzio attivato: recuperati ' || v_recovered || ' punti.');

  elsif v_item.ability_code = 'sbugbata_finale' then
    for v_user in
      select user_id, total_points from public.leaderboard
      where user_id <> v_user_id and total_points > 0 order by user_id for update
    loop
      if private.consume_non_e_dignitoso(v_user.user_id) then
        v_shields_used := v_shields_used + 1;
        perform private.notify_ability_attack(v_user.user_id, 'sbugbata_finale', true);
      else
        v_points_to_remove := ceil(greatest(v_user.total_points, 0)::numeric / 2)::integer;
        if v_points_to_remove > 0 then
          insert into public.bonus_adjustments(user_id, points, note, created_by)
          values (v_user.user_id, -v_points_to_remove,
            'Sbugbata finale: dimezzamento dei punti', v_user_id);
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
    update public.user_abilities set status = 'used', activated_at = now(),
      used_at = now(), remaining_uses = 0 where id = p_inventory_id;
    return jsonb_build_object('ability', 'sbugbata_finale', 'affected_users', v_affected,
      'points_removed', v_total_lost, 'shields_used', v_shields_used,
      'message', 'Sbugbata finale: colpiti ' || v_affected || ' Topoloni; ' ||
        v_shields_used || ' protezioni hanno annullato l’effetto.');

  elsif v_item.ability_code = 'smarmellata' then
    if p_target_entry_id is null then raise exception 'Seleziona la puntata di un altro utente da annullare.'; end if;
    select e.id, e.user_id, e.stake, e.voided, b.id as bet_id, b.title as bet_title,
      b.status as bet_status, b.closes_at, p.username as target_username
    into v_target_entry
    from public.betting_entries e
    join public.betting_questions b on b.id = e.bet_id
    join public.profiles p on p.id = e.user_id
    where e.id = p_target_entry_id for update of e, b;
    if not found then raise exception 'Puntata non trovata.'; end if;
    if v_target_entry.user_id = v_user_id then raise exception 'Puoi annullare soltanto la puntata di un altro utente.'; end if;
    if v_target_entry.voided or v_target_entry.bet_status <> 'open' or v_target_entry.closes_at <= now() then
      raise exception 'Questa puntata non è più annullabile.';
    end if;
    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', true);
      return jsonb_build_object('blocked', true, 'ability', 'smarmellata',
        'message', 'Smarmellata è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.');
    end if;

    update public.betting_entries set voided = true, voided_by = v_user_id, voided_at = now(),
      is_winner = null, payout = stake where id = p_target_entry_id;
    update public.bet_wallets set balance = balance + v_target_entry.stake, updated_at = now()
      where user_id = v_target_entry.user_id;
    update public.leaderboard set total_points = total_points - v_target_entry.stake
      where user_id = v_target_entry.user_id;
    insert into public.bet_transactions(user_id, bet_id, amount, transaction_type, note)
    values (v_target_entry.user_id, v_target_entry.bet_id, v_target_entry.stake, 'refund',
      'Smarmellata: puntata annullata su ' || v_target_entry.bet_title);
    update public.user_abilities set status = 'used', activated_at = now(),
      used_at = now(), remaining_uses = 0 where id = p_inventory_id;
    perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', false);
    return jsonb_build_object('ability', 'smarmellata', 'target_username', v_target_entry.target_username,
      'bet_title', v_target_entry.bet_title, 'stake_refunded', v_target_entry.stake,
      'message', 'Smarmellata riuscita: puntata di ' || v_target_entry.target_username ||
        ' annullata e rimborsata.');
  end if;

  raise exception 'Questo strumento non è ancora configurato.';
end;
$function$;

drop function if exists private.notify_ability_attack_on_sbugbata();