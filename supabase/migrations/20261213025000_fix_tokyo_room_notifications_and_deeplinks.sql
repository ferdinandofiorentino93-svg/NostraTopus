-- Make Tokyo room notices actionable and keep their state aligned with the room.
-- Deep links may inspect an open room, but only join_tokyo_game charges the stake.

create or replace function public.get_tokyo_room_preview(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per aprire una stanza Tokyo.'
      using errcode = '42501';
  end if;

  select * into v_game
  from public.tokyo_games
  where id = p_game_id;

  if not found then
    return jsonb_build_object('available', false, 'status', 'missing');
  end if;

  if v_game.status <> 'open' then
    return jsonb_build_object(
      'available', false,
      'status', v_game.status,
      'last_message', v_game.last_message
    );
  end if;

  return jsonb_build_object(
    'available', true,
    'room', public.tokyo_state_json(p_game_id)
  );
end;
$function$;

revoke all on function public.get_tokyo_room_preview(uuid) from public, anon, authenticated;
grant execute on function public.get_tokyo_room_preview(uuid) to authenticated;

create or replace function public.create_tokyo_game(p_stake integer, p_target_opponents integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_balance integer;
  v_available integer;
  v_game_id uuid;
  v_creator_name text;
  v_macumba_applied boolean := false;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una sfida Tokyo.'; end if;
  if p_stake is null or p_stake < 1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_target_opponents is null or p_target_opponents < 1 then raise exception 'Scegli almeno un avversario.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':tokyo-active', 0));
  if exists (
    select 1
    from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id = g.id
    where p.user_id = v_user_id and g.status in ('open', 'active')
  ) then
    raise exception 'Hai già una partita Tokyo aperta o in corso.';
  end if;

  select count(*) into v_available
  from public.profiles p
  join public.bet_wallets w on w.user_id = p.id
  where p.id <> v_user_id
    and not exists (
      select 1
      from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id = gp.game_id
      where gp.user_id = p.id and gg.status in ('open', 'active')
    );

  if p_target_opponents > v_available then
    raise exception 'Il numero di avversari supera quello dei Topoloni attualmente liberi.';
  end if;

  select balance into v_balance
  from public.bet_wallets
  where user_id = v_user_id
  for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance < p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  update public.bet_wallets
  set balance = balance - p_stake, updated_at = now()
  where user_id = v_user_id;

  insert into public.bet_transactions(user_id, amount, transaction_type, note)
  values (v_user_id, -p_stake, 'wager', 'Puntata versata per una partita Tokyo.');

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  insert into public.tokyo_games(creator_user_id, target_opponents, stake, pot)
  values (v_user_id, p_target_opponents, p_stake, p_stake)
  returning id into v_game_id;

  insert into public.tokyo_game_players(
    game_id, user_id, seat, lives, stake_paid, macumba_applied
  )
  values (
    v_game_id, v_user_id, 1, case when v_macumba_applied then 4 else 5 end, p_stake, v_macumba_applied
  );

  select coalesce(nullif(username, ''), nullif(display_name, ''), 'Un Topolone')
  into v_creator_name
  from public.profiles
  where id = v_user_id;

  insert into public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id
  )
  select
    p.id,
    'challenge',
    'TOKYO: NUOVA PARTITA',
    v_creator_name || ' ha aperto una partita Tokyo. Puntata: ' || p_stake ||
      ' Aura a testa · Posti: ' || (p_target_opponents + 1) ||
      '. Tocca qui per aprire direttamente la stanza e unirti.',
    'challenge',
    v_game_id
  from public.profiles p
  join public.bet_wallets w on w.user_id = p.id
  where p.id <> v_user_id
    and not exists (
      select 1
      from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id = gp.game_id
      where gp.user_id = p.id and gg.status in ('open', 'active')
    );

  return public.tokyo_state_json(v_game_id);
end;
$function$;

create or replace function public.cancel_tokyo_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype;
  v_player record;
  v_creator_name text;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare la sala.'; end if;

  select * into v_game
  from public.tokyo_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'open' then
    raise exception 'Puoi annullare solo una sala non ancora iniziata.';
  end if;
  if v_game.creator_user_id <> auth.uid() then
    raise exception 'Solo l’organizzatore può annullare la sala.';
  end if;

  for v_player in
    select user_id, stake_paid
    from public.tokyo_game_players
    where game_id = p_game_id and stake_refunded_at is null
    for update
  loop
    update public.bet_wallets
    set balance = balance + v_player.stake_paid, updated_at = now()
    where user_id = v_player.user_id;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (v_player.user_id, v_player.stake_paid, 'refund', 'Rimborso della puntata per sala Tokyo annullata.');

    update public.tokyo_game_players
    set stake_refunded_at = now()
    where game_id = p_game_id and user_id = v_player.user_id;
  end loop;

  select coalesce(nullif(username, ''), nullif(display_name, ''), 'L’organizzatore')
  into v_creator_name
  from public.profiles
  where id = v_game.creator_user_id;

  update public.tokyo_games
  set status = 'cancelled',
      phase = 'finished',
      completed_at = now(),
      last_message = 'Sala annullata dall’organizzatore: tutte le puntate sono state restituite.'
  where id = p_game_id;

  update public.user_notifications
  set title = 'TOKYO: SALA ANNULLATA',
      body = v_creator_name || ' ha annullato la sala Tokyo. Le puntate versate sono state rimborsate.'
  where reference_type = 'challenge'
    and reference_id = p_game_id
    and title = 'TOKYO: NUOVA PARTITA';

  return public.tokyo_state_json(p_game_id);
end;
$function$;

-- Repair already-issued notices that point to rooms which are no longer open.
update public.user_notifications n
set title = 'TOKYO: SALA ANNULLATA',
    body = coalesce(nullif(p.username, ''), nullif(p.display_name, ''), 'L’organizzatore') ||
      ' ha annullato la sala Tokyo. Le puntate versate sono state rimborsate.'
from public.tokyo_games g
left join public.profiles p on p.id = g.creator_user_id
where n.reference_type = 'challenge'
  and n.reference_id = g.id
  and n.title = 'TOKYO: NUOVA PARTITA'
  and g.status = 'cancelled';
