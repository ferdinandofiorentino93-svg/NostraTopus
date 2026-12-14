-- Texas Hold'em: persistent multiplayer and CPU tables using Aura as play chips.
create table if not exists public.poker_games (
  id uuid primary key default gen_random_uuid(),
  creator_user_id uuid not null references public.profiles(id),
  mode text not null check (mode in ('multiplayer','computer')),
  target_players integer not null check (target_players between 2 and 6),
  stake integer not null check (stake > 0),
  pot integer not null default 0 check (pot >= 0),
  status text not null default 'open' check (status in ('open','active','completed','cancelled')),
  street text not null default 'preflop' check (street in ('preflop','flop','turn','river','showdown')),
  board jsonb not null default '[]'::jsonb check (jsonb_typeof(board)='array'),
  deck jsonb not null default '[]'::jsonb check (jsonb_typeof(deck)='array'),
  deck_position integer not null default 0 check (deck_position >= 0),
  dealer_seat integer not null default 1 check (dealer_seat between 1 and 6),
  current_seat integer not null default 1 check (current_seat between 1 and 6),
  current_bet integer not null default 0 check (current_bet >= 0),
  min_raise integer not null default 1 check (min_raise > 0),
  small_blind integer not null default 1 check (small_blind > 0),
  big_blind integer not null default 2 check (big_blind > 0),
  action_log jsonb not null default '[]'::jsonb check (jsonb_typeof(action_log)='array'),
  winner_user_id uuid references public.profiles(id),
  winner_name text not null default '',
  winner_hand text not null default '',
  last_message text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

create table if not exists public.poker_game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.poker_games(id) on delete cascade,
  user_id uuid references public.profiles(id),
  username text not null,
  is_bot boolean not null default false,
  bot_style text not null default 'balanced' check (bot_style in ('tight','balanced','aggressive')),
  seat integer not null check (seat between 1 and 6),
  hole_cards jsonb not null default '[]'::jsonb check (jsonb_typeof(hole_cards)='array'),
  chips integer not null default 0 check (chips >= 0),
  street_commitment integer not null default 0 check (street_commitment >= 0),
  hand_commitment integer not null default 0 check (hand_commitment >= 0),
  folded boolean not null default false,
  all_in boolean not null default false,
  acted boolean not null default false,
  can_raise boolean not null default true,
  stake_paid integer not null default 0 check (stake_paid >= 0),
  best_hand text not null default '',
  joined_at timestamptz not null default now(),
  constraint poker_player_identity_check check (
    (is_bot and user_id is null) or (not is_bot and user_id is not null)
  ),
  unique (game_id,seat)
);

create unique index if not exists poker_game_players_user_unique
  on public.poker_game_players(game_id,user_id) where user_id is not null;
create index if not exists poker_games_status_created_idx
  on public.poker_games(status,created_at desc);
create index if not exists poker_players_user_game_idx
  on public.poker_game_players(user_id,game_id);

alter table public.poker_games enable row level security;
alter table public.poker_game_players enable row level security;
revoke all on public.poker_games from public,anon,authenticated;
revoke all on public.poker_game_players from public,anon,authenticated;

create or replace function public.poker_build_deck()
returns jsonb
language sql
volatile
set search_path = pg_catalog, public
as $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'rank',r.rank,
        'suit',s.suit,
        'code',(case r.rank when 14 then 'A' when 13 then 'K' when 12 then 'Q' when 11 then 'J' else r.rank::text end)||s.symbol,
        'label',(case r.rank when 14 then 'Asso' when 13 then 'Re' when 12 then 'Donna' when 11 then 'Fante' else r.rank::text end)||' '||s.name
      ) order by random()
    ),
    '[]'::jsonb
  )
  from generate_series(2,14) as r(rank)
  cross join (values
    ('hearts'::text,'♥'::text,'Cuori'::text),
    ('diamonds'::text,'♦'::text,'Quadri'::text),
    ('clubs'::text,'♣'::text,'Fiori'::text),
    ('spades'::text,'♠'::text,'Picche'::text)
  ) as s(suit,symbol,name);
$function$;

create or replace function public.poker_eval_five(p_cards jsonb)
returns integer[]
language plpgsql
immutable
set search_path = pg_catalog, public
as $function$
declare
  v_ranks integer[];
  v_group_ranks integer[];
  v_group_counts integer[];
  v_pairs integer[];
  v_trips integer[];
  v_quads integer[];
  v_kickers integer[];
  v_flush boolean:=false;
  v_straight integer:=0;
  v_high integer;
  v_category integer;
