-- UNO: real multiplayer tables and single-player CPU tables using Aura stakes.
create table if not exists public.uno_games (
  id uuid primary key default gen_random_uuid(),
  creator_user_id uuid not null references public.profiles(id),
  mode text not null check (mode in ('multiplayer','computer')),
  target_players integer not null check (target_players between 2 and 6),
  stake integer not null check (stake > 0),
  pot integer not null default 0 check (pot >= 0),
  status text not null default 'open' check (status in ('open','active','completed','cancelled')),
  phase text not null default 'play' check (phase in ('play','drawn')),
  current_seat integer not null default 1 check (current_seat between 1 and 6),
  direction smallint not null default 1 check (direction in (-1,1)),
  current_color text not null default 'red' check (current_color in ('red','yellow','green','blue')),
  top_card jsonb not null default '{}'::jsonb,
  draw_pile jsonb not null default '[]'::jsonb check (jsonb_typeof(draw_pile)='array'),
  discard_pile jsonb not null default '[]'::jsonb check (jsonb_typeof(discard_pile)='array'),
  drawn_card_id text,
  turn_number integer not null default 1 check (turn_number >= 1),
  winner_player_id uuid,
  winner_user_id uuid references public.profiles(id),
  winner_name text not null default '',
  last_message text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.uno_game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.uno_games(id) on delete cascade,
  user_id uuid references public.profiles(id),
  username text not null,
  is_bot boolean not null default false,
  seat integer not null check (seat between 1 and 6),
  hand jsonb not null default '[]'::jsonb check (jsonb_typeof(hand)='array'),
  uno_called boolean not null default false,
  stake_paid integer not null default 0 check (stake_paid >= 0),
  joined_at timestamptz not null default now(),
  constraint uno_player_identity_check check (
    (is_bot and user_id is null) or (not is_bot and user_id is not null)
  ),
  unique (game_id,seat)
);

create unique index if not exists uno_game_players_user_unique
  on public.uno_game_players(game_id,user_id) where user_id is not null;
create index if not exists uno_games_status_created_idx
  on public.uno_games(status,created_at desc);
create index if not exists uno_players_user_game_idx
  on public.uno_game_players(user_id,game_id);

alter table public.uno_games enable row level security;
alter table public.uno_game_players enable row level security;
revoke all on public.uno_games from public,anon,authenticated;
revoke all on public.uno_game_players from public,anon,authenticated;

create or replace function public.uno_build_deck()
returns jsonb
language sql
volatile
set search_path = pg_catalog, public
as $function$
  with colors(color) as (
    values ('red'::text),('yellow'::text),('green'::text),('blue'::text)
  ),
  numbers as (
    select jsonb_build_object(
      'id',gen_random_uuid()::text,'color',c.color,'type','number','value',n.num::text
    ) as card
    from colors c
    cross join lateral (
      select 0 as num
      union all
      select g.num
      from generate_series(1,9) g(num)
      cross join generate_series(1,2) copies
    ) n
  ),
  actions as (
    select jsonb_build_object(
      'id',gen_random_uuid()::text,'color',c.color,'type',a.action,'value',a.action
    ) as card
    from colors c
    cross join (values ('skip'::text),('reverse'::text),('draw2'::text)) a(action)
    cross join generate_series(1,2) copies
  ),
  wilds as (
    select jsonb_build_object(
      'id',gen_random_uuid()::text,'color',null,'type',w.kind,'value',w.kind
    ) as card
    from (values ('wild'::text),('wild_draw4'::text)) w(kind)
    cross join generate_series(1,4) copies
  )
  select coalesce(jsonb_agg(card order by random()),'[]'::jsonb)
  from (
    select card from numbers
    union all select card from actions
    union all select card from wilds
  ) deck;
$function$;

create or replace function public.uno_next_seat(
  p_after_seat integer,
  p_steps integer,
  p_direction integer,
  p_player_count integer
)
returns integer
language sql
immutable
set search_path = pg_catalog, public
as $function$
  select ((p_after_seat - 1 + p_direction * p_steps) % p_player_count + p_player_count) % p_player_count + 1;
$function$;

create or replace function public.uno_take_cards(p_game_id uuid,p_count integer)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_pile jsonb;
  v_discard jsonb;
  v_taken jsonb := '[]'::jsonb;
  v_card jsonb;
  v_i integer;
