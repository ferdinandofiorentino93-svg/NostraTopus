drop function if exists public._test_apply_migration_probe();


create or replace function public.uno_resign(p_game_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
  v_rec record;
  v_winner_player_id uuid;
  v_winner_user_id uuid;
  v_winner_name text;
  v_winner_count integer := 0;
  v_share integer := 0;
  v_remainder integer := 0;
  v_index integer := 0;
  v_amount integer := 0;
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare la partita.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status <> 'active' then raise exception 'Non c’è una partita UNO attiva da abbandonare.'; end if;
  select * into v_player from public.uno_game_players
  where game_id=p_game_id and user_id=auth.uid() and not is_bot for update;
  if not found then raise exception 'Non partecipi a questa partita UNO.'; end if;

  if v_game.mode = 'computer' then
    select id,username into v_winner_player_id,v_winner_name
    from public.uno_game_players where game_id=p_game_id and is_bot order by seat limit 1;
    if not found then raise exception 'Non è stato trovato l’avversario CPU.'; end if;
    update public.uno_games
    set status='completed',phase='play',winner_player_id=v_winner_player_id,
        winner_user_id=null,winner_name=v_winner_name,completed_at=now(),
        last_message=v_player.username||' ha abbandonato: la puntata di '||
          v_game.stake||' Aura è persa. Vince '||v_winner_name||'.'
    where id=p_game_id;
  else
    select count(*) into v_winner_count from public.uno_game_players
    where game_id=p_game_id and not is_bot and user_id is not null and user_id<>auth.uid();
    if v_winner_count=0 then raise exception 'Non ci sono avversari rimasti a cui assegnare il piatto.'; end if;
    v_share := v_game.pot / v_winner_count;
    v_remainder := mod(v_game.pot,v_winner_count);
    select (array_agg(id order by seat))[1],
           case when count(*)=1 then (array_agg(user_id order by seat))[1] else null end,
           string_agg(username,' e ' order by seat)
    into v_winner_player_id,v_winner_user_id,v_winner_name
    from public.uno_game_players
    where game_id=p_game_id and not is_bot and user_id is not null and user_id<>auth.uid();
    for v_rec in
      select user_id,username,seat from public.uno_game_players
      where game_id=p_game_id and not is_bot and user_id is not null and user_id<>auth.uid()
      order by seat for update
    loop
      v_index := v_index+1;
      v_amount := v_share + case when v_index<=v_remainder then 1 else 0 end;
      if v_amount>0 then
        update public.bet_wallets set balance=balance+v_amount,updated_at=now() where user_id=v_rec.user_id;
        if not found then raise exception 'Portafoglio non disponibile per %.',v_rec.username; end if;
        insert into public.bet_transactions(user_id,amount,transaction_type,note)
        values (v_rec.user_id,v_amount,'payout',
          'UNO: quota del piatto assegnata dopo l’abbandono di '||v_player.username||'.');
      end if;
    end loop;
    update public.uno_games
    set status='completed',phase='play',winner_player_id=v_winner_player_id,
        winner_user_id=v_winner_user_id,winner_name=v_winner_name,completed_at=now(),
        last_message=v_player.username||' ha abbandonato e perde la puntata. Il piatto di '||
          v_game.pot||' Aura è stato diviso tra: '||v_winner_name||'.'
    where id=p_game_id;
  end if;
  return public.uno_state_json(p_game_id);
end;
$$;

create or replace function public.risk_resign(p_game_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
  v_rec record;
  v_winner_user_id uuid;
  v_winner_name text;
  v_winner_count integer := 0;
  v_share integer := 0;
  v_remainder integer := 0;
  v_index integer := 0;
  v_amount integer := 0;
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare la partita.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status <> 'active' then raise exception 'Non c’è una partita Risiko attiva da abbandonare.'; end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and not is_bot for update;
  if not found then raise exception 'Non partecipi a questa partita Risiko.'; end if;

  if v_game.mode='computer' then
    select count(*) into v_winner_count from public.risk_game_players
    where game_id=p_game_id and is_bot and is_alive;
    if v_winner_count=0 then raise exception 'Non è stato trovato un avversario CPU ancora in gara.'; end if;
    select string_agg(username,' e ' order by seat) into v_winner_name
    from public.risk_game_players where game_id=p_game_id and is_bot and is_alive;
    update public.risk_game_players set is_alive=false where game_id=p_game_id and user_id=auth.uid();
    update public.risk_games set status='completed',winner_user_id=null,winner_name=v_winner_name,
      completed_at=now(),last_message=v_player.username||' ha abbandonato e perde la puntata di '||
      v_game.stake||' Aura. Vince la CPU: '||v_winner_name||'.' where id=p_game_id;
  else
    select count(*) into v_winner_count from public.risk_game_players
    where game_id=p_game_id and not is_bot and user_id is not null
      and user_id<>auth.uid() and is_alive;
    if v_winner_count=0 then raise exception 'Non ci sono avversari ancora in gara a cui assegnare il piatto.'; end if;
    v_share := v_game.pot / v_winner_count;
    v_remainder := mod(v_game.pot,v_winner_count);
    select case when count(*)=1 then (array_agg(user_id order by seat))[1] else null end,
           string_agg(username,' e ' order by seat)
    into v_winner_user_id,v_winner_name
    from public.risk_game_players where game_id=p_game_id and not is_bot
      and user_id is not null and user_id<>auth.uid() and is_alive;
    update public.risk_game_players set is_alive=false where game_id=p_game_id and user_id=auth.uid();
    for v_rec in
      select user_id,username,seat from public.risk_game_players
      where game_id=p_game_id and not is_bot and user_id is not null
        and user_id<>auth.uid() and is_alive order by seat for update
    loop
      v_index := v_index+1;
      v_amount := v_share + case when v_index<=v_remainder then 1 else 0 end;
      if v_amount>0 then
        update public.bet_wallets set balance=balance+v_amount,updated_at=now() where user_id=v_rec.user_id;
        if not found then raise exception 'Portafoglio non disponibile per %.',v_rec.username; end if;
        insert into public.bet_transactions(user_id,amount,transaction_type,note)
        values (v_rec.user_id,v_amount,'payout',
          'Risiko: quota del piatto assegnata dopo l’abbandono di '||v_player.username||'.');
      end if;
    end loop;
    update public.risk_games set status='completed',winner_user_id=v_winner_user_id,
      winner_name=v_winner_name,completed_at=now(),
      last_message=v_player.username||' ha abbandonato e perde la puntata. Il piatto di '||
      v_game.pot||' Aura è stato diviso tra i giocatori rimasti: '||v_winner_name||'.'
    where id=p_game_id;
  end if;
  return public.risk_state_json(p_game_id);
end;
$$;

create or replace function public.tokyo_resign(p_game_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_game public.tokyo_games%rowtype;
  v_player public.tokyo_game_players%rowtype;
  v_rec record;
  v_winner_user_id uuid;
  v_winner_name text;
  v_winner_count integer := 0;
  v_share integer := 0;
  v_remainder integer := 0;
  v_index integer := 0;
  v_amount integer := 0;
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare Tokyo.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status <> 'active' then raise exception 'Non c’è una partita Tokyo attiva da abbandonare.'; end if;
  select * into v_player from public.tokyo_game_players
  where game_id=p_game_id and user_id=auth.uid() and lives>0 for update;
  if not found then raise exception 'Non sei più in gara in questa partita Tokyo.'; end if;
  select count(*) into v_winner_count from public.tokyo_game_players
  where game_id=p_game_id and user_id<>auth.uid() and lives>0;
  if v_winner_count=0 then raise exception 'Non ci sono avversari ancora in gara a cui assegnare il piatto.'; end if;
  v_share := v_game.pot / v_winner_count;
  v_remainder := mod(v_game.pot,v_winner_count);
  select case when count(*)=1 then (array_agg(tp.user_id order by tp.seat))[1] else null end,
         string_agg(coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),' e ' order by tp.seat)
  into v_winner_user_id,v_winner_name
  from public.tokyo_game_players tp join public.profiles pr on pr.id=tp.user_id
  where tp.game_id=p_game_id and tp.user_id<>auth.uid() and tp.lives>0;
  update public.tokyo_game_players set lives=0,eliminated_at=now()
  where game_id=p_game_id and user_id=auth.uid();
  for v_rec in
    select tp.user_id,coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone') as username,tp.seat
    from public.tokyo_game_players tp join public.profiles pr on pr.id=tp.user_id
    where tp.game_id=p_game_id and tp.user_id<>auth.uid() and tp.lives>0
    order by tp.seat for update of tp
  loop
    v_index := v_index+1;
    v_amount := v_share + case when v_index<=v_remainder then 1 else 0 end;
    if v_amount>0 then
      update public.bet_wallets set balance=balance+v_amount,updated_at=now() where user_id=v_rec.user_id;
      if not found then raise exception 'Portafoglio non disponibile per %.',v_rec.username; end if;
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (v_rec.user_id,v_amount,'payout',
        'Tokyo: quota del piatto assegnata dopo l’abbandono di '||v_player.user_id::text||'.');
    end if;
  end loop;
  update public.tokyo_games set status='completed',phase='finished',current_turn_user_id=null,
    winner_user_id=v_winner_user_id,completed_at=now(),
    last_message=(select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
      from public.profiles where id=auth.uid())||
      ' ha abbandonato e perde la puntata. Il piatto di '||v_game.pot||
      ' Aura è stato diviso tra i giocatori rimasti: '||v_winner_name||'.'
  where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$$;

create or replace function public.poker_resign(p_game_id uuid)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, public
as $$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_winner_seats integer[];
  v_winner_names text;
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare il tavolo Poker.'; end if;
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status <> 'active' then raise exception 'Non c’è una partita Poker attiva da abbandonare.'; end if;
  select * into v_player from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid() and not is_bot for update;
  if not found then raise exception 'Non partecipi a questo tavolo Poker.'; end if;
  select array_agg(seat order by seat),string_agg(username,' e ' order by seat)
  into v_winner_seats,v_winner_names
  from public.poker_game_players
  where game_id=p_game_id and seat<>v_player.seat and not folded;
  if coalesce(cardinality(v_winner_seats),0)=0 then
    raise exception 'Non ci sono avversari ancora in gara a cui assegnare il piatto.';
  end if;
  update public.poker_game_players set chips=0,folded=true,street_commitment=0,
    hand_commitment=0,all_in=false,acted=true,can_raise=false where id=v_player.id;
  perform public.poker_complete_game(p_game_id,v_winner_seats,'Ritiro',
    v_player.username||' ha abbandonato e perde il buy-in. Il piatto è assegnato ai giocatori rimasti: '||
    v_winner_names||'.');
  return public.poker_state_json(p_game_id);
end;
$$;

revoke all on function public.uno_resign(uuid) from public, anon;
revoke all on function public.risk_resign(uuid) from public, anon;
revoke all on function public.tokyo_resign(uuid) from public, anon;
revoke all on function public.poker_resign(uuid) from public, anon;
grant execute on function public.uno_resign(uuid) to authenticated;
grant execute on function public.risk_resign(uuid) to authenticated;
grant execute on function public.tokyo_resign(uuid) to authenticated;
grant execute on function public.poker_resign(uuid) to authenticated;
