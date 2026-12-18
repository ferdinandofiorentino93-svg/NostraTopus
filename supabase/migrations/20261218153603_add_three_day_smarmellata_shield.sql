-- Give players hit by Smarmellata the same 72-hour automatic shield
-- already used by Sbugbata finale, without changing Non è dignitoso.

create table if not exists private.smarmellata_shield_log (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  ability_instance_id uuid references public.user_abilities(id) on delete set null,
  source_user_id uuid references auth.users(id) on delete set null,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default pg_catalog.now()
);

alter table private.smarmellata_shield_log enable row level security;
revoke all on table private.smarmellata_shield_log from public, anon, authenticated;

create index if not exists smarmellata_shield_log_target_created_idx
  on private.smarmellata_shield_log (target_user_id, created_at desc);

CREATE OR REPLACE FUNCTION private.activate_ability(p_inventory_id uuid, p_target_user_id uuid DEFAULT NULL::uuid, p_target_entry_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_destination_quantity integer;
  v_reserved_copies integer := 0;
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

  -- Serializza l'attivazione Macumba per evitare due attivazioni concorrenti
  -- su copie diverse dello stesso inventario.
  if v_item.ability_code = 'macumba' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':macumba-activate', 0)
    );
  end if;

  -- Check eligibility BEFORE touching the target's shield or inventory.
  -- A user with an active Macumba cannot spend a second copy against another player.
  if v_item.ability_code = 'macumba' and exists (
    select 1
    from public.user_abilities
    where user_id = v_user_id
      and ability_code = 'macumba'
      and status = 'active'
      and expires_at > pg_catalog.now()
  ) then
    raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.';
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
      -- A one-shot offensive tool is consumed even when Non è dignitoso blocks it.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          target_user_id = p_target_user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      -- Keep the private Macumba audit specific to Macumba.
      if v_item.ability_code = 'macumba' then
        insert into private.macumba_attack_attempts(
          ability_instance_id, source_user_id, target_user_id, outcome
        )
        values (
          p_inventory_id, v_user_id, p_target_user_id, 'blocked_by_non_e_dignitoso'
        );
      end if;

      perform private.notify_ability_attack(p_target_user_id, v_item.ability_code, true);
      return jsonb_build_object(
        'blocked', true,
        'ability', v_item.ability_code,
        'message', v_item.ability_code || ' è stata bloccata da Non è dignitoso. La protezione del bersaglio è stata consumata.'
      );
    end if;
  end if;

  if v_item.ability_code = 'macumba' then
    update public.user_abilities
    set status = 'active',
        target_user_id = p_target_user_id,
        activated_at = now(),
        expires_at = now() + interval '1 month'
    where id = p_inventory_id;

    insert into private.macumba_attack_attempts(
      ability_instance_id, source_user_id, target_user_id, outcome
    )
    values (
      p_inventory_id, v_user_id, p_target_user_id, 'activated'
    );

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
      if exists (
        select 1
        from public.ability_effect_log previous_hit
        where previous_hit.target_user_id = v_user.user_id
          and previous_hit.ability_code = 'sbugbata_finale'
          and previous_hit.created_at > pg_catalog.now() - interval '3 days'
      ) then
        -- A previous successful Sbugbata grants this player 72 hours of immunity
        -- from another Sbugbata. The one-use Non è dignitoso shield is left intact.
        v_shields_used := v_shields_used + 1;
        insert into public.user_notifications(
          user_id, notification_type, title, body, reference_type, reference_id
        )
        values (
          v_user.user_id,
          'ability_attack',
          'SCUDO ATTIVO: SBUGBATA FINALE RESPINTA',
          'Hai subito una Sbugbata finale negli ultimi tre giorni. Il tuo scudo automatico è ancora attivo: i tuoi punti restano intatti. Potrai essere colpito di nuovo dopo la scadenza dello scudo.',
          'ability_attack',
          pg_catalog.gen_random_uuid()
        );
      elsif private.consume_non_e_dignitoso(v_user.user_id) then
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

    -- Serialize attacks against the same target, then enforce the 72-hour shield.
    perform 1
    from public.profiles
    where id = v_target_entry.user_id
    for update;

    if exists (
      select 1
      from private.smarmellata_shield_log previous_hit
      where previous_hit.target_user_id = v_target_entry.user_id
        and previous_hit.created_at > pg_catalog.now() - interval '3 days'
    ) then
      -- A previous successful Smarmellata grants this player 72 hours of immunity.
      -- The one-use Non è dignitoso shield remains untouched.
      update public.user_abilities
      set status = 'used',
          activated_at = pg_catalog.now(),
          used_at = pg_catalog.now(),
          target_user_id = v_target_entry.user_id,
          remaining_uses = 0,
          expires_at = null
      where id = p_inventory_id and user_id = v_user_id;

      insert into public.user_notifications(
        user_id, notification_type, title, body, reference_type, reference_id
      )
      values (
        v_target_entry.user_id,
        'ability_attack',
        'SCUDO ATTIVO: SMARMELLATA RESPINTA',
        'Hai subito una Smarmellata negli ultimi tre giorni. Il tuo scudo automatico è ancora attivo: la puntata e i tuoi punti restano intatti. Potrai essere colpito di nuovo dopo la scadenza dello scudo.',
        'ability_attack',
        pg_catalog.gen_random_uuid()
      );

      return jsonb_build_object(
        'blocked', true,
        'ability', 'smarmellata',
        'target_username', v_target_entry.target_username,
        'message', 'Smarmellata respinta: lo scudo automatico di tre giorni di ' ||
          v_target_entry.target_username || ' è ancora attivo.'
      );
    end if;

    if private.consume_non_e_dignitoso(v_target_entry.user_id) then
      -- Smarmellata is one-shot even when the target's shield blocks its effect.
      update public.user_abilities
      set status = 'used',
          activated_at = now(),
          used_at = now(),
          remaining_uses = 0
      where id = p_inventory_id and user_id = v_user_id;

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

    insert into private.smarmellata_shield_log(
      ability_instance_id, source_user_id, target_user_id
    )
    values (p_inventory_id, v_user_id, v_target_entry.user_id);

    perform private.notify_ability_attack(v_target_entry.user_id, 'smarmellata', false);

    return jsonb_build_object(
      'ability', 'smarmellata',
      'target_username', v_target_entry.target_username,
      'bet_title', v_target_entry.bet_title,
      'stake_refunded', v_target_entry.stake,
      'message', 'Smarmellata riuscita: puntata di ' || v_target_entry.target_username ||
        ' annullata e rimborsata.'
    );

  elsif v_item.ability_code = 'prep_time' then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'username', player.username,
          'total_tools', coalesce(inventory.total_tools, 0),
          'tools', coalesce(inventory.tools, '[]'::jsonb)
        ) order by pg_catalog.lower(player.username)
      ),
      '[]'::jsonb
    )
    into v_answers
    from public.profiles player
    left join lateral (
      select
        coalesce(pg_catalog.sum(grouped.total_count), 0)::integer as total_tools,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'code', grouped.ability_code,
              'name', coalesce(catalog.name, grouped.ability_code),
              'count', grouped.total_count,
              'available', grouped.purchased_count,
              'active', grouped.active_count
            ) order by catalog.sort_order nulls last, catalog.name
          ),
          '[]'::jsonb
        ) as tools
      from (
        select
          ua.ability_code,
          pg_catalog.count(*)::integer as total_count,
          pg_catalog.count(*) filter (where ua.status = 'purchased')::integer as purchased_count,
          pg_catalog.count(*) filter (where ua.status = 'active')::integer as active_count
        from public.user_abilities ua
        where ua.user_id = player.id
          and ua.remaining_uses > 0
          and (
            ua.status = 'purchased'
            or (ua.status = 'active' and (ua.expires_at is null or ua.expires_at > pg_catalog.now()))
          )
        group by ua.ability_code
      ) grouped
      left join public.ability_catalog catalog on catalog.code = grouped.ability_code
    ) inventory on true;

    update public.user_abilities
    set status = 'used', activated_at = pg_catalog.now(), used_at = pg_catalog.now(), remaining_uses = 0
    where id = p_inventory_id and user_id = v_user_id;

    return jsonb_build_object(
      'ability', 'prep_time',
      'players', v_answers,
      'message', 'Prep Time attivato: ecco gli strumenti posseduti da tutti i Topoloni.'
    );

  end if;

  raise exception 'Questo strumento non è ancora configurato.';
end;
$function$;

update public.ability_catalog
set description = 'Annulla una singola puntata attiva di un altro utente. La puntata viene restituita al suo proprietario; la scommessa resta aperta per gli altri. Chi subisce una Smarmellata ottiene uno scudo automatico di 3 giorni contro ulteriori Smarmellate.'
where code = 'smarmellata';
