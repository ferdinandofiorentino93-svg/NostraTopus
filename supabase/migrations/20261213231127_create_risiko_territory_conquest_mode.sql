
create table public.risk_games (
  id uuid primary key default gen_random_uuid(),
  creator_user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null check (mode in ('multiplayer','computer')),
  target_players integer not null check (target_players between 2 and 6),
  stake integer not null check (stake > 0),
  pot integer not null default 0 check (pot >= 0),
  status text not null default 'open' check (status in ('open','active','completed','cancelled')),
  phase text not null default 'reinforce' check (phase in ('reinforce','attack','fortify')),
  current_seat integer not null default 1,
  reinforcements_remaining integer not null default 0,
  turn_number integer not null default 1,
  fortified boolean not null default false,
  winner_user_id uuid references auth.users(id) on delete set null,
  winner_name text not null default '',
  last_message text not null default '',
  last_battle jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table public.risk_game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.risk_games(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  username text not null,
  is_bot boolean not null default false,
  seat integer not null check (seat between 1 and 6),
  is_alive boolean not null default true,
  stake_paid integer not null default 0 check (stake_paid >= 0),
  joined_at timestamptz not null default now(),
  unique(game_id, seat),
  check ((is_bot and user_id is null) or (not is_bot and user_id is not null))
);

create unique index risk_game_players_user_active_idx
  on public.risk_game_players(user_id, game_id) where user_id is not null;
create index risk_games_open_created_idx on public.risk_games(status, mode, created_at desc);
create index risk_game_players_user_game_idx on public.risk_game_players(user_id, game_id);
create index risk_game_players_game_seat_idx on public.risk_game_players(game_id, seat);

create table public.risk_territories (
  game_id uuid not null references public.risk_games(id) on delete cascade,
  territory_id text not null,
  territory_name text not null,
  continent text not null,
  owner_seat integer not null check (owner_seat between 1 and 6),
  armies integer not null default 1 check (armies >= 1),
  neighbors text[] not null,
  primary key(game_id, territory_id)
);
create index risk_territories_owner_idx on public.risk_territories(game_id, owner_seat);

alter table public.risk_games enable row level security;
alter table public.risk_game_players enable row level security;
alter table public.risk_territories enable row level security;
revoke all on table public.risk_games, public.risk_game_players, public.risk_territories from public, anon, authenticated;

create or replace function public.risk_roll_dice(p_count integer)
returns integer[]
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_rolls integer[];
begin
  if p_count < 1 or p_count > 3 then raise exception 'Numero di dadi non valido.'; end if;
  select array_agg(roll order by roll desc) into v_rolls
  from (select (floor(random()*6)::integer+1) as roll from generate_series(1,p_count)) d;
  return v_rolls;
end;
$function$;

create or replace function public.risk_calc_reinforcements(p_game_id uuid,p_seat integer)
returns integer
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_count integer;
  v_bonus integer:=0;
  v_region record;
begin
  select count(*) into v_count from public.risk_territories
  where game_id=p_game_id and owner_seat=p_seat;
  if v_count=0 then return 0; end if;
  for v_region in
    select continent from public.risk_territories
    where game_id=p_game_id
    group by continent
    having count(*)=6 and bool_and(owner_seat=p_seat)
  loop
    v_bonus:=v_bonus+2;
  end loop;
  return greatest(3,floor(v_count/3.0)::integer)+v_bonus;
end;
$function$;

create or replace function public.risk_seed_board(p_game_id uuid,p_target_players integer)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
begin
  insert into public.risk_territories(game_id,territory_id,territory_name,continent,owner_seat,armies,neighbors)
  select p_game_id,s.territory_id,s.territory_name,s.continent,
         (((row_number() over(order by random()))-1)::integer % p_target_players)+1,
         1,s.neighbors
  from (values
    ('v01','Borgo delle Marmotte','Valle dei Topoloni',array['v02','v06','v07','v19']::text[]),
    ('v02','Bosco del Reiner','Valle dei Topoloni',array['v01','v03','v08']::text[]),
    ('v03','Ponte del Bisio','Valle dei Topoloni',array['v02','v04','v09']::text[]),
    ('v04','Torre dei Topoloni','Valle dei Topoloni',array['v03','v05','v10']::text[]),
    ('v05','Collina di Chef','Valle dei Topoloni',array['v04','v06','v11']::text[]),
    ('v06','Piazza Sant’Anna','Valle dei Topoloni',array['v05','v01','v12','v24']::text[]),

    ('i01','Forte Furiosa','Impero d’Acciaio',array['i02','i06','v01','a01']::text[]),
    ('i02','Deserto di Ivan','Impero d’Acciaio',array['i01','i03','v02','a02']::text[]),
    ('i03','Bastione di Samu','Impero d’Acciaio',array['i02','i04','v03','a03']::text[]),
    ('i04','Porto di Marta','Impero d’Acciaio',array['i03','i05','o04']::text[]),
    ('i05','Crinale di Bera','Impero d’Acciaio',array['i04','i06','o05']::text[]),
    ('i06','Isola di Manu','Impero d’Acciaio',array['i05','i01','v06','a06']::text[]),

    ('a01','Miniera d’Aura','Terre dell’Aura',array['a02','a06','i01','o01']::text[]),
    ('a02','Città delle Carte','Terre dell’Aura',array['a01','a03','i02','o02']::text[]),
    ('a03','Rocca Omega','Terre dell’Aura',array['a02','a04','i03','o03']::text[]),
    ('a04','Mercato Dimenticato','Terre dell’Aura',array['a03','a05','v04','o04']::text[]),
    ('a05','Caverna Forbidden','Terre dell’Aura',array['a04','a06','v05','o05']::text[]),
    ('a06','Monte delle Streghe','Terre dell’Aura',array['a05','a01','i06','o06']::text[]),

    ('o01','Palude Nera','Regno delle Ombre',array['o02','o06','a01','v01']::text[]),
    ('o02','Cimitero dei Titani','Regno delle Ombre',array['o01','o03','a02','v02']::text[]),
    ('o03','Baia del Kraken','Regno delle Ombre',array['o02','o04','a03','v03']::text[]),
    ('o04','Foresta Rossa','Regno delle Ombre',array['o03','o05','i04','a04']::text[]),
    ('o05','Tempio del Caos','Regno delle Ombre',array['o04','o06','i05','a05']::text[]),
    ('o06','Torre dell’Infinito','Regno delle Ombre',array['o05','o01','a06','v06']::text[])
  ) as s(territory_id,territory_name,continent,neighbors);
end;
$function$;

create or replace function public.risk_state_json(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
begin
  select * into v_game from public.risk_games where id=p_game_id;
  if not found then raise exception 'Partita Risiko non trovata.'; end if;
  if not exists(select 1 from public.risk_game_players where game_id=p_game_id and user_id=auth.uid()) then
    raise exception 'Non partecipi a questa partita.';
  end if;
  return jsonb_build_object(
    'id',v_game.id,
    'creator_user_id',v_game.creator_user_id,
    'mode',v_game.mode,
    'target_players',v_game.target_players,
    'stake',v_game.stake,
    'pot',v_game.pot,
    'status',v_game.status,
    'phase',v_game.phase,
    'current_seat',v_game.current_seat,
    'current_turn_name',(select username from public.risk_game_players where game_id=p_game_id and seat=v_game.current_seat),
    'reinforcements_remaining',v_game.reinforcements_remaining,
    'turn_number',v_game.turn_number,
    'fortified',v_game.fortified,
    'winner_user_id',v_game.winner_user_id,
    'winner_name',v_game.winner_name,
    'last_message',v_game.last_message,
    'last_battle',v_game.last_battle,
    'is_my_turn',exists(select 1 from public.risk_game_players where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat),
    'my_seat',(select seat from public.risk_game_players where game_id=p_game_id and user_id=auth.uid()),
    'players',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',p.id,'user_id',p.user_id,'username',p.username,'is_bot',p.is_bot,
        'seat',p.seat,'is_alive',p.is_alive,'stake_paid',p.stake_paid,
        'territory_count',(select count(*) from public.risk_territories t where t.game_id=p_game_id and t.owner_seat=p.seat),
        'armies_total',(select coalesce(sum(armies),0) from public.risk_territories t where t.game_id=p_game_id and t.owner_seat=p.seat)
      ) order by p.seat)
      from public.risk_game_players p where p.game_id=p_game_id
    ),'[]'::jsonb),
    'territories',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',t.territory_id,'name',t.territory_name,'continent',t.continent,
        'owner_seat',t.owner_seat,'armies',t.armies,'neighbors',to_jsonb(t.neighbors)
      ) order by t.continent,t.territory_id)
      from public.risk_territories t where t.game_id=p_game_id
    ),'[]'::jsonb)
  );