begin
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found then raise exception 'Partita UNO non trovata.'; end if;
  v_pile:=coalesce(v_game.draw_pile,'[]'::jsonb);
  v_discard:=coalesce(v_game.discard_pile,'[]'::jsonb);
  for v_i in 1..least(greatest(coalesce(p_count,0),0),50) loop
    if jsonb_array_length(v_pile)=0 then
      if jsonb_array_length(v_discard)=0 then exit; end if;
      select coalesce(jsonb_agg(value order by random()),'[]'::jsonb)
      into v_pile from jsonb_array_elements(v_discard);
      v_discard:='[]'::jsonb;
    end if;
    v_card:=v_pile->0;
    v_taken:=v_taken||jsonb_build_array(v_card);
    v_pile:=v_pile-0;
  end loop;
  update public.uno_games
  set draw_pile=v_pile,discard_pile=v_discard
  where id=p_game_id;
  return v_taken;
end;
$function$;

create or replace function public.uno_state_json(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_players jsonb;
  v_hand jsonb;
  v_my_seat integer;
  v_current_name text;
  v_player_count integer;
begin
  select * into v_game from public.uno_games where id=p_game_id;
  if not found then raise exception 'Partita UNO non trovata.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'player_id',p.id,
    'user_id',p.user_id,
    'username',p.username,
    'is_bot',p.is_bot,
    'seat',p.seat,
    'card_count',jsonb_array_length(p.hand),
    'uno_called',p.uno_called
  ) order by p.seat),'[]'::jsonb),count(*)
  into v_players,v_player_count
  from public.uno_game_players p
  where p.game_id=p_game_id;

  select hand,seat into v_hand,v_my_seat
  from public.uno_game_players
  where game_id=p_game_id and user_id=auth.uid();

  select username into v_current_name
  from public.uno_game_players
  where game_id=p_game_id and seat=v_game.current_seat;

  return jsonb_build_object(
    'id',v_game.id,
    'creator_user_id',v_game.creator_user_id,
    'mode',v_game.mode,
    'target_players',v_game.target_players,
    'player_count',v_player_count,
    'stake',v_game.stake,
    'pot',v_game.pot,
    'status',v_game.status,
    'phase',v_game.phase,
    'current_seat',v_game.current_seat,
    'current_turn_name',v_current_name,
    'is_my_turn',exists(
      select 1 from public.uno_game_players p
      where p.game_id=p_game_id and p.seat=v_game.current_seat and p.user_id=auth.uid()
    ),
    'my_seat',v_my_seat,
    'direction',v_game.direction,
    'current_color',v_game.current_color,
    'top_card',v_game.top_card,
    'my_hand',v_hand,
    'players',v_players,
    'draw_pile_count',jsonb_array_length(v_game.draw_pile),
    'drawn_card_id',case when v_my_seat=v_game.current_seat then v_game.drawn_card_id else null end,
    'turn_number',v_game.turn_number,
    'winner_user_id',v_game.winner_user_id,
    'winner_name',v_game.winner_name,
    'last_message',v_game.last_message,
    'created_at',v_game.created_at,
    'started_at',v_game.started_at,
    'completed_at',v_game.completed_at
  );
end;
$function$;

create or replace function public.uno_complete_game(
  p_game_id uuid,
  p_winner_player_id uuid,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_winner public.uno_game_players%rowtype;
begin
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then return; end if;
  select * into v_winner from public.uno_game_players
  where id=p_winner_player_id and game_id=p_game_id;
  if not found then raise exception 'Vincitore UNO non valido.'; end if;

  if not v_winner.is_bot then
    update public.bet_wallets
    set balance=balance+v_game.pot,updated_at=now()
    where user_id=v_winner.user_id;
    if not found then raise exception 'Portafoglio del vincitore non disponibile.'; end if;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_winner.user_id,v_game.pot,'payout',
      'Vittoria UNO: incasso dell’intero piatto da '||v_game.pot||' Aura.');
  end if;

  update public.uno_games
  set status='completed',
      phase='play',
      winner_player_id=p_winner_player_id,
      winner_user_id=case when v_winner.is_bot then null else v_winner.user_id end,
      winner_name=v_winner.username,
      completed_at=now(),
      last_message=p_message||case when v_winner.is_bot
        then ' Il Computer ha vinto: la puntata viene trattenuta.'
        else ' Hai vinto e hai incassato l’intero piatto!'
      end
  where id=p_game_id;