begin
  if jsonb_typeof(p_cards)<>'array' or jsonb_array_length(p_cards)<>5 then
    raise exception 'Per valutare una mano servono esattamente cinque carte.';
  end if;

  select array_agg((x.value->>'rank')::integer order by (x.value->>'rank')::integer desc)
    into v_ranks
  from jsonb_array_elements(p_cards) as x(value);

  select count(distinct x.value->>'suit')=1
    into v_flush
  from jsonb_array_elements(p_cards) as x(value);

  select
    array_agg(g.rank order by g.card_count desc,g.rank desc),
    array_agg(g.card_count order by g.card_count desc,g.rank desc)
  into v_group_ranks,v_group_counts
  from (
    select (x.value->>'rank')::integer as rank,count(*)::integer as card_count
    from jsonb_array_elements(p_cards) as x(value)
    group by (x.value->>'rank')::integer
  ) g;

  for v_high in reverse 14..5 loop
    if v_high=any(v_ranks)
      and (v_high-1)=any(v_ranks)
      and (v_high-2)=any(v_ranks)
      and (v_high-3)=any(v_ranks)
      and (v_high-4)=any(v_ranks) then
      v_straight:=v_high;
      exit;
    end if;
  end loop;
  if v_straight=0 and 14=any(v_ranks) and 5=any(v_ranks)
    and 4=any(v_ranks) and 3=any(v_ranks) and 2=any(v_ranks) then
    v_straight:=5;
  end if;

  select array_agg(rank order by rank desc) into v_quads
  from (
    select (x.value->>'rank')::integer as rank,count(*)::integer as n
    from jsonb_array_elements(p_cards) x(value)
    group by (x.value->>'rank')::integer
    having count(*)=4
  ) q;
  select array_agg(rank order by rank desc) into v_trips
  from (
    select (x.value->>'rank')::integer as rank,count(*)::integer as n
    from jsonb_array_elements(p_cards) x(value)
    group by (x.value->>'rank')::integer
    having count(*)=3
  ) t;
  select array_agg(rank order by rank desc) into v_pairs
  from (
    select (x.value->>'rank')::integer as rank,count(*)::integer as n
    from jsonb_array_elements(p_cards) x(value)
    group by (x.value->>'rank')::integer
    having count(*)=2
  ) p;
  select array_agg(rank order by rank desc) into v_kickers
  from (
    select (x.value->>'rank')::integer as rank,count(*)::integer as n
    from jsonb_array_elements(p_cards) x(value)
    group by (x.value->>'rank')::integer
    having count(*)=1
  ) k;

  if v_flush and v_straight>0 then
    return array[8,v_straight,0,0,0,0];
  elsif coalesce(array_length(v_quads,1),0)=1 then
    return array[7,v_quads[1],coalesce(v_group_ranks[2],0),0,0,0];
  elsif coalesce(array_length(v_trips,1),0)>=1
    and coalesce(array_length(v_pairs,1),0)>=1 then
    return array[6,v_trips[1],v_pairs[1],0,0,0];
  elsif v_flush then
    return array[5,coalesce(v_ranks[1],0),coalesce(v_ranks[2],0),coalesce(v_ranks[3],0),coalesce(v_ranks[4],0),coalesce(v_ranks[5],0)];
  elsif v_straight>0 then
    return array[4,v_straight,0,0,0,0];
  elsif coalesce(array_length(v_trips,1),0)=1 then
    return array[3,v_trips[1],coalesce(v_kickers[1],0),coalesce(v_kickers[2],0),0,0];
  elsif coalesce(array_length(v_pairs,1),0)>=2 then
    return array[2,v_pairs[1],v_pairs[2],coalesce(v_kickers[1],0),0,0];
  elsif coalesce(array_length(v_pairs,1),0)=1 then
    return array[1,v_pairs[1],coalesce(v_kickers[1],0),coalesce(v_kickers[2],0),coalesce(v_kickers[3],0),0];
  else
    return array[0,coalesce(v_ranks[1],0),coalesce(v_ranks[2],0),coalesce(v_ranks[3],0),coalesce(v_ranks[4],0),coalesce(v_ranks[5],0)];
  end if;
end;
$function$;

create or replace function public.poker_best_rank(p_cards jsonb)
returns integer[]
language plpgsql
immutable
set search_path = pg_catalog, public
as $function$
declare
  v_count integer:=jsonb_array_length(p_cards);
  v_i integer;
  v_j integer;
  v_k integer;
  v_l integer;
  v_m integer;
  v_five jsonb;
  v_rank integer[];
  v_best integer[];
begin
  if v_count<5 or v_count>7 then
    raise exception 'La valutazione completa richiede da cinque a sette carte.';
  end if;
  for v_i in 0..v_count-5 loop
    for v_j in v_i+1..v_count-4 loop
      for v_k in v_j+1..v_count-3 loop
        for v_l in v_k+1..v_count-2 loop
          for v_m in v_l+1..v_count-1 loop
            v_five:=jsonb_build_array(
              p_cards->v_i,p_cards->v_j,p_cards->v_k,p_cards->v_l,p_cards->v_m
            );
            v_rank:=public.poker_eval_five(v_five);
            if v_best is null or v_rank>v_best then
              v_best:=v_rank;
            end if;
          end loop;
        end loop;
      end loop;
    end loop;
  end loop;
  return v_best;
end;
$function$;

create or replace function public.poker_hand_label(p_rank integer[])
returns text
language sql
immutable
set search_path = pg_catalog, public
as $function$
  select case coalesce(p_rank[1],-1)
    when 8 then 'Scala colore'
    when 7 then 'Poker'
    when 6 then 'Full'
    when 5 then 'Colore'
    when 4 then 'Scala'
    when 3 then 'Tris'
    when 2 then 'Doppia coppia'
    when 1 then 'Coppia'
    when 0 then 'Carta alta'
    else 'Mano non valutata'
  end;
$function$;

create or replace function public.poker_next_eligible(p_game_id uuid,p_after_seat integer)
returns integer
language plpgsql
stable
set search_path = pg_catalog, public
as $function$
declare
  v_count integer;
  v_step integer;
  v_seat integer;
begin
  select count(*) into v_count from public.poker_game_players where game_id=p_game_id;
  if coalesce(v_count,0)=0 then return null; end if;
  for v_step in 1..v_count loop
    v_seat:=((greatest(coalesce(p_after_seat,1),1)-1+v_step)%v_count)+1;
    if exists (
      select 1 from public.poker_game_players
      where game_id=p_game_id and seat=v_seat and not folded and not all_in
    ) then
      return v_seat;
    end if;
  end loop;
  return null;
end;
$function$;

