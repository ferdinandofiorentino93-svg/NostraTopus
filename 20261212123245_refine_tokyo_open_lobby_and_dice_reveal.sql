-- Refine Tokyo availability and make challenged dice visible to all players.
create or replace function public.get_tokyo_lobby()
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_open_games jsonb;
  v_recent_games jsonb;
  v_current_game_id uuid;
  v_balance integer:=0;
  v_available_opponents integer:=0;
begin
  if v_user_id is null then raise exception 'Devi accedere per giocare a Tokyo.'; end if;
  select coalesce(balance,0) into v_balance from public.bet_wallets where user_id=v_user_id;
  select count(*) into v_available_opponents
  from public.profiles p
  join public.bet_wallets w on w.user_id=p.id
  where p.id<>v_user_id
    and not exists (
      select 1 from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id=gp.game_id
      where gp.user_id=p.id and gg.status in ('open','active')
    );

  select g.id into v_current_game_id
  from public.tokyo_games g join public.tokyo_game_players p on p.game_id=g.id
  where p.user_id=v_user_id and g.status in ('open','active')
  order by g.created_at desc limit 1;

  select coalesce(jsonb_agg(public.tokyo_state_json(g.id) order by g.created_at desc),'[]'::jsonb)
  into v_open_games from public.tokyo_games g where g.status='open';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,'status',g.status,'stake',g.stake,'pot',g.pot,
    'target_players',g.target_opponents+1,
    'player_count',(select count(*) from public.tokyo_game_players p where p.game_id=g.id),
    'winner_user_id',g.winner_user_id,
    'winner_name',coalesce(nullif(w.username,''),nullif(w.display_name,''),'Topolone'),
    'last_message',g.last_message,'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_recent_games
  from (
    select g.* from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('completed','cancelled')
    order by g.created_at desc limit 12
  ) g left join public.profiles w on w.id=g.winner_user_id;

  return jsonb_build_object(
    'open_games',v_open_games,'recent_games',v_recent_games,
    'current_game_id',v_current_game_id,'wallet_balance',v_balance,
    'available_opponents',v_available_opponents
  );
end;
$function$;

create or replace function public.create_tokyo_game(p_stake integer,p_target_opponents integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_available integer;
  v_game_id uuid;
  v_creator_name text;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una sfida Tokyo.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_target_opponents is null or p_target_opponents<1 then raise exception 'Scegli almeno un avversario.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':tokyo-active',0));
  if exists (
    select 1 from public.tokyo_games g join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then raise exception 'Hai già una partita Tokyo aperta o in corso.'; end if;

  select count(*) into v_available
  from public.profiles p join public.bet_wallets w on w.user_id=p.id
  where p.id<>v_user_id
    and not exists (
      select 1 from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id=gp.game_id
      where gp.user_id=p.id and gg.status in ('open','active')
    );
  if p_target_opponents>v_available then
    raise exception 'Il numero di avversari supera quello dei Topoloni attualmente liberi.';
  end if;

  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;
  update public.bet_wallets set balance=balance-p_stake,updated_at=now() where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_user_id,-p_stake,'wager','Puntata versata per una partita Tokyo.');
  insert into public.tokyo_games(creator_user_id,target_opponents,stake,pot)
    values (v_user_id,p_target_opponents,p_stake,p_stake) returning id into v_game_id;
  insert into public.tokyo_game_players(game_id,user_id,seat,lives,stake_paid)
    values (v_game_id,v_user_id,1,5,p_stake);

  select coalesce(nullif(username,''),nullif(display_name,''),'Un Topolone')
  into v_creator_name from public.profiles where id=v_user_id;

  insert into public.user_notifications(
    user_id,notification_type,title,body,reference_type,reference_id
  )
  select p.id,'challenge','TOKYO: NUOVA PARTITA',
    v_creator_name||' ha aperto una partita Tokyo. Puntata: '||p_stake||
    ' Aura a testa · Posti: '||(p_target_opponents+1)||'. Entra nella modalità Sfida per unirti.',
    'challenge',v_game_id
  from public.profiles p
  join public.bet_wallets w on w.user_id=p.id
  where p.id<>v_user_id
    and not exists (
      select 1 from public.tokyo_game_players gp
      join public.tokyo_games gg on gg.id=gp.game_id
      where gp.user_id=p.id and gg.status in ('open','active')
    );

  return public.tokyo_state_json(v_game_id);
end;
$function$;

create or replace function public.tokyo_challenge(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype;
  v_actual integer;
  v_actual_rank integer;
  v_claim_rank integer;
  v_loser uuid;
  v_penalty integer;
  v_lives integer;
  v_alive integer;
  v_next uuid;
  v_winner uuid;
  v_message text;
begin
  if auth.uid() is null then raise exception 'Devi accedere per contestare il tiro.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if v_game.phase<>'decision' or v_game.current_turn_user_id<>auth.uid() then raise exception 'Non sei tu a dover decidere.'; end if;
  v_actual:=greatest(v_game.roll_die_one,v_game.roll_die_two)::integer*10+
    least(v_game.roll_die_one,v_game.roll_die_two)::integer;
  v_actual_rank:=public.tokyo_value_rank(v_actual);
  v_claim_rank:=public.tokyo_value_rank(v_game.claimed_value);
  if v_actual_rank<v_claim_rank then
    v_loser:=v_game.claimed_by;
    v_penalty:=1;
    v_message:='Bluff scoperto: '||
      coalesce((select username from public.profiles where id=v_loser),'Il giocatore precedente')||
      ' perde una vita.';
  else
    v_loser:=auth.uid();
    v_penalty:=case when v_game.claimed_value=21 and v_actual=21 then 2 else 1 end;
    v_message:=case when v_game.claimed_value=21 and v_actual=21
      then 'Tokyo autentico: chi ha contestato perde due vite.'
      else 'Annuncio veritiero: chi ha contestato perde una vita.' end;
  end if;
  v_message:=v_message||' Dadi rivelati: '||v_game.roll_die_one||' e '||v_game.roll_die_two||'.';

  update public.tokyo_game_players
  set lives=greatest(0,lives-v_penalty),
      eliminated_at=case when lives-v_penalty<=0 then now() else null end
  where game_id=p_game_id and user_id=v_loser and lives>0
  returning lives into v_lives;
  if not found then raise exception 'Il giocatore da penalizzare non è più in gara.'; end if;

  select count(*) into v_alive from public.tokyo_game_players where game_id=p_game_id and lives>0;
  if v_alive=1 then
    select user_id into v_winner from public.tokyo_game_players where game_id=p_game_id and lives>0;
    perform public.tokyo_complete_game(p_game_id,v_winner,v_message||' La partita è terminata.');
    return public.tokyo_state_json(p_game_id);
  end if;

  if exists (select 1 from public.tokyo_game_players where game_id=p_game_id and user_id=auth.uid() and lives>0)
    then v_next:=auth.uid();
    else v_next:=public.tokyo_next_player(p_game_id,auth.uid());
  end if;

  update public.tokyo_games
  set phase='roll',current_turn_user_id=v_next,
      claimed_value=null,claimed_by=null,roll_die_one=null,roll_die_two=null,roll_by=null,
      round_number=round_number+1,last_message=v_message||' Inizia una nuova mano.'
  where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;