end;
$function$;

create or replace function public.uno_start_internal(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player record;
  v_deck jsonb;
  v_hand jsonb;
  v_draw_pile jsonb := '[]'::jsonb;
  v_top_card jsonb;
  v_cursor integer := 0;
  v_i integer;
  v_count integer;
begin
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'La sala UNO non è in attesa di avvio.'; end if;
  select count(*) into v_count from public.uno_game_players where game_id=p_game_id;
  if v_count<>v_game.target_players then
    raise exception using message='Per avviare servono tutti i '||v_game.target_players::text||' partecipanti.';
  end if;

  v_deck:=public.uno_build_deck();
  while v_deck->0->>'type'<>'number' loop
    v_deck:=public.uno_build_deck();
  end loop;

  for v_player in
    select id from public.uno_game_players where game_id=p_game_id order by seat
  loop
    v_hand:='[]'::jsonb;
    for v_i in 1..7 loop
      v_hand:=v_hand||jsonb_build_array(v_deck->v_cursor);
      v_cursor:=v_cursor+1;
    end loop;
    update public.uno_game_players set hand=v_hand,uno_called=false
    where id=v_player.id;
  end loop;

  v_top_card:=v_deck->v_cursor;
  v_cursor:=v_cursor+1;
  select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb)
  into v_draw_pile
  from jsonb_array_elements(v_deck) with ordinality as cards(value,ordinality)
  where ordinality>v_cursor;

  update public.uno_games
  set status='active',
      phase='play',
      current_seat=1,
      direction=1,
      current_color=v_top_card->>'color',
      top_card=v_top_card,
      draw_pile=v_draw_pile,
      discard_pile='[]'::jsonb,
      drawn_card_id=null,
      turn_number=1,
      started_at=now(),
      last_message=case when v_game.mode='computer'
        then 'La partita è iniziata. Il tuo turno: affronta tre avversari CPU.'
        else 'La partita è iniziata. Il creatore del tavolo gioca per primo.'
      end
  where id=p_game_id;

  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.uno_apply_play(
  p_game_id uuid,
  p_player_id uuid,
  p_card_id text,
  p_chosen_color text,
  p_call_uno boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
  v_card jsonb;
  v_hand jsonb;
  v_discard jsonb;
  v_card_index integer;
  v_card_type text;
  v_card_color text;
  v_next_seat integer;
  v_steps integer:=1;
  v_direction integer;
  v_penalty integer:=0;
  v_penalty_cards jsonb;
  v_next_player_id uuid;
  v_next_hand jsonb;
  v_message text;
  v_new_color text;
begin
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita UNO non è attiva.'; end if;
  select * into v_player from public.uno_game_players
  where id=p_player_id and game_id=p_game_id and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il turno di questo partecipante.'; end if;

  select element.value,(element.ordinality-1)::integer
  into v_card,v_card_index
  from jsonb_array_elements(v_player.hand) with ordinality as element(value,ordinality)
  where element.value->>'id'=p_card_id;
  if v_card is null then raise exception 'Questa carta non è nella tua mano.'; end if;

  if v_game.phase='drawn' and v_game.drawn_card_id is distinct from p_card_id then
    raise exception 'Dopo aver pescato puoi giocare soltanto la carta appena pescata oppure passare.';
  end if;

  v_card_type:=v_card->>'type';
  v_card_color:=v_card->>'color';
  if v_card_type not in ('wild','wild_draw4')
    and v_card_color is distinct from v_game.current_color
    and not (
      v_card_type=v_game.top_card->>'type'
      and (v_card->>'value') is not distinct from (v_game.top_card->>'value')
    ) then
    raise exception 'Carta non giocabile: deve corrispondere al colore o al simbolo.';
  end if;

  if v_card_type='wild_draw4' and exists (
    select 1 from jsonb_array_elements(v_player.hand) h(value)
    where h.value->>'id'<>p_card_id
      and h.value->>'color'=v_game.current_color
  ) then
    raise exception 'Il +4 può essere giocato soltanto se non hai carte del colore attivo.';
  end if;

  if v_card_type in ('wild','wild_draw4') then
    if p_chosen_color not in ('red','yellow','green','blue') then
      raise exception 'Scegli il colore che deve continuare la partita.';
    end if;
    v_new_color:=p_chosen_color;
  else
    v_new_color:=v_card_color;
  end if;

  v_hand:=v_player.hand-v_card_index;
  v_discard:=v_game.discard_pile||jsonb_build_array(v_game.top_card);
  v_message:=v_player.username||' ha giocato '||
    case v_card_type
      when 'number' then v_card_color||' '||v_card->>'value'
      when 'skip' then 'SALTA'
      when 'reverse' then 'INVERTI'
      when 'draw2' then '+2'
      when 'wild' then 'JOLLY'
      when 'wild_draw4' then 'JOLLY +4'
      else 'una carta'
    end||'.';

  update public.uno_game_players
  set hand=v_hand,uno_called=case when jsonb_array_length(v_hand)=1 then coalesce(p_call_uno,false) else false end
  where id=p_player_id;

  if jsonb_array_length(v_hand)=0 then
    update public.uno_games
    set top_card=v_card,current_color=v_new_color,discard_pile=v_discard,
        drawn_card_id=null,last_message=v_message
    where id=p_game_id;
    perform public.uno_complete_game(p_game_id,p_player_id,v_message||' Mano terminata.');
    return;
  end if;

  if jsonb_array_length(v_hand)=1 then
    if coalesce(p_call_uno,false) then
      v_message:=v_message||' UNO!';
    else
      v_penalty_cards:=public.uno_take_cards(p_game_id,2);
      v_hand:=v_hand||v_penalty_cards;
      update public.uno_game_players set hand=v_hand,uno_called=false where id=p_player_id;
      v_message:=v_message||' Non hai dichiarato UNO: peschi due carte di penalità.';
    end if;
  end if;

  v_direction:=v_game.direction;
  if v_card_type='reverse' then
    v_direction:=-v_direction;
    if v_game.target_players=2 then v_steps:=2; end if;
  elsif v_card_type='skip' then
    v_steps:=2;
  elsif v_card_type='draw2' then
    v_penalty:=2;
    v_steps:=2;
  elsif v_card_type='wild_draw4' then
    v_penalty:=4;
    v_steps:=2;
  end if;

  v_next_seat:=public.uno_next_seat(v_game.current_seat,1,v_direction,v_game.target_players);
  if v_penalty>0 then
    select id,hand into v_next_player_id,v_next_hand
    from public.uno_game_players
    where game_id=p_game_id and seat=v_next_seat
    for update;
    v_penalty_cards:=public.uno_take_cards(p_game_id,v_penalty);
    v_next_hand:=v_next_hand||v_penalty_cards;
    update public.uno_game_players
    set hand=v_next_hand,uno_called=false
    where id=v_next_player_id;
    v_message:=v_message||' '||(
      select username from public.uno_game_players where id=v_next_player_id
    )||' pesca '||v_penalty::text||' carte e salta il turno.';
  end if;

  v_next_seat:=public.uno_next_seat(v_game.current_seat,v_steps,v_direction,v_game.target_players);
  update public.uno_games
  set current_seat=v_next_seat,
      direction=v_direction,
      current_color=v_new_color,
      top_card=v_card,
      discard_pile=v_discard,
      phase='play',
      drawn_card_id=null,
      turn_number=turn_number+1,
      last_message=v_message
  where id=p_game_id;
end;
$function$;

create or replace function public.uno_process_cpu_turns(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
  v_hand jsonb;
  v_card jsonb;
  v_drawn jsonb;
  v_card_type text;
  v_chosen_color text;
  v_next_seat integer;
  v_loop integer;
begin
  for v_loop in 1..30 loop
    select * into v_game from public.uno_games where id=p_game_id for update;
    if not found or v_game.status<>'active' then exit; end if;

    select * into v_player from public.uno_game_players
    where game_id=p_game_id and seat=v_game.current_seat;
    if not found or not v_player.is_bot then exit; end if;

    v_hand:=v_player.hand;
    v_card:=null;
    select e.value into v_card
    from jsonb_array_elements(v_hand) e(value)
    where (
      e.value->>'type'='wild'
      or (e.value->>'type'='wild_draw4' and not exists (
        select 1 from jsonb_array_elements(v_hand) h(value)
        where h.value->>'color'=v_game.current_color
      ))
      or e.value->>'color'=v_game.current_color
      or (
        e.value->>'type'=v_game.top_card->>'type'
        and (e.value->>'value') is not distinct from (v_game.top_card->>'value')
      )
    )
    order by
      case e.value->>'type'
        when 'draw2' then 0 when 'skip' then 1 when 'reverse' then 2
        when 'number' then 3 when 'wild_draw4' then 4 when 'wild' then 5 else 6
      end,
      (select count(*) from jsonb_array_elements(v_hand) h(value)
       where h.value->>'color'=e.value->>'color') desc,
      random()
    limit 1;

    if v_card is null then
      v_drawn:=public.uno_take_cards(p_game_id,1);
      if jsonb_array_length(v_drawn)>0 then
        v_hand:=v_hand||v_drawn;
        update public.uno_game_players set hand=v_hand,uno_called=false where id=v_player.id;
        v_card:=v_drawn->0;
        if not (
          v_card->>'type'='wild'
          or (v_card->>'type'='wild_draw4' and not exists (
            select 1 from jsonb_array_elements(v_hand) h(value)
            where h.value->>'color'=v_game.current_color
          ))
          or v_card->>'color'=v_game.current_color
          or (
            v_card->>'type'=v_game.top_card->>'type'
            and (v_card->>'value') is not distinct from (v_game.top_card->>'value')
          )
        ) then
          v_card:=null;
        end if;
      end if;
    end if;

    if v_card is null then
      v_next_seat:=public.uno_next_seat(v_game.current_seat,1,v_game.direction,v_game.target_players);
      update public.uno_games
      set current_seat=v_next_seat,phase='play',drawn_card_id=null,
          turn_number=turn_number+1,
          last_message=v_player.username||' pesca una carta e passa.'
      where id=p_game_id;
    else
      v_card_type:=v_card->>'type';
      v_chosen_color:=null;
      if v_card_type in ('wild','wild_draw4') then
        select h.value->>'color' into v_chosen_color
        from jsonb_array_elements(v_hand) h(value)
        where h.value->>'color' is not null
        group by h.value->>'color'
        order by count(*) desc,random()
        limit 1;
        if v_chosen_color is null then
          v_chosen_color:=(array['red','yellow','green','blue'])[floor(random()*4)::integer+1];
        end if;
      end if;
      perform public.uno_apply_play(
        p_game_id,v_player.id,v_card->>'id',v_chosen_color,
        jsonb_array_length(v_hand)=2
      );
    end if;
  end loop;
end;
$function$;

create or replace function public.get_uno_lobby()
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
  if v_user_id is null then raise exception 'Devi accedere per giocare a UNO.'; end if;
  select coalesce(balance,0) into v_balance
  from public.bet_wallets where user_id=v_user_id;

  select g.id into v_current_game_id
  from public.uno_games g
  join public.uno_game_players p on p.game_id=g.id
  where p.user_id=v_user_id and g.status in ('open','active')
  order by g.created_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'creator_user_id',g.creator_user_id,
    'creator_name',coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),
    'stake',g.stake,
    'pot',g.pot,
    'target_players',g.target_players,
    'player_count',(select count(*) from public.uno_game_players p where p.game_id=g.id),
    'players',(select coalesce(jsonb_agg(p.username order by p.seat),'[]'::jsonb)
               from public.uno_game_players p where p.game_id=g.id),
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_open_games
  from public.uno_games g
  join public.profiles pr on pr.id=g.creator_user_id
  where g.status='open' and g.mode='multiplayer';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'mode',g.mode,
    'status',g.status,
    'stake',g.stake,
    'pot',g.pot,
    'target_players',g.target_players,
    'winner_user_id',g.winner_user_id,
    'winner_name',g.winner_name,
    'last_message',g.last_message,
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_recent_games
  from (
    select distinct g.*
    from public.uno_games g
    join public.uno_game_players p on p.game_id=g.id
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

create or replace function public.get_uno_game_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null then raise exception 'Devi accedere per vedere la partita.'; end if;
  if not exists (
    select 1 from public.uno_game_players
    where game_id=p_game_id and user_id=auth.uid()
  ) then raise exception 'Non partecipi a questa partita UNO.'; end if;
  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.create_uno_game(
  p_stake integer,
  p_target_players integer,
  p_mode text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_target integer;
  v_pot integer;
  v_game_id uuid;
  v_username text;
  v_bot_names text[]:=array['CPU · Stratega','CPU · Imprevedibile','CPU · Campione'];
  v_i integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una partita UNO.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_mode not in ('multiplayer','computer') then raise exception 'Modalità UNO non valida.'; end if;
  v_target:=case when p_mode='computer' then 4 else p_target_players end;
  if v_target is null or v_target<2 or v_target>6 then
    raise exception 'Scegli un tavolo da 2 a 6 giocatori.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':uno-active',0));
  if exists (
    select 1 from public.uno_games g
    join public.uno_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then raise exception 'Hai già una partita UNO aperta o in corso.'; end if;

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
      then 'Puntata UNO contro il Computer.'
      else 'Puntata UNO multiplayer.'
    end
  );

  v_pot:=p_stake*v_target;
  insert into public.uno_games(
    creator_user_id,mode,target_players,stake,pot,status,last_message
  ) values (
    v_user_id,p_mode,v_target,p_stake,v_pot,'open',
    case when p_mode='computer'
      then 'Tavolo CPU: la tua puntata è reale; le tre quote dei computer sono virtuali.'
      else 'Sala creata: attendi che gli altri Topoloni versino la puntata.'
    end
  ) returning id into v_game_id;

  insert into public.uno_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
  values (v_game_id,v_user_id,v_username,false,1,p_stake);

  if p_mode='computer' then
    for v_i in 1..3 loop
      insert into public.uno_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
      values (v_game_id,null,v_bot_names[v_i],true,v_i+1,0);
    end loop;
    perform public.uno_start_internal(v_game_id);
  end if;

  return public.uno_state_json(v_game_id);
end;
$function$;

create or replace function public.join_uno_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.uno_games%rowtype;
  v_balance integer;
  v_count integer;
  v_seat integer;
  v_username text;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti a UNO.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':uno-active',0));
  if exists (
    select 1 from public.uno_games g
    join public.uno_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then raise exception 'Hai già una partita UNO aperta o in corso.'; end if;

  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'open' or v_game.mode<>'multiplayer' then
    raise exception 'Questa sala UNO non è più disponibile.';
  end if;
  if v_game.creator_user_id=v_user_id then raise exception 'Non puoi unirti alla tua stessa sala.'; end if;

  select count(*),coalesce(max(seat),0)+1
  into v_count,v_seat from public.uno_game_players where game_id=p_game_id;
  if v_count>=v_game.target_players then raise exception 'Il tavolo UNO è già completo.'; end if;

  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;

  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_username from public.profiles where id=v_user_id;

  update public.bet_wallets set balance=balance-v_game.stake,updated_at=now()
  where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (v_user_id,-v_game.stake,'wager','Puntata versata per una partita UNO multiplayer.');

  insert into public.uno_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
  values (p_game_id,v_user_id,v_username,false,v_seat,v_game.stake);

  update public.uno_games
  set pot=pot+v_game.stake,
      last_message=v_username||' è entrato nel tavolo e ha versato '||v_game.stake||' Aura.'
  where id=p_game_id;
  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.start_uno_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per avviare UNO.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Questa sala UNO non è in attesa di avvio.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può avviare la partita.'; end if;
  if v_game.mode<>'multiplayer' then raise exception 'La partita contro il Computer parte automaticamente.'; end if;
  return public.uno_start_internal(p_game_id);
end;
$function$;

create or replace function public.cancel_uno_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player record;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare la sala.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Puoi annullare solo la sala non ancora iniziata.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può annullarlo.'; end if;

  for v_player in
    select user_id,stake_paid from public.uno_game_players
    where game_id=p_game_id and not is_bot and stake_paid>0
    for update
  loop
    update public.bet_wallets set balance=balance+v_player.stake_paid,updated_at=now()
    where user_id=v_player.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_player.user_id,v_player.stake_paid,'refund','Rimborso della puntata per sala UNO annullata.');
  end loop;

  update public.uno_games
  set status='cancelled',completed_at=now(),
      last_message='Sala UNO annullata: tutte le puntate reali sono state restituite.'
  where id=p_game_id;
  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.uno_play_card(
  p_game_id uuid,
  p_card_id text,
  p_chosen_color text default null,
  p_call_uno boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per giocare a UNO.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita UNO non è attiva.'; end if;
  if v_game.phase not in ('play','drawn') then raise exception 'Non puoi giocare una carta in questa fase.'; end if;
  select * into v_player from public.uno_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;

  perform public.uno_apply_play(p_game_id,v_player.id,p_card_id,p_chosen_color,p_call_uno);
  perform public.uno_process_cpu_turns(p_game_id);
  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.uno_draw_card(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
  v_cards jsonb;
  v_hand jsonb;
begin
  if auth.uid() is null then raise exception 'Devi accedere per pescare.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita UNO non è attiva.'; end if;
  if v_game.phase<>'play' then raise exception 'Hai già pescato: gioca la carta pescata oppure passa.'; end if;
  select * into v_player from public.uno_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;

  v_cards:=public.uno_take_cards(p_game_id,1);
  if jsonb_array_length(v_cards)=0 then
    update public.uno_games
    set current_seat=public.uno_next_seat(current_seat,1,direction,target_players),
        phase='play',drawn_card_id=null,turn_number=turn_number+1,
        last_message='Il mazzo è esaurito: il turno passa al giocatore successivo.'
    where id=p_game_id;
    perform public.uno_process_cpu_turns(p_game_id);
    return public.uno_state_json(p_game_id);
  end if;

  v_hand:=v_player.hand||v_cards;
  update public.uno_game_players set hand=v_hand,uno_called=false where id=v_player.id;
  update public.uno_games
  set phase='drawn',drawn_card_id=v_cards->0->>'id',
      last_message=v_player.username||' ha pescato una carta. Può giocarla oppure passare.'
  where id=p_game_id;
  return public.uno_state_json(p_game_id);
end;
$function$;

create or replace function public.uno_pass_turn(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per passare il turno.'; end if;
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' or v_game.phase<>'drawn' then
    raise exception 'Puoi passare soltanto dopo aver pescato una carta.';
  end if;
  select * into v_player from public.uno_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;

  update public.uno_games
  set current_seat=public.uno_next_seat(v_game.current_seat,1,v_game.direction,v_game.target_players),
      phase='play',drawn_card_id=null,turn_number=turn_number+1,
      last_message=v_player.username||' passa il turno.'
  where id=p_game_id;
  perform public.uno_process_cpu_turns(p_game_id);
  return public.uno_state_json(p_game_id);
end;
$function$;

revoke all on function public.uno_build_deck() from public,anon,authenticated;
revoke all on function public.uno_next_seat(integer,integer,integer,integer) from public,anon,authenticated;
revoke all on function public.uno_take_cards(uuid,integer) from public,anon,authenticated;
revoke all on function public.uno_state_json(uuid) from public,anon,authenticated;
revoke all on function public.uno_complete_game(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.uno_start_internal(uuid) from public,anon,authenticated;
revoke all on function public.uno_apply_play(uuid,uuid,text,text,boolean) from public,anon,authenticated;
revoke all on function public.uno_process_cpu_turns(uuid) from public,anon,authenticated;
revoke all on function public.get_uno_lobby() from public,anon,authenticated;
revoke all on function public.get_uno_game_state(uuid) from public,anon,authenticated;
revoke all on function public.create_uno_game(integer,integer,text) from public,anon,authenticated;
revoke all on function public.join_uno_game(uuid) from public,anon,authenticated;
revoke all on function public.start_uno_game(uuid) from public,anon,authenticated;
revoke all on function public.cancel_uno_game(uuid) from public,anon,authenticated;
revoke all on function public.uno_play_card(uuid,text,text,boolean) from public,anon,authenticated;
revoke all on function public.uno_draw_card(uuid) from public,anon,authenticated;
revoke all on function public.uno_pass_turn(uuid) from public,anon,authenticated;

grant execute on function public.get_uno_lobby() to authenticated;
grant execute on function public.get_uno_game_state(uuid) to authenticated;
grant execute on function public.create_uno_game(integer,integer,text) to authenticated;
grant execute on function public.join_uno_game(uuid) to authenticated;
grant execute on function public.start_uno_game(uuid) to authenticated;
grant execute on function public.cancel_uno_game(uuid) to authenticated;
grant execute on function public.uno_play_card(uuid,text,text,boolean) to authenticated;
grant execute on function public.uno_draw_card(uuid) to authenticated;
grant execute on function public.uno_pass_turn(uuid) to authenticated;
