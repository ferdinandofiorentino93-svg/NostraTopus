-- Directly join an open Tokyo room when the player opens its invitation.
-- The room preview rejects closed/full rooms; the join RPC rechecks under row lock,
-- charges the stake once, and gives a specific error if the room changed meanwhile.

create or replace function public.get_tokyo_room_preview(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype;
  v_player_count integer;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per aprire una stanza Tokyo.'
      using errcode = '42501';
  end if;

  select * into v_game
  from public.tokyo_games
  where id = p_game_id;

  if not found then
    return jsonb_build_object(
      'available', false,
      'status', 'missing',
      'last_message', 'La stanza Tokyo non esiste più.'
    );
  end if;

  if v_game.status <> 'open' then
    return jsonb_build_object(
      'available', false,
      'status', v_game.status,
      'last_message', v_game.last_message
    );
  end if;

  select count(*) into v_player_count
  from public.tokyo_game_players
  where game_id = p_game_id;

  if v_player_count >= v_game.target_opponents + 1 then
    return jsonb_build_object(
      'available', false,
      'status', 'full',
      'last_message', 'La sala ha già raggiunto il numero massimo di giocatori.'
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

create or replace function public.join_tokyo_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_game public.tokyo_games%rowtype;
  v_balance integer;
  v_player_count integer;
  v_seat integer;
  v_macumba_applied boolean := false;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per unirti a Tokyo.'
      using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text || ':tokyo-active', 0));

  if exists (
    select 1
    from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id = g.id
    where p.user_id = v_user_id and g.status in ('open', 'active')
  ) then
    raise exception 'Hai già una partita Tokyo aperta o in corso.';
  end if;

  select * into v_game
  from public.tokyo_games
  where id = p_game_id
  for update;

  if not found then
    raise exception 'La stanza Tokyo non esiste più.';
  end if;
  if v_game.status = 'cancelled' then
    raise exception 'La stanza Tokyo è stata annullata dall’organizzatore. Le puntate versate sono state rimborsate.';
  end if;
  if v_game.status = 'active' then
    raise exception 'La partita Tokyo è già iniziata e non accetta altri partecipanti.';
  end if;
  if v_game.status = 'completed' then
    raise exception 'La partita Tokyo è già terminata.';
  end if;
  if v_game.status <> 'open' then
    raise exception 'Questa sala Tokyo non è più disponibile.';
  end if;

  if v_game.creator_user_id = v_user_id then
    raise exception 'Non puoi unirti alla tua stessa sala.';
  end if;

  select count(*), coalesce(max(seat), 0) + 1
  into v_player_count, v_seat
  from public.tokyo_game_players
  where game_id = p_game_id;

  if v_player_count >= v_game.target_opponents + 1 then
    raise exception 'La sala Tokyo ha già raggiunto il numero massimo di giocatori.';
  end if;

  select balance into v_balance
  from public.bet_wallets
  where user_id = v_user_id
  for update;

  if not found then
    raise exception 'Portafoglio Aura non disponibile.';
  end if;
  if v_balance < v_game.stake then
    raise exception 'Non hai Aura sufficienti per entrare nella stanza Tokyo.';
  end if;

  update public.bet_wallets
  set balance = balance - v_game.stake, updated_at = now()
  where user_id = v_user_id;

  insert into public.bet_transactions(user_id, amount, transaction_type, note)
  values (v_user_id, -v_game.stake, 'wager', 'Puntata versata per una partita Tokyo.');

  v_macumba_applied := private.user_has_active_macumba(v_user_id);

  insert into public.tokyo_game_players(
    game_id, user_id, seat, lives, stake_paid, macumba_applied
  )
  values (
    p_game_id,
    v_user_id,
    v_seat,
    case when v_macumba_applied then 4 else 5 end,
    v_game.stake,
    v_macumba_applied
  );

  update public.tokyo_games
  set pot = pot + v_game.stake,
      last_message = coalesce(
        (select username from public.profiles where id = v_user_id),
        'Un Topolone'
      ) || ' si è unito alla sala.'
  where id = p_game_id;

  return public.tokyo_state_json(p_game_id);
end;
$function$;

revoke all on function public.join_tokyo_game(uuid) from public, anon;
grant execute on function public.join_tokyo_game(uuid) to authenticated;
