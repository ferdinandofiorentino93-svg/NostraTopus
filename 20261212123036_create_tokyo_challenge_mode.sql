-- NostraTopus: modalità multiplayer Tokyo (Mia / Mäxchen)
create table if not exists public.tokyo_games (
  id uuid primary key default gen_random_uuid(),
  creator_user_id uuid not null references public.profiles(id),
  target_opponents integer not null check (target_opponents between 1 and 200),
  stake integer not null check (stake > 0),
  pot integer not null default 0 check (pot >= 0),
  status text not null default 'open' check (status in ('open','active','completed','cancelled')),
  phase text not null default 'roll' check (phase in ('roll','announce','decision','finished')),
  current_turn_user_id uuid references public.profiles(id),
  claimed_value integer,
  claimed_by uuid references public.profiles(id),
  roll_die_one smallint check (roll_die_one between 1 and 6),
  roll_die_two smallint check (roll_die_two between 1 and 6),
  roll_by uuid references public.profiles(id),
  round_number integer not null default 1 check (round_number >= 1),
  winner_user_id uuid references public.profiles(id),
  last_message text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);
create table if not exists public.tokyo_game_players (
  game_id uuid not null references public.tokyo_games(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  seat integer not null check (seat >= 1),
  lives integer not null default 5 check (lives between 0 and 5),
  stake_paid integer not null check (stake_paid > 0),
  stake_refunded_at timestamptz,
  joined_at timestamptz not null default now(),
  eliminated_at timestamptz,
  primary key (game_id,user_id),
  unique (game_id,seat)
);
create index if not exists tokyo_games_status_created_idx on public.tokyo_games(status,created_at desc);
create index if not exists tokyo_players_user_game_idx on public.tokyo_game_players(user_id,game_id);
create index if not exists tokyo_players_game_alive_idx on public.tokyo_game_players(game_id,seat) where lives > 0;
alter table public.tokyo_games enable row level security;
alter table public.tokyo_game_players enable row level security;
revoke all on public.tokyo_games from public,anon,authenticated;
revoke all on public.tokyo_game_players from public,anon,authenticated;

create or replace function public.tokyo_value_rank(p_value integer)
returns integer language sql immutable strict set search_path = pg_catalog, public
as $function$
  select array_position(array[31,32,41,42,43,51,52,53,54,61,62,63,64,65,11,22,33,44,55,66,21]::integer[],p_value);
$function$;

create or replace function public.tokyo_next_player(p_game_id uuid,p_after_user_id uuid)
returns uuid language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_seat integer; v_next uuid;
begin
  select seat into v_seat from public.tokyo_game_players where game_id=p_game_id and user_id=p_after_user_id;
  select user_id into v_next from public.tokyo_game_players
    where game_id=p_game_id and lives>0 and seat>coalesce(v_seat,0) order by seat limit 1;
  if v_next is null then
    select user_id into v_next from public.tokyo_game_players
      where game_id=p_game_id and lives>0 order by seat limit 1;
  end if;
  return v_next;
end;
$function$;

create or replace function public.tokyo_state_json(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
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
  select * into v_game from public.tokyo_games where id=p_game_id;
  if not found then raise exception 'Partita Tokyo non trovata.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id',p.user_id,
    'username',coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),
    'seat',p.seat,'lives',p.lives,'eliminated',p.lives=0
  ) order by p.seat),'[]'::jsonb),count(*)
  into v_players,v_player_count
  from public.tokyo_game_players p join public.profiles pr on pr.id=p.user_id
  where p.game_id=p_game_id;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone') into v_current_name
    from public.profiles where id=v_game.current_turn_user_id;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone') into v_claimed_name
    from public.profiles where id=v_game.claimed_by;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone') into v_winner_name
    from public.profiles where id=v_game.winner_user_id;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone') into v_creator_name
    from public.profiles where id=v_game.creator_user_id;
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