end;
$function$;

create or replace function public.risk_complete_game(p_game_id uuid,p_winner_seat integer)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_winner public.risk_game_players%rowtype;
begin
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then return; end if;
  select * into v_winner from public.risk_game_players where game_id=p_game_id and seat=p_winner_seat;
  if not found then raise exception 'Vincitore non valido.'; end if;
  update public.risk_games
  set status='completed',winner_user_id=v_winner.user_id,winner_name=v_winner.username,
      completed_at=now(),last_message=v_winner.username||' conquista tutta la mappa e vince '||v_game.pot||' Aura!'
  where id=p_game_id;

  if not v_winner.is_bot and v_winner.user_id is not null then
    update public.bet_wallets set balance=balance+v_game.pot,updated_at=now()
    where user_id=v_winner.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_winner.user_id,v_game.pot,'payout','Vincita della partita Risiko NostraTopus.');
  end if;
end;
$function$;

create or replace function public.risk_next_turn_internal(p_game_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_next integer;
  v_name text;
  v_count integer;
begin
  select * into v_game from public.risk_games where id=p_game_id for update;
  if v_game.status<>'active' then return; end if;
  select count(*) into v_count from public.risk_game_players where game_id=p_game_id and is_alive;
  if v_count<=1 then
    select seat into v_next from public.risk_game_players where game_id=p_game_id and is_alive limit 1;
    perform public.risk_complete_game(p_game_id,v_next);
    return;
  end if;
  select p.seat,p.username into v_next,v_name
  from public.risk_game_players p
  where p.game_id=p_game_id and p.is_alive and p.seat>v_game.current_seat
  order by p.seat limit 1;
  if v_next is null then
    select p.seat,p.username into v_next,v_name
    from public.risk_game_players p
    where p.game_id=p_game_id and p.is_alive
    order by p.seat limit 1;
  end if;
  update public.risk_games
  set current_seat=v_next,phase='reinforce',
      reinforcements_remaining=public.risk_calc_reinforcements(p_game_id,v_next),
      turn_number=turn_number+1,fortified=false,
      last_message='Turno di '||v_name||': piazza '||public.risk_calc_reinforcements(p_game_id,v_next)||' rinforzi.'
  where id=p_game_id;
end;
$function$;

create or replace function public.risk_start_internal(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_count integer;
  v_reinforcements integer;
begin
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'La sala Risiko non è in attesa di avvio.'; end if;
  select count(*) into v_count from public.risk_game_players where game_id=p_game_id;
  if v_count<>v_game.target_players then raise exception 'La sala deve essere completa prima di iniziare.'; end if;
  perform public.risk_seed_board(p_game_id,v_game.target_players);
  v_reinforcements:=public.risk_calc_reinforcements(p_game_id,1);
  update public.risk_games
  set status='active',phase='reinforce',current_seat=1,
      reinforcements_remaining=v_reinforcements,turn_number=1,
      fortified=false,started_at=now(),
      last_message='La mappa è stata divisa. Inizia '||
        (select username from public.risk_game_players where game_id=p_game_id and seat=1)||
        ': piazza '||v_reinforcements||' rinforzi.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_process_cpu_turns(p_game_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
  v_from public.risk_territories%rowtype;
  v_to public.risk_territories%rowtype;
  v_attack_rolls integer[];
  v_defense_rolls integer[];
  v_attack_dice integer;
  v_defense_dice integer;
  v_attack_losses integer;
  v_defense_losses integer;
  v_survivors integer;
  v_battle integer;
  v_guard integer:=0;
  v_move integer;
begin
  while v_guard<8 loop
    select * into v_game from public.risk_games where id=p_game_id for update;
    if not found or v_game.status<>'active' then exit; end if;
    select * into v_player from public.risk_game_players
    where game_id=p_game_id and seat=v_game.current_seat;
    if not found or not v_player.is_bot then exit; end if;

    if v_game.phase='reinforce' then
      select * into v_from from public.risk_territories t
      where t.game_id=p_game_id and t.owner_seat=v_player.seat
      order by (
        select count(*) from public.risk_territories enemy
        where enemy.game_id=p_game_id and enemy.owner_seat<>v_player.seat
          and enemy.territory_id=any(t.neighbors)
      ) desc, t.armies asc
      limit 1;
      if not found then exit; end if;
      update public.risk_territories set armies=armies+v_game.reinforcements_remaining
      where game_id=p_game_id and territory_id=v_from.territory_id;
      update public.risk_games set reinforcements_remaining=0,phase='attack',
        last_message=v_player.username||' ha schierato i rinforzi e prepara l’attacco.'
      where id=p_game_id;
      continue;
    end if;

    if v_game.phase='attack' then
      for v_battle in 1..6 loop
        select * into v_from from public.risk_territories t
        where t.game_id=p_game_id and t.owner_seat=v_player.seat and t.armies>1
          and exists(select 1 from public.risk_territories e where e.game_id=p_game_id
            and e.owner_seat<>v_player.seat and e.territory_id=any(t.neighbors))
        order by t.armies desc
        limit 1;
        if not found then exit; end if;

        select * into v_to from public.risk_territories e
        where e.game_id=p_game_id and e.owner_seat<>v_player.seat
          and e.territory_id=any(v_from.neighbors)
        order by e.armies asc
        limit 1;
        if not found then exit; end if;

        v_attack_dice:=least(3,v_from.armies-1);
        v_defense_dice:=least(2,v_to.armies);
        v_attack_rolls:=public.risk_roll_dice(v_attack_dice);
        v_defense_rolls:=public.risk_roll_dice(v_defense_dice);
        v_attack_losses:=0;
        v_defense_losses:=0;
        for v_battle in 1..least(array_length(v_attack_rolls,1),array_length(v_defense_rolls,1)) loop
          if v_attack_rolls[v_battle]>v_defense_rolls[v_battle] then
            v_defense_losses:=v_defense_losses+1;
          else
            v_attack_losses:=v_attack_losses+1;
          end if;
        end loop;

        v_survivors:=v_from.armies-v_attack_losses;
        update public.risk_territories set armies=armies-v_attack_losses
        where game_id=p_game_id and territory_id=v_from.territory_id;
        update public.risk_territories set armies=armies-v_defense_losses
        where game_id=p_game_id and territory_id=v_to.territory_id;

        update public.risk_games set last_battle=jsonb_build_object(
          'attacker',v_player.username,'from',v_from.territory_name,'to',v_to.territory_name,
          'attack_dice',to_jsonb(v_attack_rolls),'defense_dice',to_jsonb(v_defense_rolls),
          'attacker_losses',v_attack_losses,'defender_losses',v_defense_losses
        ) where id=p_game_id;

        if v_to.armies-v_defense_losses<=0 then
          update public.risk_territories set armies=1
          where game_id=p_game_id and territory_id=v_from.territory_id;
          update public.risk_territories set owner_seat=v_player.seat,armies=greatest(1,v_survivors-1)
          where game_id=p_game_id and territory_id=v_to.territory_id;
          update public.risk_game_players p
          set is_alive=false
          where p.game_id=p_game_id and p.seat=v_to.owner_seat
            and not exists(select 1 from public.risk_territories t where t.game_id=p_game_id and t.owner_seat=p.seat);
          update public.risk_games set last_message=v_player.username||' conquista '||v_to.territory_name||'.'
          where id=p_game_id;
          if (select count(*) from public.risk_game_players where game_id=p_game_id and is_alive)>1
            and (select count(distinct owner_seat) from public.risk_territories where game_id=p_game_id)>1 then
            null;
          else
            perform public.risk_complete_game(p_game_id,v_player.seat);
            exit;
          end if;
        else
          update public.risk_games set last_message=v_player.username||' attacca '||v_to.territory_name||'.'
          where id=p_game_id;
        end if;
      end loop;
      update public.risk_games set phase='fortify' where id=p_game_id and status='active';
      continue;
    end if;

    if v_game.phase='fortify' then
      select * into v_from from public.risk_territories t
      where t.game_id=p_game_id and t.owner_seat=v_player.seat and t.armies>2
        and exists(select 1 from public.risk_territories ally where ally.game_id=p_game_id
          and ally.owner_seat=v_player.seat and ally.territory_id=any(t.neighbors) and ally.armies<=2)
      order by t.armies desc limit 1;
      if found then
        select * into v_to from public.risk_territories ally
        where ally.game_id=p_game_id and ally.owner_seat=v_player.seat
          and ally.territory_id=any(v_from.neighbors)
        order by ally.armies asc limit 1;
        if found then
          v_move:=greatest(1,floor((v_from.armies-1)/2.0)::integer);
          update public.risk_territories set armies=armies-v_move
          where game_id=p_game_id and territory_id=v_from.territory_id;
          update public.risk_territories set armies=armies+v_move
          where game_id=p_game_id and territory_id=v_to.territory_id;
        end if;
      end if;
      perform public.risk_next_turn_internal(p_game_id);
      v_guard:=v_guard+1;
      continue;
    end if;
    exit;
  end loop;
end;
$function$;

create or replace function public.get_risk_lobby()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_current uuid;
  v_wallet integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per aprire Risiko.'; end if;
  select game_id into v_current
  from public.risk_game_players p join public.risk_games g on g.id=p.game_id
  where p.user_id=v_user_id and g.status in ('open','active')
  order by g.created_at desc limit 1;
  select balance into v_wallet from public.bet_wallets where user_id=v_user_id;
  return jsonb_build_object(
    'current_game_id',v_current,
    'wallet_balance',coalesce(v_wallet,0),
    'open_games',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',g.id,'creator_name',p.username,'player_count',
        (select count(*) from public.risk_game_players x where x.game_id=g.id),
        'target_players',g.target_players,'stake',g.stake,'pot',g.pot,'created_at',g.created_at
      ) order by g.created_at desc)
      from public.risk_games g
      join public.risk_game_players p on p.game_id=g.id and p.seat=1
      where g.status='open' and g.mode='multiplayer' and g.creator_user_id<>v_user_id
        and not exists(select 1 from public.risk_game_players x where x.game_id=g.id and x.user_id=v_user_id)
    ),'[]'::jsonb),
    'recent_games',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',g.id,'winner_name',g.winner_name,'status',g.status,'pot',g.pot,
        'completed_at',g.completed_at,'mode',g.mode
      ) order by g.completed_at desc)
      from public.risk_games g
      where g.status in ('completed','cancelled')
        and exists(select 1 from public.risk_game_players p where p.game_id=g.id and p.user_id=v_user_id)
      limit 8
    ),'[]'::jsonb)
  );