create or replace function public.poker_deal_next_street(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_board jsonb;
  v_deck jsonb;
  v_position integer;
  v_cards_to_deal integer;
  v_next_street text;
  v_i integer;
begin
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then return; end if;
  v_board:=v_game.board;
  v_position:=v_game.deck_position;
  v_deck:=v_game.deck;

  if jsonb_array_length(v_board)=0 then
    v_next_street:='flop';
    v_cards_to_deal:=3;
  elsif jsonb_array_length(v_board)=3 then
    v_next_street:='turn';
    v_cards_to_deal:=1;
  elsif jsonb_array_length(v_board)=4 then
    v_next_street:='river';
    v_cards_to_deal:=1;
  else
    return;
  end if;

  -- Burn one card before each community-card reveal.
  v_position:=v_position+1;
  for v_i in 1..v_cards_to_deal loop
    v_board:=v_board||jsonb_build_array(v_deck->v_position);
    v_position:=v_position+1;
  end loop;

  update public.poker_games
  set board=v_board,deck_position=v_position,street=v_next_street
  where id=p_game_id;
end;
$function$;

create or replace function public.poker_complete_game(
  p_game_id uuid,
  p_winner_seats integer[],
  p_hand_label text,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_winner_name text;
  v_winner_user_id uuid;
  v_winner_count integer;
  v_base_share integer;
  v_remainder integer;
  v_winnings integer;
  v_index integer;
begin
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then return; end if;
  select count(*) into v_winner_count
  from public.poker_game_players
  where game_id=p_game_id and seat=any(p_winner_seats);
  if v_winner_count<1 then raise exception 'Il vincitore della mano non è valido.'; end if;

  select string_agg(username,' e ' order by seat)
  into v_winner_name
  from public.poker_game_players
  where game_id=p_game_id and seat=any(p_winner_seats);

  if v_winner_count=1 then
    select user_id into v_winner_user_id
    from public.poker_game_players
    where game_id=p_game_id and seat=p_winner_seats[1];
  end if;

  v_base_share:=floor(v_game.pot::numeric/v_winner_count)::integer;
  v_remainder:=v_game.pot-(v_base_share*v_winner_count);

  for v_player in
    select * from public.poker_game_players
    where game_id=p_game_id and not is_bot and user_id is not null
    order by seat
  loop
    v_winnings:=0;
    if v_player.seat=any(p_winner_seats) then
      v_winnings:=v_base_share;
      v_index:=array_position(
        (select array_agg(seat order by seat) from public.poker_game_players where game_id=p_game_id and seat=any(p_winner_seats)),
        v_player.seat
      );
      if v_index is not null and v_index<=v_remainder then
        v_winnings:=v_winnings+1;
      end if;
    end if;

    update public.bet_wallets
    set balance=balance+v_player.chips+v_winnings,updated_at=now()
    where user_id=v_player.user_id;
    if not found then
      raise exception 'Portafoglio Aura non disponibile per %.',v_player.username;
    end if;

    if v_player.chips>0 then
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_player.user_id,v_player.chips,'refund',
        'Texas Hold''em: restituzione dello stack non puntato.'
      );
    end if;
    if v_winnings>0 then
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_player.user_id,v_winnings,'payout',
        'Texas Hold''em: quota del piatto vinto.'
      );
    end if;
  end loop;

  update public.poker_games
  set status='completed',
      street='showdown',
      winner_user_id=v_winner_user_id,
      winner_name=coalesce(v_winner_name,''),
      winner_hand=coalesce(p_hand_label,''),
      completed_at=now(),
      last_message=coalesce(nullif(p_message,''),'Mano conclusa.')||
        ' Piatto: '||v_game.pot::text||' Aura.'
  where id=p_game_id;
end;
$function$;

