
-- NostraTopus: Battaglia Navale (computer and two-player multiplayer).
-- Fleet placement and shots are always server-validated. State RPCs expose only
-- the requesting player's own fleet and the two public shot histories.

create table if not exists public.battleship_games (
  id uuid primary key default gen_random_uuid(),
  creator_user_id uuid not null references public.profiles(id),
  mode text not null check (mode in ('multiplayer','computer')),
  stake integer not null check (stake > 0),
  pot integer not null default 0 check (pot >= 0),
  status text not null default 'open'
    check (status in ('open','setup','active','completed','cancelled')),
  current_seat integer not null default 1 check (current_seat in (1,2)),
  turn_number integer not null default 0 check (turn_number >= 0),
  winner_user_id uuid references public.profiles(id),
  winner_name text not null default '',
  last_message text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.battleship_game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.battleship_games(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  username text not null,
  is_bot boolean not null default false,
  seat integer not null check (seat in (1,2)),
  fleet jsonb not null default '[]'::jsonb,
  is_ready boolean not null default false,
  stake_paid integer not null default 0 check (stake_paid >= 0),
  joined_at timestamptz not null default now(),
  unique(game_id, seat),
  unique(game_id, user_id),
  check ((is_bot and user_id is null) or (not is_bot and user_id is not null))
);

create table if not exists public.battleship_shots (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.battleship_games(id) on delete cascade,
  shooter_seat integer not null check (shooter_seat in (1,2)),
  target_seat integer not null check (target_seat in (1,2)),
  cell integer not null check (cell between 0 and 99),
  result text not null check (result in ('hit','miss')),
  created_at timestamptz not null default now(),
  check (shooter_seat <> target_seat),
  unique(game_id, shooter_seat, cell)
);

create index if not exists battleship_players_user_game_idx
  on public.battleship_game_players(user_id, game_id);
create index if not exists battleship_games_status_created_idx
  on public.battleship_games(status, created_at desc);
create index if not exists battleship_shots_game_seat_idx
  on public.battleship_shots(game_id, shooter_seat, created_at);

alter table public.battleship_games enable row level security;
alter table public.battleship_game_players enable row level security;
alter table public.battleship_shots enable row level security;
revoke all on public.battleship_games from public, anon, authenticated;
revoke all on public.battleship_game_players from public, anon, authenticated;
revoke all on public.battleship_shots from public, anon, authenticated;

create or replace function private.battleship_validate_fleet(p_fleet jsonb)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $function$
declare
  v_expected record;
  v_ship jsonb;
  v_cells integer[];
  v_all_cells integer[] := array[]::integer[];
  v_count integer;
  v_min integer;
  v_max integer;
  v_rows integer;
  v_cols integer;
begin
  if p_fleet is null or jsonb_typeof(p_fleet) <> 'array'
     or jsonb_array_length(p_fleet) <> 5 then
    return false;
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_fleet) item(value)
    where coalesce(item.value->>'id','') not in
      ('carrier','battleship','cruiser','submarine','destroyer')
       or jsonb_typeof(item.value->'cells') <> 'array'
  ) then
    return false;
  end if;

  if (
    select count(distinct item.value->>'id')
    from jsonb_array_elements(p_fleet) item(value)
  ) <> 5 then
    return false;
  end if;

  for v_expected in
    select * from (values
      ('carrier'::text,5),
      ('battleship'::text,4),
      ('cruiser'::text,3),
      ('submarine'::text,3),
      ('destroyer'::text,2)
    ) as ships(ship_id,ship_size)
  loop
    select item.value into v_ship
    from jsonb_array_elements(p_fleet) item(value)
    where item.value->>'id'=v_expected.ship_id
    limit 1;

    if v_ship is null or jsonb_array_length(v_ship->'cells') <> v_expected.ship_size then
      return false;
    end if;

    select
      array_agg(distinct (cell.value #>> '{}')::integer order by (cell.value #>> '{}')::integer),
      count(distinct (cell.value #>> '{}')::integer),
      min((cell.value #>> '{}')::integer),
      max((cell.value #>> '{}')::integer),
      count(distinct ((cell.value #>> '{}')::integer / 10)),
      count(distinct ((cell.value #>> '{}')::integer % 10))
    into v_cells,v_count,v_min,v_max,v_rows,v_cols
    from jsonb_array_elements(v_ship->'cells') cell(value);

    if v_count <> v_expected.ship_size
       or v_min < 0 or v_max > 99
       or not (
         (v_rows=1 and v_max-v_min=v_expected.ship_size-1)
         or
         (v_cols=1 and v_max-v_min=(v_expected.ship_size-1)*10)
       ) then
      return false;
    end if;

    if exists (
      select 1 from unnest(v_cells) c(cell)
      where c.cell = any(v_all_cells)
    ) then
      return false;
    end if;
    v_all_cells := v_all_cells || v_cells;
  end loop;

  return cardinality(v_all_cells)=17;
exception when others then
  return false;
end;
$function$;

revoke all on function private.battleship_validate_fleet(jsonb) from public, anon, authenticated;

create or replace function private.battleship_random_fleet()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_ship record;
  v_fleet jsonb := '[]'::jsonb;
  v_occupied integer[] := array[]::integer[];
  v_candidate integer[];
  v_row integer;
  v_col integer;
  v_horizontal boolean;
  v_cell integer;
  v_step integer;
  v_try integer;
  v_placed boolean;
begin
  for v_ship in
    select * from (values
      ('carrier'::text,5),
      ('battleship'::text,4),
      ('cruiser'::text,3),
      ('submarine'::text,3),
      ('destroyer'::text,2)
    ) as ships(ship_id,ship_size)
  loop
    v_placed := false;
    for v_try in 1..1000 loop
      v_horizontal := random() < 0.5;
      v_row := floor(random()*10)::integer;
      v_col := floor(random()*10)::integer;

      if (v_horizontal and v_col+v_ship.ship_size>10)
         or (not v_horizontal and v_row+v_ship.ship_size>10) then
        continue;
      end if;

      v_candidate := array[]::integer[];
      for v_step in 0..v_ship.ship_size-1 loop
        if v_horizontal then
          v_cell := v_row*10+v_col+v_step;
        else
          v_cell := (v_row+v_step)*10+v_col;
        end if;
        v_candidate := v_candidate || v_cell;
      end loop;

      if not exists (
        select 1 from unnest(v_candidate) candidate(cell)
        where candidate.cell = any(v_occupied)
      ) then
        v_occupied := v_occupied || v_candidate;
        v_fleet := v_fleet || jsonb_build_array(
          jsonb_build_object('id',v_ship.ship_id,'cells',to_jsonb(v_candidate))
        );
        v_placed := true;
        exit;
      end if;
    end loop;

    if not v_placed then
      raise exception 'Non è stato possibile generare la flotta CPU.';
    end if;
  end loop;

  return v_fleet;
end;
$function$;

revoke all on function private.battleship_random_fleet() from public, anon, authenticated;

create or replace function private.battleship_state_json(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_my_seat integer;
  v_my_fleet jsonb;
  v_players jsonb;
  v_my_shots jsonb;
  v_incoming_shots jsonb;
  v_current_turn_name text;
begin
  select * into v_game
  from public.battleship_games
  where id=p_game_id;
  if not found then raise exception 'Partita Battaglia Navale non trovata.'; end if;

  select seat,fleet into v_my_seat,v_my_fleet
  from public.battleship_game_players
  where game_id=p_game_id and user_id=auth.uid();
  if not found then raise exception 'Non partecipi a questa partita.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'player_id',p.id,
    'user_id',p.user_id,
    'username',p.username,
    'seat',p.seat,
    'is_bot',p.is_bot,
    'is_ready',p.is_ready,
    'stake_paid',p.stake_paid
  ) order by p.seat),'[]'::jsonb)
  into v_players
  from public.battleship_game_players p
  where p.game_id=p_game_id;

  select p.username into v_current_turn_name
  from public.battleship_game_players p
  where p.game_id=p_game_id and p.seat=v_game.current_seat;

  select coalesce(jsonb_agg(jsonb_build_object(
    'cell',s.cell,'result',s.result,'created_at',s.created_at
  ) order by s.created_at),'[]'::jsonb)
  into v_my_shots
  from public.battleship_shots s
  where s.game_id=p_game_id and s.shooter_seat=v_my_seat;

  select coalesce(jsonb_agg(jsonb_build_object(
    'cell',s.cell,'result',s.result,'created_at',s.created_at
  ) order by s.created_at),'[]'::jsonb)
  into v_incoming_shots
  from public.battleship_shots s
  where s.game_id=p_game_id and s.target_seat=v_my_seat;

  return jsonb_build_object(
    'id',v_game.id,
    'creator_user_id',v_game.creator_user_id,
    'mode',v_game.mode,
    'stake',v_game.stake,
    'pot',v_game.pot,
    'status',v_game.status,
    'current_seat',v_game.current_seat,
    'current_turn_name',coalesce(v_current_turn_name,'—'),
    'turn_number',v_game.turn_number,
    'winner_user_id',v_game.winner_user_id,
    'winner_name',v_game.winner_name,
    'last_message',v_game.last_message,
    'created_at',v_game.created_at,
    'started_at',v_game.started_at,
    'completed_at',v_game.completed_at,
    'my_seat',v_my_seat,
    'is_my_turn',(v_game.status='active' and v_game.current_seat=v_my_seat),
    'players',v_players,
    'my_fleet',coalesce(v_my_fleet,'[]'::jsonb),
    'my_shots',v_my_shots,
    'incoming_shots',v_incoming_shots
  );
end;
$function$;

revoke all on function private.battleship_state_json(uuid) from public, anon, authenticated;

create or replace function private.battleship_finish_game(
  p_game_id uuid,
  p_winner_seat integer,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_winner public.battleship_game_players%rowtype;
begin
  select * into v_game from public.battleship_games where id=p_game_id for update;
  if not found then raise exception 'Partita non trovata.'; end if;
  if v_game.status='completed' then return; end if;
  if p_winner_seat not in (1,2) then raise exception 'Vincitore non valido.'; end if;

  select * into v_winner
  from public.battleship_game_players
  where game_id=p_game_id and seat=p_winner_seat;
  if not found then raise exception 'Giocatore vincitore non trovato.'; end if;

  update public.battleship_games
  set status='completed',
      winner_user_id=v_winner.user_id,
      winner_name=v_winner.username,
      last_message=coalesce(p_message,'Partita conclusa.'),
      completed_at=now()
  where id=p_game_id;

  if not v_winner.is_bot and v_winner.user_id is not null then
    update public.bet_wallets
    set balance=balance+v_game.pot,updated_at=now()
    where user_id=v_winner.user_id;

    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (
      v_winner.user_id,v_game.pot,'payout',
      'Vittoria Battaglia Navale: incasso del piatto di '||v_game.pot||' Aura.'
    );
  end if;
end;
$function$;

revoke all on function private.battleship_finish_game(uuid,integer,text) from public, anon, authenticated;

create or replace function private.battleship_cpu_shot(p_game_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_cell integer;
  v_target_fleet jsonb;
  v_result text;
  v_hits integer;
begin
  select fleet into v_target_fleet
  from public.battleship_game_players
  where game_id=p_game_id and seat=1;

  -- Hunt adjacent cells after a hit; otherwise choose an unexplored cell.
  select candidate.cell into v_cell
  from (
    select distinct adjacent.cell
    from public.battleship_shots s
    cross join lateral unnest(array[
      s.cell-10,
      s.cell+10,
      case when s.cell%10>0 then s.cell-1 end,
      case when s.cell%10<9 then s.cell+1 end
    ]) adjacent(cell)
    where s.game_id=p_game_id
      and s.shooter_seat=2
      and s.result='hit'
      and adjacent.cell between 0 and 99
      and not exists (
        select 1 from public.battleship_shots old
        where old.game_id=p_game_id and old.shooter_seat=2 and old.cell=adjacent.cell
      )
    order by adjacent.cell
  ) candidate
  order by random()
  limit 1;

  if v_cell is null then
    select cell into v_cell
    from generate_series(0,99) cells(cell)
    where not exists (
      select 1 from public.battleship_shots s
      where s.game_id=p_game_id and s.shooter_seat=2 and s.cell=cells.cell
    )
    order by random()
    limit 1;
  end if;

  if v_cell is null then
    raise exception 'La CPU non ha più caselle disponibili.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_target_fleet) ship(value)
    cross join lateral jsonb_array_elements_text(ship.value->'cells') cell(value)
    where cell.value::integer=v_cell
  ) then
    v_result:='hit';
  else
    v_result:='miss';
  end if;

  insert into public.battleship_shots(game_id,shooter_seat,target_seat,cell,result)
  values (p_game_id,2,1,v_cell,v_result);

  select count(*) into v_hits
  from public.battleship_shots
  where game_id=p_game_id and shooter_seat=2 and result='hit';

  if v_hits>=17 then
    perform private.battleship_finish_game(
      p_game_id,2,'La CPU ha colpito tutte le 17 caselle della tua flotta. La partita è persa.'
    );
    return true;
  end if;

  update public.battleship_games
  set current_seat=1,
      turn_number=turn_number+1,
      last_message='La CPU ha sparato in '||
        chr(65+(v_cell%10))||(1+(v_cell/10)::integer)::text||
        case when v_result='hit' then ': colpito!' else ': acqua.' end||
        ' Ora tocca a te.'
  where id=p_game_id;

  return false;
end;
$function$;

revoke all on function private.battleship_cpu_shot(uuid) from public, anon, authenticated;

create or replace function public.create_battleship_game(p_stake integer, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_username text;
  v_game_id uuid;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una partita.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_mode not in ('multiplayer','computer') then raise exception 'Modalità Battaglia Navale non valida.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':battleship-active',0));
  if exists (
    select 1 from public.battleship_games g
    join public.battleship_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','setup','active')
  ) then
    raise exception 'Hai già una Battaglia Navale aperta o in corso.';
  end if;

  select balance into v_balance
  from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_username from public.profiles where id=v_user_id;

  update public.bet_wallets set balance=balance-p_stake,updated_at=now()
  where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (
    v_user_id,-p_stake,'wager',
    case when p_mode='computer'
      then 'Puntata Battaglia Navale contro il Computer.'
      else 'Puntata Battaglia Navale multiplayer.'
    end
  );

  insert into public.battleship_games(
    creator_user_id,mode,stake,pot,status,last_message
  ) values (
    v_user_id,p_mode,p_stake,p_stake,
    case when p_mode='computer' then 'setup' else 'open' end,
    case when p_mode='computer'
      then 'Tavolo CPU pronto: posiziona la tua flotta. La CPU ha già schierato le sue navi.'
      else 'Sala creata: attendi un altro Topolone, poi entrambi schiererete le flotte.'
    end
  ) returning id into v_game_id;

  insert into public.battleship_game_players(
    game_id,user_id,username,is_bot,seat,fleet,is_ready,stake_paid
  ) values (
    v_game_id,v_user_id,v_username,false,1,'[]'::jsonb,false,p_stake
  );

  if p_mode='computer' then
    update public.battleship_games set pot=pot+p_stake where id=v_game_id;
    insert into public.battleship_game_players(
      game_id,user_id,username,is_bot,seat,fleet,is_ready,stake_paid
    ) values (
      v_game_id,null,'CPU · Ammiraglio',true,2,
      private.battleship_random_fleet(),true,0
    );
  end if;

  return private.battleship_state_json(v_game_id);
end;
$function$;

create or replace function public.join_battleship_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.battleship_games%rowtype;
  v_balance integer;
  v_username text;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti alla sala.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':battleship-active',0));
  if exists (
    select 1 from public.battleship_games g
    join public.battleship_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','setup','active')
  ) then
    raise exception 'Hai già una Battaglia Navale aperta o in corso.';
  end if;

  select * into v_game
  from public.battleship_games
  where id=p_game_id
  for update;
  if not found or v_game.status<>'open' or v_game.mode<>'multiplayer' then
    raise exception 'Questa sala Battaglia Navale non è più disponibile.';
  end if;
  if v_game.creator_user_id=v_user_id then raise exception 'Non puoi unirti alla tua stessa sala.'; end if;

  select balance into v_balance
  from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_username from public.profiles where id=v_user_id;

  update public.bet_wallets set balance=balance-v_game.stake,updated_at=now()
  where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (
    v_user_id,-v_game.stake,'wager',
    'Puntata versata per una partita Battaglia Navale multiplayer.'
  );

  insert into public.battleship_game_players(
    game_id,user_id,username,is_bot,seat,fleet,is_ready,stake_paid
  ) values (
    p_game_id,v_user_id,v_username,false,2,'[]'::jsonb,false,v_game.stake
  );

  update public.battleship_games
  set status='setup',
      pot=pot+v_game.stake,
      last_message=v_username||' è entrato nella sala. Ora entrambi dovete schierare le flotte.'
  where id=p_game_id;

  return private.battleship_state_json(p_game_id);
end;
$function$;

create or replace function public.get_battleship_game_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null then raise exception 'Devi accedere per vedere la partita.'; end if;
  if not exists (
    select 1 from public.battleship_game_players
    where game_id=p_game_id and user_id=auth.uid()
  ) then
    raise exception 'Non partecipi a questa partita Battaglia Navale.';
  end if;
  return private.battleship_state_json(p_game_id);
end;
$function$;

create or replace function public.get_battleship_lobby()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_open_games jsonb;
  v_recent_games jsonb;
  v_current_game_id uuid;
  v_balance integer:=0;
begin
  if v_user_id is null then raise exception 'Devi accedere a Battaglia Navale.'; end if;

  select coalesce(balance,0) into v_balance
  from public.bet_wallets where user_id=v_user_id;

  select g.id into v_current_game_id
  from public.battleship_games g
  join public.battleship_game_players p on p.game_id=g.id
  where p.user_id=v_user_id and g.status in ('open','setup','active')
  order by g.created_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'creator_user_id',g.creator_user_id,
    'creator_name',coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),
    'stake',g.stake,
    'pot',g.pot,
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_open_games
  from public.battleship_games g
  join public.profiles pr on pr.id=g.creator_user_id
  where g.status='open' and g.mode='multiplayer'
    and not exists (
      select 1 from public.battleship_game_players p
      where p.game_id=g.id and p.user_id=v_user_id
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'mode',g.mode,
    'status',g.status,
    'stake',g.stake,
    'pot',g.pot,
    'winner_user_id',g.winner_user_id,
    'winner_name',g.winner_name,
    'last_message',g.last_message,
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_recent_games
  from (
    select distinct g.*
    from public.battleship_games g
    join public.battleship_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('completed','cancelled')
    order by g.created_at desc
    limit 12
  ) g;

  return jsonb_build_object(
    'open_games',v_open_games,
    'recent_games',v_recent_games,
    'current_game_id',v_current_game_id,
    'wallet_balance',v_balance
  );
end;
$function$;

create or replace function public.battleship_place_fleet(
  p_game_id uuid,
  p_fleet jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_player public.battleship_game_players%rowtype;
  v_ready_count integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per schierare la flotta.'; end if;
  select * into v_game from public.battleship_games where id=p_game_id for update;
  if not found or v_game.status<>'setup' then raise exception 'La fase di schieramento non è disponibile.'; end if;

  select * into v_player
  from public.battleship_game_players
  where game_id=p_game_id and user_id=auth.uid()
  for update;
  if not found then raise exception 'Non partecipi a questa partita.'; end if;
  if v_player.is_ready then raise exception 'Hai già schierato la tua flotta.'; end if;
  if not private.battleship_validate_fleet(p_fleet) then
    raise exception 'Flotta non valida: posiziona una portaerei da 5, una corazzata da 4, due incrociatori da 3 e un cacciatorpediniere da 2, senza sovrapposizioni.';
  end if;

  update public.battleship_game_players
  set fleet=p_fleet,is_ready=true
  where id=v_player.id;

  select count(*) into v_ready_count
  from public.battleship_game_players
  where game_id=p_game_id and is_ready;

  if v_ready_count=2 then
    update public.battleship_games
    set status='active',
        current_seat=1,
        turn_number=1,
        started_at=now(),
        last_message='Entrambe le flotte sono schierate. Comincia il giocatore 1: buon combattimento!'
    where id=p_game_id;
  else
    update public.battleship_games
    set last_message=v_player.username||' ha schierato la flotta. In attesa dell''avversario.'
    where id=p_game_id;
  end if;

  return private.battleship_state_json(p_game_id);
end;
$function$;

create or replace function public.battleship_fire(p_game_id uuid,p_cell integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_player public.battleship_game_players%rowtype;
  v_target public.battleship_game_players%rowtype;
  v_target_seat integer;
  v_result text;
  v_hits integer;
  v_cpu_finished boolean:=false;
begin
  if auth.uid() is null then raise exception 'Devi accedere per sparare.'; end if;
  if p_cell is null or p_cell<0 or p_cell>99 then raise exception 'Casella non valida.'; end if;

  select * into v_game from public.battleship_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;

  select * into v_player
  from public.battleship_game_players
  where game_id=p_game_id and user_id=auth.uid()
  for update;
  if not found then raise exception 'Non partecipi a questa partita.'; end if;
  if v_game.current_seat<>v_player.seat then raise exception 'Non è il tuo turno.'; end if;

  v_target_seat:=case when v_player.seat=1 then 2 else 1 end;
  select * into v_target
  from public.battleship_game_players
  where game_id=p_game_id and seat=v_target_seat;
  if not found then raise exception 'Avversario non trovato.'; end if;

  if exists (
    select 1 from public.battleship_shots
    where game_id=p_game_id and shooter_seat=v_player.seat and cell=p_cell
  ) then
    raise exception 'Hai già sparato in questa casella.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(v_target.fleet) ship(value)
    cross join lateral jsonb_array_elements_text(ship.value->'cells') cell(value)
    where cell.value::integer=p_cell
  ) then
    v_result:='hit';
  else
    v_result:='miss';
  end if;

  insert into public.battleship_shots(game_id,shooter_seat,target_seat,cell,result)
  values (p_game_id,v_player.seat,v_target_seat,p_cell,v_result);

  select count(*) into v_hits
  from public.battleship_shots
  where game_id=p_game_id and shooter_seat=v_player.seat and result='hit';

  if v_hits>=17 then
    perform private.battleship_finish_game(
      p_game_id,v_player.seat,v_player.username||' ha affondato l''intera flotta avversaria!'
    );
    return private.battleship_state_json(p_game_id);
  end if;

  update public.battleship_games
  set current_seat=v_target_seat,
      turn_number=turn_number+1,
      last_message=v_player.username||' ha sparato in '||
        chr(65+(p_cell%10))||(1+(p_cell/10)::integer)::text||
        case when v_result='hit' then ': colpito!' else ': acqua.' end||
        case when v_target.is_bot then ' La CPU sta preparando il contrattacco.' else ' Ora tocca a '||v_target.username||'.' end
  where id=p_game_id;

  if v_game.mode='computer' and v_player.seat=1 then
    v_cpu_finished:=private.battleship_cpu_shot(p_game_id);
  end if;

  return private.battleship_state_json(p_game_id);
end;
$function$;

create or replace function public.battleship_cancel_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_player record;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare la sala.'; end if;
  select * into v_game from public.battleship_games where id=p_game_id for update;
  if not found or v_game.status not in ('open','setup') then
    raise exception 'Puoi annullare soltanto una sala non ancora iniziata.';
  end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato la sala può annullarla.'; end if;

  for v_player in
    select user_id,stake_paid
    from public.battleship_game_players
    where game_id=p_game_id and not is_bot and user_id is not null and stake_paid>0
    for update
  loop
    update public.bet_wallets
    set balance=balance+v_player.stake_paid,updated_at=now()
    where user_id=v_player.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_player.user_id,v_player.stake_paid,'refund','Puntata Battaglia Navale restituita: sala annullata prima dell''inizio.');
  end loop;

  update public.battleship_games
  set status='cancelled',completed_at=now(),
      last_message='Sala Battaglia Navale annullata: tutte le puntate reali sono state restituite.'
  where id=p_game_id;

  return private.battleship_state_json(p_game_id);
end;
$function$;

create or replace function public.battleship_resign(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_player public.battleship_game_players%rowtype;
  v_winner_seat integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per abbandonare la partita.'; end if;
  select * into v_game from public.battleship_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'Non c’è una partita attiva da abbandonare.'; end if;
  select * into v_player from public.battleship_game_players
  where game_id=p_game_id and user_id=auth.uid() for update;
  if not found then raise exception 'Non partecipi a questa partita.'; end if;

  v_winner_seat:=case when v_player.seat=1 then 2 else 1 end;
  perform private.battleship_finish_game(
    p_game_id,v_winner_seat,v_player.username||' ha abbandonato. Vittoria a tavolino per l''avversario.'
  );
  return private.battleship_state_json(p_game_id);
end;
$function$;

revoke all on function public.create_battleship_game(integer,text) from public, anon;
revoke all on function public.join_battleship_game(uuid) from public, anon;
revoke all on function public.get_battleship_game_state(uuid) from public, anon;
revoke all on function public.get_battleship_lobby() from public, anon;
revoke all on function public.battleship_place_fleet(uuid,jsonb) from public, anon;
revoke all on function public.battleship_fire(uuid,integer) from public, anon;
revoke all on function public.battleship_cancel_game(uuid) from public, anon;
revoke all on function public.battleship_resign(uuid) from public, anon;

grant execute on function public.create_battleship_game(integer,text) to authenticated;
grant execute on function public.join_battleship_game(uuid) to authenticated;
grant execute on function public.get_battleship_game_state(uuid) to authenticated;
grant execute on function public.get_battleship_lobby() to authenticated;
grant execute on function public.battleship_place_fleet(uuid,jsonb) to authenticated;
grant execute on function public.battleship_fire(uuid,integer) to authenticated;
grant execute on function public.battleship_cancel_game(uuid) to authenticated;
grant execute on function public.battleship_resign(uuid) to authenticated;