end;
$function$;

create or replace function public.get_risk_game_state(p_game_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
begin
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.create_risk_game(p_stake integer,p_target_players integer,p_mode text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_game_id uuid;
  v_username text;
  v_target integer;
  v_bot_names text[]:=array['CPU · Stratega','CPU · Imprevedibile','CPU · Conquistatore'];
  v_i integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una partita Risiko.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_mode not in ('multiplayer','computer') then raise exception 'Modalità Risiko non valida.'; end if;
  v_target:=case when p_mode='computer' then 4 else p_target_players end;
  if v_target<2 or v_target>6 then raise exception 'Scegli un tavolo da 2 a 6 giocatori.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':risk-active',0));
  if exists(select 1 from public.risk_game_players p join public.risk_games g on g.id=p.game_id
    where p.user_id=v_user_id and g.status in ('open','active')) then
    raise exception 'Hai già una partita Risiko aperta o in corso.';
  end if;
  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
    into v_username from public.profiles where id=v_user_id;
  update public.bet_wallets set balance=balance-p_stake,updated_at=now() where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(v_user_id,-p_stake,'wager',case when p_mode='computer'
    then 'Puntata Risiko contro il Computer.' else 'Puntata Risiko multiplayer.' end);
  insert into public.risk_games(creator_user_id,mode,target_players,stake,pot,status,last_message)
  values(v_user_id,p_mode,v_target,p_stake,p_stake*v_target,'open',
    case when p_mode='computer' then 'Partita contro tre avversari CPU. Le loro quote sono virtuali.'
    else 'Sala creata: attendi che gli altri Topoloni versino la puntata.' end)
  returning id into v_game_id;
  insert into public.risk_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
  values(v_game_id,v_user_id,v_username,false,1,p_stake);
  if p_mode='computer' then
    for v_i in 1..3 loop
      insert into public.risk_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
      values(v_game_id,null,v_bot_names[v_i],true,v_i+1,0);
    end loop;
    return public.risk_start_internal(v_game_id);
  end if;
  return public.risk_state_json(v_game_id);
end;
$function$;

create or replace function public.join_risk_game(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.risk_games%rowtype;
  v_balance integer;
  v_count integer;
  v_seat integer;
  v_username text;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti a Risiko.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':risk-active',0));
  if exists(select 1 from public.risk_game_players p join public.risk_games g on g.id=p.game_id
    where p.user_id=v_user_id and g.status in ('open','active')) then
    raise exception 'Hai già una partita Risiko aperta o in corso.';
  end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'open' or v_game.mode<>'multiplayer' then
    raise exception 'Questa sala Risiko non è più disponibile.';
  end if;
  if v_game.creator_user_id=v_user_id then raise exception 'Non puoi unirti alla tua stessa sala.'; end if;
  select count(*),coalesce(max(seat),0)+1 into v_count,v_seat
  from public.risk_game_players where game_id=p_game_id;
  if v_count>=v_game.target_players then raise exception 'Il tavolo Risiko è già completo.'; end if;
  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
    into v_username from public.profiles where id=v_user_id;
  update public.bet_wallets set balance=balance-v_game.stake,updated_at=now() where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(v_user_id,-v_game.stake,'wager','Puntata versata per una partita Risiko multiplayer.');
  insert into public.risk_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
  values(p_game_id,v_user_id,v_username,false,v_seat,v_game.stake);
  update public.risk_games set pot=pot+v_game.stake,
    last_message=v_username||' è entrato nel tavolo e ha versato '||v_game.stake||' Aura.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.start_risk_game(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per avviare Risiko.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Questa sala non è in attesa di avvio.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può avviare la partita.'; end if;
  if v_game.mode<>'multiplayer' then raise exception 'La partita contro il Computer parte automaticamente.'; end if;
  return public.risk_start_internal(p_game_id);
end;
$function$;

create or replace function public.cancel_risk_game(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player record;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare la sala.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Puoi annullare solo una sala non ancora iniziata.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può annullarlo.'; end if;
  for v_player in select user_id,stake_paid from public.risk_game_players
    where game_id=p_game_id and not is_bot and stake_paid>0 for update
  loop
    update public.bet_wallets set balance=balance+v_player.stake_paid,updated_at=now()
    where user_id=v_player.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values(v_player.user_id,v_player.stake_paid,'refund','Rimborso della puntata per sala Risiko annullata.');
  end loop;
  update public.risk_games set status='cancelled',completed_at=now(),
    last_message='Sala Risiko annullata: tutte le puntate reali sono state restituite.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_reinforce(p_game_id uuid,p_territory_id text,p_armies integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
  v_territory public.risk_territories%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per schierare i rinforzi.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'reinforce' then
    raise exception 'Non puoi schierare rinforzi in questa fase.';
  end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il tuo turno.';
  end if;
  if p_armies is null or p_armies<1 or p_armies>v_game.reinforcements_remaining then
    raise exception 'Numero di rinforzi non valido.';
  end if;
  select * into v_territory from public.risk_territories
  where game_id=p_game_id and territory_id=p_territory_id for update;
  if not found or v_territory.owner_seat<>v_player.seat then raise exception 'Puoi rinforzare soltanto un tuo territorio.'; end if;
  update public.risk_territories set armies=armies+p_armies
  where game_id=p_game_id and territory_id=p_territory_id;
  update public.risk_games set reinforcements_remaining=reinforcements_remaining-p_armies,
    phase=case when reinforcements_remaining-p_armies=0 then 'attack' else 'reinforce' end,
    last_message=v_player.username||' schiera '||p_armies||' rinforzi a '||v_territory.territory_name||'.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_attack(p_game_id uuid,p_from_territory_id text,p_to_territory_id text,p_dice integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
  v_from public.risk_territories%rowtype;
  v_to public.risk_territories%rowtype;
  v_attack_rolls integer[];
  v_defense_rolls integer[];
  v_attack_dice integer;
  v_defense_dice integer;
  v_attack_losses integer:=0;
  v_defense_losses integer:=0;
  v_i integer;
  v_survivors integer;
  v_winner_count integer;
begin
  if auth.uid() is null then raise exception 'Devi accedere per attaccare.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'attack' then raise exception 'Non puoi attaccare in questa fase.'; end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;
  select * into v_from from public.risk_territories
  where game_id=p_game_id and territory_id=p_from_territory_id for update;
  select * into v_to from public.risk_territories
  where game_id=p_game_id and territory_id=p_to_territory_id for update;
  if not found or v_from.game_id is null or v_to.game_id is null then raise exception 'Territorio non trovato.'; end if;
  if v_from.owner_seat<>v_player.seat or v_from.armies<2 then raise exception 'Scegli un territorio tuo con almeno due armate.'; end if;
  if v_to.owner_seat=v_player.seat then raise exception 'Non puoi attaccare un tuo territorio.'; end if;
  if not (v_to.territory_id=any(v_from.neighbors)) then raise exception 'Puoi attaccare soltanto un territorio confinante.'; end if;
  if p_dice is null or p_dice<1 or p_dice>least(3,v_from.armies-1) then raise exception 'Numero di dadi d’attacco non valido.'; end if;

  v_attack_dice:=p_dice;
  v_defense_dice:=least(2,v_to.armies);
  v_attack_rolls:=public.risk_roll_dice(v_attack_dice);
  v_defense_rolls:=public.risk_roll_dice(v_defense_dice);
  for v_i in 1..least(array_length(v_attack_rolls,1),array_length(v_defense_rolls,1)) loop
    if v_attack_rolls[v_i]>v_defense_rolls[v_i] then
      v_defense_losses:=v_defense_losses+1;
    else
      v_attack_losses:=v_attack_losses+1;
    end if;
  end loop;
  v_survivors:=v_from.armies-v_attack_losses;

  update public.risk_territories set armies=armies-v_attack_losses
  where game_id=p_game_id and territory_id=v_from.territory_id;
  update public.risk_territories set armies=armies-v_defense_losses
  where game_id=p_game_id and territory_id=v_to.territory_id;

  update public.risk_games set last_battle=jsonb_build_object(
    'attacker',v_player.username,'defender_seat',v_to.owner_seat,
    'from',v_from.territory_name,'to',v_to.territory_name,
    'attack_dice',to_jsonb(v_attack_rolls),'defense_dice',to_jsonb(v_defense_rolls),
    'attacker_losses',v_attack_losses,'defender_losses',v_defense_losses
  ) where id=p_game_id;

  if v_to.armies-v_defense_losses<=0 then
    update public.risk_territories set armies=1
    where game_id=p_game_id and territory_id=v_from.territory_id;
    update public.risk_territories set owner_seat=v_player.seat,armies=greatest(1,v_survivors-1)
    where game_id=p_game_id and territory_id=v_to.territory_id;
    update public.risk_game_players p
    set is_alive=false
    where p.game_id=p_game_id and p.seat=v_to.owner_seat
      and not exists(select 1 from public.risk_territories t where t.game_id=p_game_id and t.owner_seat=p.seat);
    update public.risk_games set last_message=v_player.username||' ha conquistato '||v_to.territory_name||'!'
    where id=p_game_id;
    select count(*) into v_winner_count from public.risk_game_players where game_id=p_game_id and is_alive;
    if v_winner_count<=1 then
      perform public.risk_complete_game(p_game_id,v_player.seat);
    end if;
  else
    update public.risk_games set last_message=v_player.username||' attacca '||v_to.territory_name||
      ': '||v_attack_losses||' armate perse, '||v_defense_losses||' difese eliminate.'
    where id=p_game_id;
  end if;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_end_attacks(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per concludere gli attacchi.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'attack' then raise exception 'Non sei nella fase di attacco.'; end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;
  update public.risk_games set phase='fortify',last_message=v_player.username||' conclude la fase di attacco.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_fortify(p_game_id uuid,p_from_territory_id text,p_to_territory_id text,p_armies integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
  v_from public.risk_territories%rowtype;
  v_to public.risk_territories%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per spostare le armate.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'fortify' then raise exception 'Non sei nella fase di fortificazione.'; end if;
  if v_game.fortified then raise exception 'Hai già spostato le armate in questo turno.'; end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;
  select * into v_from from public.risk_territories
  where game_id=p_game_id and territory_id=p_from_territory_id for update;
  select * into v_to from public.risk_territories
  where game_id=p_game_id and territory_id=p_to_territory_id for update;
  if v_from.game_id is null or v_to.game_id is null then raise exception 'Territorio non trovato.'; end if;
  if v_from.owner_seat<>v_player.seat or v_to.owner_seat<>v_player.seat then raise exception 'Puoi spostare armate soltanto tra territori tuoi.'; end if;
  if not (v_to.territory_id=any(v_from.neighbors)) then raise exception 'Puoi spostare armate soltanto tra territori confinanti.'; end if;
  if p_armies is null or p_armies<1 or p_armies>=v_from.armies then raise exception 'Devi lasciare almeno un’armata nel territorio di partenza.'; end if;
  update public.risk_territories set armies=armies-p_armies
  where game_id=p_game_id and territory_id=v_from.territory_id;
  update public.risk_territories set armies=armies+p_armies
  where game_id=p_game_id and territory_id=v_to.territory_id;
  update public.risk_games set fortified=true,
    last_message=v_player.username||' sposta '||p_armies||' armate da '||v_from.territory_name||' a '||v_to.territory_name||'.'
  where id=p_game_id;
  return public.risk_state_json(p_game_id);
end;
$function$;

create or replace function public.risk_end_turn(p_game_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.risk_games%rowtype;
  v_player public.risk_game_players%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per terminare il turno.'; end if;
  select * into v_game from public.risk_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'fortify' then raise exception 'Concludi prima la fase di attacco.'; end if;
  select * into v_player from public.risk_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;
  perform public.risk_next_turn_internal(p_game_id);
  perform public.risk_process_cpu_turns(p_game_id);
  return public.risk_state_json(p_game_id);
end;
$function$;

revoke all on function public.risk_roll_dice(integer) from public,anon,authenticated;
revoke all on function public.risk_calc_reinforcements(uuid,integer) from public,anon,authenticated;
revoke all on function public.risk_seed_board(uuid,integer) from public,anon,authenticated;
revoke all on function public.risk_state_json(uuid) from public,anon,authenticated;
revoke all on function public.risk_complete_game(uuid,integer) from public,anon,authenticated;
revoke all on function public.risk_next_turn_internal(uuid) from public,anon,authenticated;
revoke all on function public.risk_start_internal(uuid) from public,anon,authenticated;
revoke all on function public.risk_process_cpu_turns(uuid) from public,anon,authenticated;
revoke all on function public.get_risk_lobby() from public,anon,authenticated;
revoke all on function public.get_risk_game_state(uuid) from public,anon,authenticated;
revoke all on function public.create_risk_game(integer,integer,text) from public,anon,authenticated;
revoke all on function public.join_risk_game(uuid) from public,anon,authenticated;
revoke all on function public.start_risk_game(uuid) from public,anon,authenticated;
revoke all on function public.cancel_risk_game(uuid) from public,anon,authenticated;
revoke all on function public.risk_reinforce(uuid,text,integer) from public,anon,authenticated;
revoke all on function public.risk_attack(uuid,text,text,integer) from public,anon,authenticated;
revoke all on function public.risk_end_attacks(uuid) from public,anon,authenticated;
revoke all on function public.risk_fortify(uuid,text,text,integer) from public,anon,authenticated;
revoke all on function public.risk_end_turn(uuid) from public,anon,authenticated;

grant execute on function public.get_risk_lobby() to authenticated;
grant execute on function public.get_risk_game_state(uuid) to authenticated;
grant execute on function public.create_risk_game(integer,integer,text) to authenticated;
grant execute on function public.join_risk_game(uuid) to authenticated;
grant execute on function public.start_risk_game(uuid) to authenticated;
grant execute on function public.cancel_risk_game(uuid) to authenticated;
grant execute on function public.risk_reinforce(uuid,text,integer) to authenticated;
grant execute on function public.risk_attack(uuid,text,text,integer) to authenticated;
grant execute on function public.risk_end_attacks(uuid) to authenticated;
grant execute on function public.risk_fortify(uuid,text,text,integer) to authenticated;
grant execute on function public.risk_end_turn(uuid) to authenticated;