create or replace function public.poker_finish_showdown(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_cards jsonb;
  v_rank integer[];
  v_best_rank integer[];
  v_winner_seats integer[]:=array[]::integer[];
  v_label text:='';
  v_winner_names text;
begin
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then return; end if;
  if jsonb_array_length(v_game.board)<5 then
    raise exception 'Lo showdown richiede il board completo.';
  end if;

  for v_player in
    select * from public.poker_game_players
    where game_id=p_game_id and not folded
    order by seat
  loop
    v_cards:=v_player.hole_cards||v_game.board;
    v_rank:=public.poker_best_rank(v_cards);
    update public.poker_game_players
    set best_hand=public.poker_hand_label(v_rank)
    where id=v_player.id;

    if v_best_rank is null or v_rank>v_best_rank then
      v_best_rank:=v_rank;
      v_winner_seats:=array[v_player.seat];
      v_label:=public.poker_hand_label(v_rank);
    elsif v_rank=v_best_rank then
      v_winner_seats:=array_append(v_winner_seats,v_player.seat);
    end if;
  end loop;

  select string_agg(username,' e ' order by seat)
  into v_winner_names
  from public.poker_game_players
  where game_id=p_game_id and seat=any(v_winner_seats);

  perform public.poker_complete_game(
    p_game_id,
    v_winner_seats,
    v_label,
    case when cardinality(v_winner_seats)>1
      then 'Parità allo showdown: '||coalesce(v_winner_names,'più vincitori')||' dividono il piatto con '||v_label||'.'
      else coalesce(v_winner_names,'Un giocatore')||' vince allo showdown con '||v_label||'.'
    end
  );
end;
$function$;

create or replace function public.poker_progress(p_game_id uuid,p_last_actor_seat integer)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_remaining integer;
  v_eligible integer;
  v_pending integer;
  v_next_seat integer;
  v_winner_seat integer;
  v_loop integer;
begin
  for v_loop in 1..6 loop
    select * into v_game from public.poker_games where id=p_game_id for update;
    if not found or v_game.status<>'active' then return; end if;

    select count(*) into v_remaining
    from public.poker_game_players
    where game_id=p_game_id and not folded;
    if v_remaining=1 then
      select seat into v_winner_seat
      from public.poker_game_players
      where game_id=p_game_id and not folded
      limit 1;
      perform public.poker_complete_game(
        p_game_id,array[v_winner_seat],null,
        (select username from public.poker_game_players where game_id=p_game_id and seat=v_winner_seat)||
        ' vince: tutti gli altri hanno passato.'
      );
      return;
    end if;

    select count(*) into v_eligible
    from public.poker_game_players
    where game_id=p_game_id and not folded and not all_in;

    if v_eligible<=1 then
      while jsonb_array_length(v_game.board)<5 loop
        perform public.poker_deal_next_street(p_game_id);
        select * into v_game from public.poker_games where id=p_game_id;
        exit when v_game.street='showdown';
      end loop;
      perform public.poker_finish_showdown(p_game_id);
      return;
    end if;

    select count(*) into v_pending
    from public.poker_game_players
    where game_id=p_game_id
      and not folded and not all_in
      and (not acted or street_commitment<v_game.current_bet);

    if v_pending>0 then
      v_next_seat:=public.poker_next_eligible(p_game_id,p_last_actor_seat);
      if v_next_seat is null then
        select min(seat) into v_next_seat
        from public.poker_game_players
        where game_id=p_game_id and not folded and not all_in
          and (not acted or street_commitment<v_game.current_bet);
      end if;
      update public.poker_games set current_seat=v_next_seat where id=p_game_id;
      return;
    end if;

    if v_game.street='river' then
      perform public.poker_finish_showdown(p_game_id);
      return;
    end if;

    perform public.poker_deal_next_street(p_game_id);
    update public.poker_game_players
    set street_commitment=0,acted=false,can_raise=true
    where game_id=p_game_id;
    select * into v_game from public.poker_games where id=p_game_id;
    v_next_seat:=public.poker_next_eligible(p_game_id,v_game.dealer_seat);
    update public.poker_games
    set current_bet=0,
        min_raise=big_blind,
        current_seat=coalesce(v_next_seat,1),
        last_message=case street
          when 'flop' then 'Flop scoperto: inizia un nuovo giro di puntate.'
          when 'turn' then 'Turn scoperto: inizia un nuovo giro di puntate.'
          when 'river' then 'River scoperto: ultimo giro di puntate.'
          else last_message
        end
    where id=p_game_id;
    v_last_actor_seat:=v_game.dealer_seat;
  end loop;
end;
$function$;

create or replace function public.poker_apply_action_internal(
  p_game_id uuid,
  p_player_id uuid,
  p_action text,
  p_amount integer default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_needed integer;
  v_added integer:=0;
  v_target integer;
  v_raise_delta integer;
  v_full_raise boolean:=false;
  v_short_raise boolean:=false;
  v_new_street_commitment integer;
  v_new_min_raise integer;
  v_action text:=lower(coalesce(p_action,''));
  v_message text;
  v_event jsonb;
  v_log jsonb;
begin
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then
    raise exception 'La partita Texas Hold''em non è attiva.';
  end if;
  select * into v_player from public.poker_game_players
  where id=p_player_id and game_id=p_game_id and seat=v_game.current_seat
  for update;
  if not found then raise exception 'Non è il turno di questo giocatore.'; end if;
  if v_player.folded or v_player.all_in then raise exception 'Questo giocatore non può più agire nella mano.'; end if;

  v_needed:=greatest(0,v_game.current_bet-v_player.street_commitment);
  if v_action='fold' then
    update public.poker_game_players
    set folded=true,acted=true,can_raise=false
    where id=v_player.id;
    v_message:=v_player.username||' passa e si ritira dalla mano.';
  elsif v_action='check' then
    if v_needed>0 then raise exception 'Non puoi fare check: devi chiamare % Aura oppure passare.',v_needed; end if;
    update public.poker_game_players set acted=true where id=v_player.id;
    v_message:=v_player.username||' fa check.';
  elsif v_action='call' then
    if v_needed=0 then raise exception 'Non c''è una puntata da chiamare: puoi fare check.'; end if;
    v_added:=least(v_needed,v_player.chips);
    if v_added<1 then raise exception 'Non hai più chips disponibili: puoi soltanto passare.'; end if;
    update public.poker_game_players
    set chips=chips-v_added,
        street_commitment=street_commitment+v_added,
        hand_commitment=hand_commitment+v_added,
        all_in=(chips-v_added)=0,
        acted=true
    where id=v_player.id;
    v_message:=case when v_added<v_needed
      then v_player.username||' va all-in chiamando con '||v_added||' Aura.'
      else v_player.username||' chiama '||v_added||' Aura.'
    end;
  elsif v_action='raise' or v_action='all_in' then
    if not v_player.can_raise then raise exception 'In questo giro non puoi rilanciare di nuovo: puoi chiamare o passare.'; end if;
    if v_action='all_in' then
      v_added:=v_player.chips;
      v_target:=v_player.street_commitment+v_added;
    else
      if p_amount is null then raise exception 'Indica a quanto vuoi portare la puntata nel giro.'; end if;
      v_target:=p_amount;
      if v_target<=v_game.current_bet then raise exception 'Il rilancio deve superare la puntata corrente.'; end if;
      v_added:=v_target-v_player.street_commitment;
    end if;
    if v_added<1 or v_added>v_player.chips then
      raise exception 'Puntata non valida: il tuo stack disponibile è % Aura.',v_player.chips;
    end if;
    v_raise_delta:=v_target-v_game.current_bet;
    if v_raise_delta<=0 then raise exception 'La puntata non aumenta il valore corrente.'; end if;
    if v_raise_delta>=v_game.min_raise then
      v_full_raise:=true;
      v_new_min_raise:=v_raise_delta;
    elsif v_added=v_player.chips then
      v_short_raise:=true;
      v_new_min_raise:=v_game.min_raise;
    else
      raise exception 'Il rilancio minimo deve portare la puntata a % Aura.',v_game.current_bet+v_game.min_raise;
    end if;
    update public.poker_game_players
    set chips=chips-v_added,
        street_commitment=street_commitment+v_added,
        hand_commitment=hand_commitment+v_added,
        all_in=(chips-v_added)=0,
        acted=true
    where id=v_player.id;
    if v_full_raise then
      update public.poker_game_players
      set acted=false,can_raise=true
      where game_id=p_game_id and not folded and not all_in and id<>v_player.id;
      update public.poker_game_players set acted=true where id=v_player.id;
    elsif v_short_raise then
      update public.poker_game_players
      set can_raise=false
      where game_id=p_game_id and not folded and not all_in and id<>v_player.id and acted=true;
    end if;
    v_message:=case when v_action='all_in'
      then v_player.username||' va all-in: porta la puntata a '||v_target||' Aura.'
      else v_player.username||' rilancia fino a '||v_target||' Aura nel giro (+ '||v_added||').'
    end;
  else
    raise exception 'Azione Poker non riconosciuta.';
  end if;

  if v_action in ('raise','all_in') and v_raise_delta>0 then
    update public.poker_games
    set current_bet=v_target,
        min_raise=case when v_full_raise then v_new_min_raise else min_raise end
    where id=p_game_id;
  end if;

  select street_commitment into v_new_street_commitment
  from public.poker_game_players where id=v_player.id;
  v_event:=jsonb_build_object(
    'seat',v_player.seat,
    'username',v_player.username,
    'action',v_action,
    'amount',v_added,
    'street_total',coalesce(v_new_street_commitment,0),
    'message',v_message,
    'created_at',now()
  );
  select coalesce(v_game.action_log,'[]'::jsonb)||jsonb_build_array(v_event)
    into v_log;
  if jsonb_array_length(v_log)>8 then
    select coalesce(jsonb_agg(x.value order by x.ordinality),'[]'::jsonb)
    into v_log
    from jsonb_array_elements(v_log) with ordinality as x(value,ordinality)
    where x.ordinality>jsonb_array_length(v_log)-8;
  end if;
  update public.poker_games
  set pot=pot+v_added,
      action_log=v_log,
      last_message=v_message
  where id=p_game_id;
end;
$function$;

create or replace function public.poker_progress(
  p_game_id uuid,
  p_last_actor_seat integer
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_remaining integer;
  v_eligible integer;
  v_pending integer;
  v_next_seat integer;
  v_winner_seat integer;
  v_loop integer;
  v_street_before text;
begin
  for v_loop in 1..6 loop
    select * into v_game from public.poker_games where id=p_game_id for update;
    if not found or v_game.status<>'active' then return; end if;

    select count(*) into v_remaining
    from public.poker_game_players
    where game_id=p_game_id and not folded;
    if v_remaining=1 then
      select seat into v_winner_seat
      from public.poker_game_players
      where game_id=p_game_id and not folded
      limit 1;
      perform public.poker_complete_game(
        p_game_id,array[v_winner_seat],null,
        (select username from public.poker_game_players where game_id=p_game_id and seat=v_winner_seat)||
        ' vince: tutti gli altri hanno passato.'
      );
      return;
    end if;

    select count(*) into v_eligible
    from public.poker_game_players
    where game_id=p_game_id and not folded and not all_in;

    if v_eligible<=1 then
      while jsonb_array_length(v_game.board)<5 loop
        perform public.poker_deal_next_street(p_game_id);
        select * into v_game from public.poker_games where id=p_game_id;
        exit when v_game.street='showdown';
      end loop;
      perform public.poker_finish_showdown(p_game_id);
      return;
    end if;

    select count(*) into v_pending
    from public.poker_game_players
    where game_id=p_game_id
      and not folded and not all_in
      and (not acted or street_commitment<v_game.current_bet);

    if v_pending>0 then
      v_next_seat:=public.poker_next_eligible(p_game_id,p_last_actor_seat);
      if v_next_seat is null then
        select min(seat) into v_next_seat
        from public.poker_game_players
        where game_id=p_game_id and not folded and not all_in
          and (not acted or street_commitment<v_game.current_bet);
      end if;
      update public.poker_games set current_seat=v_next_seat where id=p_game_id;
      return;
    end if;

    if v_game.street='river' then
      perform public.poker_finish_showdown(p_game_id);
      return;
    end if;

    v_street_before:=v_game.street;
    perform public.poker_deal_next_street(p_game_id);
    update public.poker_game_players
    set street_commitment=0,acted=false,can_raise=true
    where game_id=p_game_id;
    select * into v_game from public.poker_games where id=p_game_id;
    v_next_seat:=public.poker_next_eligible(p_game_id,v_game.dealer_seat);
    update public.poker_games
    set current_bet=0,
        min_raise=big_blind,
        current_seat=coalesce(v_next_seat,1),
        last_message=case v_game.street
          when 'flop' then 'Flop scoperto: inizia un nuovo giro di puntate.'
          when 'turn' then 'Turn scoperto: inizia un nuovo giro di puntate.'
          when 'river' then 'River scoperto: ultimo giro di puntate.'
          else last_message
        end
    where id=p_game_id;
    p_last_actor_seat:=v_game.dealer_seat;
  end loop;
end;
$function$;

create or replace function public.poker_process_cpu_turns(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_cards jsonb;
  v_rank integer[];
  v_strength numeric;
  v_high integer;
  v_low integer;
  v_needed integer;
  v_threshold numeric;
  v_action text;
  v_raise_to integer;
  v_loop integer;
begin
  for v_loop in 1..24 loop
    select * into v_game from public.poker_games where id=p_game_id for update;
    if not found or v_game.status<>'active' then return; end if;
    select * into v_player
    from public.poker_game_players
    where game_id=p_game_id and seat=v_game.current_seat;
    if not found or not v_player.is_bot then return; end if;

    v_needed:=greatest(0,v_game.current_bet-v_player.street_commitment);
    if jsonb_array_length(v_game.board)>=3 then
      v_cards:=v_player.hole_cards||v_game.board;
      v_rank:=public.poker_best_rank(v_cards);
      v_strength:=(coalesce(v_rank[1],0)*15)+coalesce(v_rank[2],0);
    else
      v_high:=greatest((v_player.hole_cards->0->>'rank')::integer,(v_player.hole_cards->1->>'rank')::integer);
      v_low:=least((v_player.hole_cards->0->>'rank')::integer,(v_player.hole_cards->1->>'rank')::integer);
      if v_high=v_low then
        v_strength:=42+v_high;
      else
        v_strength:=v_high+(v_low/10.0)
          +case when v_player.hole_cards->0->>'suit'=v_player.hole_cards->1->>'suit' then 3 else 0 end
          +case when v_high-v_low<=2 then 2 else 0 end
          +case when v_high>=13 then 1.5 else 0 end;
      end if;
    end if;

    v_threshold:=case v_player.bot_style when 'tight' then 27 when 'aggressive' then 17 else 22 end;
    if v_needed>v_player.chips*0.45 then v_threshold:=v_threshold+13; end if;
    if v_needed=0 then
      if v_strength>=43 and random()<case v_player.bot_style when 'aggressive' then 0.42 else 0.18 end
        and v_player.can_raise
        and (v_game.current_bet+v_game.min_raise)<=v_player.street_commitment+v_player.chips then
        v_action:='raise';
        v_raise_to:=v_game.current_bet+v_game.min_raise;
        perform public.poker_apply_action_internal(p_game_id,v_player.id,v_action,v_raise_to);
      else
        perform public.poker_apply_action_internal(p_game_id,v_player.id,'check',null);
      end if;
    elsif v_strength>=v_threshold or (v_needed<=greatest(1,floor(v_player.chips*0.08)::integer) and random()<0.35) then
      perform public.poker_apply_action_internal(p_game_id,v_player.id,'call',null);
    else
      perform public.poker_apply_action_internal(p_game_id,v_player.id,'fold',null);
    end if;
    perform public.poker_progress(p_game_id,v_player.seat);
  end loop;
end;
$function$;

create or replace function public.poker_state_json(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_me public.poker_game_players%rowtype;
  v_players jsonb;
  v_current_name text;
  v_player_count integer;
begin
  select * into v_game from public.poker_games where id=p_game_id;
  if not found then raise exception 'Partita Poker non trovata.'; end if;

  select * into v_me
  from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid();

  select coalesce(jsonb_agg(jsonb_build_object(
    'player_id',p.id,
    'user_id',p.user_id,
    'username',p.username,
    'is_bot',p.is_bot,
    'seat',p.seat,
    'chips',p.chips,
    'street_commitment',p.street_commitment,
    'hand_commitment',p.hand_commitment,
    'folded',p.folded,
    'all_in',p.all_in,
    'acted',p.acted,
    'is_current',p.seat=v_game.current_seat,
    'hole_cards',case when p.user_id=auth.uid() or v_game.status='completed' then p.hole_cards else null end,
    'best_hand',case when v_game.status='completed' then p.best_hand else '' end
  ) order by p.seat),'[]'::jsonb),count(*)
  into v_players,v_player_count
  from public.poker_game_players p
  where p.game_id=p_game_id;

  select username into v_current_name
  from public.poker_game_players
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
    'street',v_game.street,
    'board',v_game.board,
    'dealer_seat',v_game.dealer_seat,
    'current_seat',v_game.current_seat,
    'current_player_name',coalesce(v_current_name,''),
    'current_bet',v_game.current_bet,
    'min_raise',v_game.min_raise,
    'small_blind',v_game.small_blind,
    'big_blind',v_game.big_blind,
    'is_my_turn',exists(
      select 1 from public.poker_game_players p
      where p.game_id=p_game_id and p.seat=v_game.current_seat and p.user_id=auth.uid()
    ),
    'my_seat',v_me.seat,
    'my_stack',coalesce(v_me.chips,0),
    'my_street_commitment',coalesce(v_me.street_commitment,0),
    'call_amount',greatest(0,v_game.current_bet-coalesce(v_me.street_commitment,0)),
    'my_can_raise',coalesce(v_me.can_raise,false),
    'my_hole_cards',case when v_game.status='completed' then v_me.hole_cards else v_me.hole_cards end,
    'players',v_players,
    'action_log',v_game.action_log,
    'winner_user_id',v_game.winner_user_id,
    'winner_name',v_game.winner_name,
    'winner_hand',v_game.winner_hand,
    'last_message',v_game.last_message,
    'created_at',v_game.created_at,
    'started_at',v_game.started_at,
    'completed_at',v_game.completed_at
  );
end;
$function$;

create or replace function public.poker_start_internal(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player record;
  v_deck jsonb;
  v_position integer:=0;
  v_round integer;
  v_count integer;
  v_small_seat integer;
  v_big_seat integer;
  v_first_seat integer;
  v_small_paid integer;
  v_big_paid integer;
  v_small_name text;
  v_big_name text;
  v_log jsonb:='[]'::jsonb;
begin
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then
    raise exception 'Il tavolo Poker non è in attesa di avvio.';
  end if;
  select count(*) into v_count from public.poker_game_players where game_id=p_game_id;
  if v_count<>v_game.target_players then
    raise exception using message='Per avviare servono tutti i '||v_game.target_players::text||' posti al tavolo.';
  end if;

  v_deck:=public.poker_build_deck();
  update public.poker_game_players
  set hole_cards='[]'::jsonb,street_commitment=0,hand_commitment=0,
      folded=false,all_in=false,acted=false,can_raise=true,best_hand=''
  where game_id=p_game_id;
  for v_round in 1..2 loop
    for v_player in
      select id from public.poker_game_players where game_id=p_game_id order by seat
    loop
      update public.poker_game_players
      set hole_cards=hole_cards||jsonb_build_array(v_deck->v_position)
      where id=v_player.id;
      v_position:=v_position+1;
    end loop;
  end loop;

  v_small_seat:=case when v_count=2 then v_game.dealer_seat else (v_game.dealer_seat%v_count)+1 end;
  v_big_seat:=(v_small_seat%v_count)+1;
  v_first_seat:=(v_big_seat%v_count)+1;

  select username into v_small_name from public.poker_game_players where game_id=p_game_id and seat=v_small_seat;
  select username into v_big_name from public.poker_game_players where game_id=p_game_id and seat=v_big_seat;

  v_small_paid:=least(v_game.small_blind,
    (select chips from public.poker_game_players where game_id=p_game_id and seat=v_small_seat));
  v_big_paid:=least(v_game.big_blind,
    (select chips from public.poker_game_players where game_id=p_game_id and seat=v_big_seat));

  update public.poker_game_players
  set chips=chips-v_small_paid,
      street_commitment=v_small_paid,
      hand_commitment=v_small_paid,
      all_in=(chips-v_small_paid)=0
  where game_id=p_game_id and seat=v_small_seat;
  update public.poker_game_players
  set chips=chips-v_big_paid,
      street_commitment=v_big_paid,
      hand_commitment=v_big_paid,
      all_in=(chips-v_big_paid)=0
  where game_id=p_game_id and seat=v_big_seat;

  v_log:=jsonb_build_array(
    jsonb_build_object('seat',v_small_seat,'username',v_small_name,'action','small_blind','amount',v_small_paid,'street_total',v_small_paid,'message',v_small_name||' versa il piccolo buio ('||v_small_paid||' Aura).'),
    jsonb_build_object('seat',v_big_seat,'username',v_big_name,'action','big_blind','amount',v_big_paid,'street_total',v_big_paid,'message',v_big_name||' versa il grande buio ('||v_big_paid||' Aura).')
  );

  update public.poker_games
  set status='active',
      street='preflop',
      deck=v_deck,
      deck_position=v_position,
      board='[]'::jsonb,
      pot=v_small_paid+v_big_paid,
      current_bet=greatest(v_small_paid,v_big_paid),
      min_raise=big_blind,
      current_seat=v_first_seat,
      action_log=v_log,
      started_at=now(),
      last_message='Carte distribuite. Bui: '||v_game.small_blind||'/'||v_game.big_blind||' Aura. Si parte dal pre-flop.'
  where id=p_game_id;

  return public.poker_state_json(p_game_id);
end;
$function$;

create or replace function public.get_poker_lobby()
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
  if v_user_id is null then raise exception 'Devi accedere per giocare a Poker.'; end if;
  select coalesce(balance,0) into v_balance from public.bet_wallets where user_id=v_user_id;

  select g.id into v_current_game_id
  from public.poker_games g
  join public.poker_game_players p on p.game_id=g.id
  where p.user_id=v_user_id and g.status in ('open','active')
  order by g.created_at desc limit 1;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'creator_user_id',g.creator_user_id,
    'creator_name',coalesce(nullif(pr.username,''),nullif(pr.display_name,''),'Topolone'),
    'stake',g.stake,
    'pot',g.pot,
    'target_players',g.target_players,
    'player_count',(select count(*) from public.poker_game_players p where p.game_id=g.id),
    'players',(select coalesce(jsonb_agg(p.username order by p.seat),'[]'::jsonb)
      from public.poker_game_players p where p.game_id=g.id),
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_open_games
  from public.poker_games g
  join public.profiles pr on pr.id=g.creator_user_id
  where g.status='open' and g.mode='multiplayer';

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',g.id,
    'mode',g.mode,
    'status',g.status,
    'stake',g.stake,
    'pot',g.pot,
    'target_players',g.target_players,
    'winner_name',g.winner_name,
    'winner_hand',g.winner_hand,
    'last_message',g.last_message,
    'created_at',g.created_at
  ) order by g.created_at desc),'[]'::jsonb)
  into v_recent_games
  from (
    select distinct g.*
    from public.poker_games g
    join public.poker_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('completed','cancelled')
    order by g.created_at desc
    limit 10
  ) g;

  return jsonb_build_object(
    'open_games',v_open_games,
    'recent_games',v_recent_games,
    'current_game_id',v_current_game_id,
    'wallet_balance',v_balance
  );
end;
$function$;

create or replace function public.get_poker_game_state(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null then raise exception 'Devi accedere per vedere la partita.'; end if;
  if not exists (
    select 1 from public.poker_game_players
    where game_id=p_game_id and user_id=auth.uid()
  ) then raise exception 'Non partecipi a questa partita Poker.'; end if;
  return public.poker_state_json(p_game_id);
end;
$function$;

create or replace function public.create_poker_game(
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
  v_game_id uuid;
  v_username text;
  v_bot_names text[]:=array['CPU · Prudente','CPU · Audace','CPU · Calcolatore'];
  v_bot_styles text[]:=array['tight','aggressive','balanced'];
  v_i integer;
  v_small_blind integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare un tavolo Poker.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_mode not in ('multiplayer','computer') then raise exception 'Modalità Poker non valida.'; end if;
  v_target:=case when p_mode='computer' then 4 else p_target_players end;
  if v_target is null or v_target<2 or v_target>6 then
    raise exception 'Scegli un tavolo da 2 a 6 giocatori.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':poker-active',0));
  if exists (
    select 1 from public.poker_games g
    join public.poker_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then raise exception 'Hai già un tavolo Poker aperto o una partita in corso.'; end if;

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
      then 'Buy-in Texas Hold''em contro il Computer.'
      else 'Buy-in Texas Hold''em multiplayer.'
    end
  );

  v_small_blind:=greatest(1,floor(p_stake::numeric/20)::integer);
  insert into public.poker_games(
    creator_user_id,mode,target_players,stake,pot,status,small_blind,big_blind,last_message
  ) values (
    v_user_id,p_mode,v_target,p_stake,0,'open',
    v_small_blind,v_small_blind*2,
    case when p_mode='computer'
      then 'La partita CPU parte subito. La tua puntata è reale; gli stack dei tre computer sono virtuali.'
      else 'Tavolo creato: attendi gli altri Topoloni e avvia la partita quando i posti sono completi.'
    end
  ) returning id into v_game_id;

  insert into public.poker_game_players(game_id,user_id,username,is_bot,seat,chips,stake_paid)
  values (v_game_id,v_user_id,v_username,false,1,p_stake,p_stake);

  if p_mode='computer' then
    for v_i in 1..3 loop
      insert into public.poker_game_players(
        game_id,user_id,username,is_bot,bot_style,seat,chips,stake_paid
      ) values (
        v_game_id,null,v_bot_names[v_i],true,v_bot_styles[v_i],v_i+1,p_stake,0
      );
    end loop;
    perform public.poker_start_internal(v_game_id);
    perform public.poker_process_cpu_turns(v_game_id);
  end if;

  return public.poker_state_json(v_game_id);
end;
$function$;

create or replace function public.join_poker_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_game public.poker_games%rowtype;
  v_balance integer;
  v_count integer;
  v_seat integer;
  v_username text;
begin
  if v_user_id is null then raise exception 'Devi accedere per unirti a un tavolo Poker.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':poker-active',0));
  if exists (
    select 1 from public.poker_games g
    join public.poker_game_players p on p.game_id=g.id
    where p.user_id=v_user_id and g.status in ('open','active')
  ) then raise exception 'Hai già un tavolo Poker aperto o una partita in corso.'; end if;

  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'open' or v_game.mode<>'multiplayer' then
    raise exception 'Questo tavolo Poker non è più disponibile.';
  end if;
  if v_game.creator_user_id=v_user_id then raise exception 'Non puoi unirti al tuo stesso tavolo.'; end if;

  select count(*),coalesce(max(seat),0)+1
  into v_count,v_seat
  from public.poker_game_players where game_id=p_game_id;
  if v_count>=v_game.target_players then raise exception 'Il tavolo Poker è già completo.'; end if;

  select balance into v_balance
  from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<v_game.stake then raise exception 'Non hai Aura sufficienti per il buy-in del tavolo.'; end if;

  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
  into v_username from public.profiles where id=v_user_id;

  update public.bet_wallets set balance=balance-v_game.stake,updated_at=now()
  where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values (v_user_id,-v_game.stake,'wager','Buy-in versato per un tavolo Texas Hold''em.');

  insert into public.poker_game_players(game_id,user_id,username,is_bot,seat,chips,stake_paid)
  values (p_game_id,v_user_id,v_username,false,v_seat,v_game.stake,v_game.stake);

  update public.poker_games
  set last_message=v_username||' è entrato al tavolo e ha versato il buy-in di '||v_game.stake||' Aura.'
  where id=p_game_id;
  return public.poker_state_json(p_game_id);
end;
$function$;

create or replace function public.start_poker_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per avviare la partita Poker.'; end if;
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Questo tavolo non è in attesa di avvio.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può avviare la partita.'; end if;
  if v_game.mode<>'multiplayer' then raise exception 'La partita contro il Computer parte automaticamente.'; end if;
  perform public.poker_start_internal(p_game_id);
  return public.poker_state_json(p_game_id);
end;
$function$;

create or replace function public.cancel_poker_game(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player record;
begin
  if auth.uid() is null then raise exception 'Devi accedere per annullare il tavolo.'; end if;
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'open' then raise exception 'Puoi annullare soltanto un tavolo non ancora iniziato.'; end if;
  if v_game.creator_user_id<>auth.uid() then raise exception 'Solo chi ha creato il tavolo può annullarlo.'; end if;

  for v_player in
    select user_id,stake_paid
    from public.poker_game_players
    where game_id=p_game_id and not is_bot and user_id is not null and stake_paid>0
    for update
  loop
    update public.bet_wallets
    set balance=balance+v_player.stake_paid,updated_at=now()
    where user_id=v_player.user_id;
    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_player.user_id,v_player.stake_paid,'refund','Buy-in Texas Hold''em restituito: tavolo annullato.');
  end loop;

  update public.poker_games
  set status='cancelled',completed_at=now(),
      last_message='Tavolo Poker annullato: tutti i buy-in reali sono stati restituiti.'
  where id=p_game_id;
  return public.poker_state_json(p_game_id);
end;
$function$;

create or replace function public.poker_player_action(
  p_game_id uuid,
  p_action text,
  p_amount integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
begin
  if auth.uid() is null then raise exception 'Devi accedere per giocare una mano.'; end if;
  select * into v_game from public.poker_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita non è attiva.'; end if;
  select * into v_player
  from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;
  if not found then raise exception 'Non è il tuo turno.'; end if;

  perform public.poker_apply_action_internal(p_game_id,v_player.id,p_action,p_amount);
  perform public.poker_progress(p_game_id,v_player.seat);
  perform public.poker_process_cpu_turns(p_game_id);
  return public.poker_state_json(p_game_id);
end;
$function$;

revoke all on function public.poker_build_deck() from public,anon,authenticated;
revoke all on function public.poker_eval_five(jsonb) from public,anon,authenticated;
revoke all on function public.poker_best_rank(jsonb) from public,anon,authenticated;
revoke all on function public.poker_hand_label(integer[]) from public,anon,authenticated;
revoke all on function public.poker_next_eligible(uuid,integer) from public,anon,authenticated;
revoke all on function public.poker_deal_next_street(uuid) from public,anon,authenticated;
revoke all on function public.poker_complete_game(uuid,integer[],text,text) from public,anon,authenticated;
revoke all on function public.poker_finish_showdown(uuid) from public,anon,authenticated;
revoke all on function public.poker_progress(uuid,integer) from public,anon,authenticated;
revoke all on function public.poker_apply_action_internal(uuid,uuid,text,integer) from public,anon,authenticated;
revoke all on function public.poker_process_cpu_turns(uuid) from public,anon,authenticated;
revoke all on function public.poker_state_json(uuid) from public,anon,authenticated;
revoke all on function public.poker_start_internal(uuid) from public,anon,authenticated;
revoke all on function public.get_poker_lobby() from public,anon,authenticated;
revoke all on function public.get_poker_game_state(uuid) from public,anon,authenticated;
revoke all on function public.create_poker_game(integer,integer,text) from public,anon,authenticated;
revoke all on function public.join_poker_game(uuid) from public,anon,authenticated;
revoke all on function public.start_poker_game(uuid) from public,anon,authenticated;
revoke all on function public.cancel_poker_game(uuid) from public,anon,authenticated;
revoke all on function public.poker_player_action(uuid,text,integer) from public,anon,authenticated;

grant execute on function public.get_poker_lobby() to authenticated;
grant execute on function public.get_poker_game_state(uuid) to authenticated;
grant execute on function public.create_poker_game(integer,integer,text) to authenticated;
grant execute on function public.join_poker_game(uuid) to authenticated;
grant execute on function public.start_poker_game(uuid) to authenticated;
grant execute on function public.cancel_poker_game(uuid) to authenticated;
grant execute on function public.poker_player_action(uuid,text,integer) to authenticated;