create or replace function public.tokyo_complete_game(p_game_id uuid,p_winner_user_id uuid,p_message text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype;
begin
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found then raise exception 'Partita Tokyo non trovata.'; end if;
  if v_game.status='completed' then return; end if;
  if v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if not exists (select 1 from public.tokyo_game_players
    where game_id=p_game_id and user_id=p_winner_user_id and lives>0)
    then raise exception 'Il vincitore non è un partecipante ancora in gioco.'; end if;
  update public.bet_wallets set balance=balance+v_game.pot,updated_at=now()
    where user_id=p_winner_user_id;
  if not found then raise exception 'Portafoglio del vincitore non disponibile.'; end if;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (p_winner_user_id,v_game.pot,'payout',
    'Vittoria Tokyo: incasso dell’intero piatto da '||v_game.pot||' Aura.');
  update public.tokyo_games set status='completed',phase='finished',
    current_turn_user_id=null,winner_user_id=p_winner_user_id,completed_at=now(),
    last_message=p_message where id=p_game_id;
end;
$function$;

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
  select count(*) into v_available_opponents from public.profiles p
    join public.bet_wallets w on w.user_id=p.id where p.id<>v_user_id;
  select g.id into v_current_game_id from public.tokyo_games g
    join public.tokyo_game_players p on p.game_id=g.id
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

create or replace function public.get_tokyo_game_state(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null then raise exception 'Devi accedere per vedere la partita.'; end if;
  if not exists (select 1 from public.tokyo_game_players
    where game_id=p_game_id and user_id=auth.uid())
    then raise exception 'Non partecipi a questa partita Tokyo.'; end if;
  return public.tokyo_state_json(p_game_id);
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
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una sfida Tokyo.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_target_opponents is null or p_target_opponents<1 then raise exception 'Scegli almeno un avversario.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':tokyo-active',0));
  if exists (select 1 from public.tokyo_games g join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active'))
    then raise exception 'Hai già una partita Tokyo aperta o in corso.'; end if;
  select count(*) into v_available from public.profiles p
    join public.bet_wallets w on w.user_id=p.id where p.id<>v_user_id;
  if p_target_opponents>v_available then
    raise exception 'Il numero di avversari supera quello dei Topoloni disponibili.';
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
  return public.tokyo_state_json(v_game_id);
end;
$function$;

create or replace function public.join_tokyo_game(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.tokyo_games%rowtype;
  v_balance integer;
  v_player_count integer;
  v_seat integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti a Tokyo.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':tokyo-active',0));
  if exists (select 1 from public.tokyo_games g join public.tokyo_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active'))
    then raise exception 'Hai già una partita Tokyo aperta o in corso.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Questa sala Tokyo non è più disponibile.'; end if;
  if v_game.creator_user_id=v_user_id then raise exception 'Non puoi unirti alla tua stessa sala.'; end if;
  select count(*),coalesce(max(seat),0)+1 into v_player_count,v_seat
    from public.tokyo_game_players where game_id=p_game_id;
  if v_player_count>=v_game.target_opponents+1 then raise exception 'La sala ha già raggiunto il numero massimo di giocatori.'; end if;
  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;
  update public.bet_wallets set balance=balance-v_game.stake,updated_at=now() where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_user_id,-v_game.stake,'wager','Puntata versata per una partita Tokyo.');
  insert into public.tokyo_game_players(game_id,user_id,seat,lives,stake_paid)
    values (p_game_id,v_user_id,v_seat,5,v_game.stake);
  update public.tokyo_games set pot=pot+v_game.stake,
    last_message=coalesce((select username from public.profiles where id=v_user_id),'Un Topolone')||' si è unito alla sala.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.start_tokyo_game(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype; v_player_count integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per avviare Tokyo.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Questa sala non è in attesa di avvio.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo l’organizzatore può avviare la partita.'; end if;
  select count(*) into v_player_count from public.tokyo_game_players where game_id=p_game_id;
  if v_player_count<>v_game.target_opponents+1 then
    raise exception using message='Per avviare servono tutti i '||(v_game.target_opponents+1)::text||' giocatori selezionati.';
  end if;
  update public.tokyo_games set status='active',phase='roll',
    current_turn_user_id=v_game.creator_user_id,started_at=now(),round_number=1,
    last_message='La partita è iniziata. L’organizzatore lancia per primo.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.cancel_tokyo_game(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype; v_player record;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare la sala.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Puoi annullare solo una sala non ancora iniziata.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo l’organizzatore può annullare la sala.'; end if;
  for v_player in select user_id,stake_paid from public.tokyo_game_players
    where game_id=p_game_id and stake_refunded_at is null for update
  loop
    update public.bet_wallets set balance=balance+v_player.stake_paid,updated_at=now()
      where user_id=v_player.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (v_player.user_id,v_player.stake_paid,'refund','Rimborso della puntata per sala Tokyo annullata.');
    update public.tokyo_game_players set stake_refunded_at=now()
      where game_id=p_game_id and user_id=v_player.user_id;
  end loop;
  update public.tokyo_games set status='cancelled',phase='finished',completed_at=now(),
    last_message='Sala annullata dall’organizzatore: tutte le puntate sono state restituite.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.tokyo_roll_dice(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype; v_die_one integer; v_die_two integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per lanciare i dadi.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if v_game.phase<>'roll' or v_game.current_turn_user_id<>auth.uid()
    then raise exception 'Non è il tuo turno di lanciare i dadi.'; end if;
  v_die_one:=floor(random()*6)::integer+1;
  v_die_two:=floor(random()*6)::integer+1;
  update public.tokyo_games set roll_die_one=v_die_one,roll_die_two=v_die_two,
    roll_by=auth.uid(),phase='announce',
    last_message='Il giocatore di turno ha lanciato i dadi e deve annunciare il risultato.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.tokyo_announce(p_game_id uuid,p_claim integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype; v_next uuid; v_rank integer; v_previous_rank integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annunciare il tiro.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if v_game.phase<>'announce' or v_game.roll_by<>auth.uid() then raise exception 'Non hai un lancio da annunciare.'; end if;
  v_rank:=public.tokyo_value_rank(p_claim);
  if v_rank is null then raise exception 'Combinazione di dadi non valida.'; end if;
  if v_game.claimed_value is not null then
    v_previous_rank:=public.tokyo_value_rank(v_game.claimed_value);
    if v_rank<=v_previous_rank then raise exception 'Devi annunciare un valore superiore a quello precedente.'; end if;
  end if;
  v_next:=public.tokyo_next_player(p_game_id,auth.uid());
  if v_next is null then raise exception 'Non ci sono altri giocatori ancora in gara.'; end if;
  update public.tokyo_games set claimed_value=p_claim,claimed_by=auth.uid(),
    current_turn_user_id=v_next,phase='decision',
    last_message=coalesce((select username from public.profiles where id=auth.uid()),'Un Topolone')||
      ' ha annunciato '||case when p_claim=21 then 'TOKYO (21)' else p_claim::text end||'.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.tokyo_accept(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare v_game public.tokyo_games%rowtype; v_lives integer; v_alive integer; v_next uuid; v_winner uuid;
begin
  if auth.uid() is null then raise exception 'Devi accedere per accettare il tiro.'; end if;
  select * into v_game from public.tokyo_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  if v_game.phase<>'decision' or v_game.current_turn_user_id<>auth.uid() then raise exception 'Non sei tu a dover decidere.'; end if;
  if v_game.claimed_value=21 then
    update public.tokyo_game_players set lives=lives-1,
      eliminated_at=case when lives-1=0 then now() else null end
      where game_id=p_game_id and user_id=auth.uid() and lives>0 returning lives into v_lives;
    if not found then raise exception 'Non hai più vite disponibili.'; end if;
    select count(*) into v_alive from public.tokyo_game_players where game_id=p_game_id and lives>0;
    if v_alive=1 then
      select user_id into v_winner from public.tokyo_game_players where game_id=p_game_id and lives>0;
      perform public.tokyo_complete_game(p_game_id,v_winner,
        'Tokyo accettato: chi ha accettato ha perso una vita. La partita è terminata.');
      return public.tokyo_state_json(p_game_id);
    end if;
    if v_lives>0 then v_next:=auth.uid(); else v_next:=public.tokyo_next_player(p_game_id,auth.uid()); end if;
    update public.tokyo_games set phase='roll',current_turn_user_id=v_next,
      claimed_value=null,claimed_by=null,roll_die_one=null,roll_die_two=null,roll_by=null,
      round_number=round_number+1,
      last_message=case when v_lives>0 then 'Tokyo accettato: hai perso una vita. Inizi una nuova mano.'
        else 'Tokyo accettato: sei stato eliminato. La mano riparte dal giocatore successivo.' end
      where id=p_game_id;
  else
    update public.tokyo_games set phase='roll',current_turn_user_id=auth.uid(),
      roll_die_one=null,roll_die_two=null,roll_by=null,
      last_message='Annuncio accettato: ora devi lanciare e annunciare un valore superiore.'
      where id=p_game_id;
  end if;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

create or replace function public.tokyo_challenge(p_game_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  v_game public.tokyo_games%rowtype; v_actual integer; v_actual_rank integer; v_claim_rank integer;
  v_loser uuid; v_penalty integer; v_lives integer; v_alive integer; v_next uuid; v_winner uuid; v_message text;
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
    v_loser:=v_game.claimed_by; v_penalty:=1;
    v_message:='Bluff scoperto: '||coalesce((select username from public.profiles where id=v_loser),'Il giocatore precedente')||' perde una vita.';
  else
    v_loser:=auth.uid(); v_penalty:=case when v_game.claimed_value=21 and v_actual=21 then 2 else 1 end;
    v_message:=case when v_game.claimed_value=21 and v_actual=21
      then 'Tokyo autentico: chi ha contestato perde due vite.'
      else 'Annuncio veritiero: chi ha contestato perde una vita.' end;
  end if;
  update public.tokyo_game_players set lives=greatest(0,lives-v_penalty),
    eliminated_at=case when lives-v_penalty<=0 then now() else null end
    where game_id=p_game_id and user_id=v_loser and lives>0 returning lives into v_lives;
  if not found then raise exception 'Il giocatore da penalizzare non è più in gara.'; end if;
  select count(*) into v_alive from public.tokyo_game_players where game_id=p_game_id and lives>0;
  if v_alive=1 then
    select user_id into v_winner from public.tokyo_game_players where game_id=p_game_id and lives>0;
    perform public.tokyo_complete_game(p_game_id,v_winner,v_message||' La partita è terminata.');
    return public.tokyo_state_json(p_game_id);
  end if;
  if exists (select 1 from public.tokyo_game_players
    where game_id=p_game_id and user_id=auth.uid() and lives>0)
    then v_next:=auth.uid();
    else v_next:=public.tokyo_next_player(p_game_id,auth.uid());
  end if;
  update public.tokyo_games set phase='roll',current_turn_user_id=v_next,
    claimed_value=null,claimed_by=null,roll_die_one=null,roll_die_two=null,roll_by=null,
    round_number=round_number+1,last_message=v_message||' Inizia una nuova mano.'
    where id=p_game_id;
  return public.tokyo_state_json(p_game_id);
end;
$function$;

revoke all on function public.tokyo_value_rank(integer) from public,anon,authenticated;
revoke all on function public.tokyo_next_player(uuid,uuid) from public,anon,authenticated;
revoke all on function public.tokyo_state_json(uuid) from public,anon,authenticated;
revoke all on function public.tokyo_complete_game(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.get_tokyo_lobby() from public,anon,authenticated;
revoke all on function public.get_tokyo_game_state(uuid) from public,anon,authenticated;
revoke all on function public.create_tokyo_game(integer,integer) from public,anon,authenticated;
revoke all on function public.join_tokyo_game(uuid) from public,anon,authenticated;
revoke all on function public.start_tokyo_game(uuid) from public,anon,authenticated;
revoke all on function public.cancel_tokyo_game(uuid) from public,anon,authenticated;
revoke all on function public.tokyo_roll_dice(uuid) from public,anon,authenticated;
revoke all on function public.tokyo_announce(uuid,integer) from public,anon,authenticated;
revoke all on function public.tokyo_accept(uuid) from public,anon,authenticated;
revoke all on function public.tokyo_challenge(uuid) from public,anon,authenticated;
grant execute on function public.get_tokyo_lobby() to authenticated;
grant execute on function public.get_tokyo_game_state(uuid) to authenticated;
grant execute on function public.create_tokyo_game(integer,integer) to authenticated;
grant execute on function public.join_tokyo_game(uuid) to authenticated;
grant execute on function public.start_tokyo_game(uuid) to authenticated;
grant execute on function public.cancel_tokyo_game(uuid) to authenticated;
grant execute on function public.tokyo_roll_dice(uuid) to authenticated;
grant execute on function public.tokyo_announce(uuid,integer) to authenticated;
grant execute on function public.tokyo_accept(uuid) to authenticated;
grant execute on function public.tokyo_challenge(uuid) to authenticated;
