
-- Texas Hold'em is a tournament made of multiple hands.
-- A fold wins only the current hand. Chips stay at the table, blinds rotate,
-- and the match ends only when one seat is the last one with a positive stack.
-- CPU actions and all-in runouts are advanced one visible step per client poll.

alter table public.poker_games
  add column if not exists hand_number integer not null default 1
    check (hand_number > 0);

create or replace function public.poker_next_stack_seat(
  p_game_id uuid,
  p_after_seat integer
)
returns integer
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_target integer;
  v_step integer;
  v_seat integer;
begin
  select target_players into v_target
  from public.poker_games
  where id=p_game_id;

  if coalesce(v_target,0)<2 then return null; end if;

  for v_step in 1..v_target loop
    v_seat:=((greatest(coalesce(p_after_seat,1),1)-1+v_step)%v_target)+1;
    if exists (
      select 1
      from public.poker_game_players
      where game_id=p_game_id and seat=v_seat and chips>0
    ) then
      return v_seat;
    end if;
  end loop;

  return null;
end;
$function$;

revoke all on function public.poker_next_stack_seat(uuid,integer) from public, anon, authenticated;

create or replace function public.poker_finish_match(
  p_game_id uuid,
  p_winner_seat integer,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_winner public.poker_game_players%rowtype;
  v_player public.poker_game_players%rowtype;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;

  select * into v_winner
  from public.poker_game_players
  where game_id=p_game_id and seat=p_winner_seat and chips>0;

  if not found then
    raise exception 'Il vincitore del torneo Texas Hold’em non è valido.';
  end if;

  -- Only the final surviving stack is cashed out. CPU stacks remain virtual.
  for v_player in
    select *
    from public.poker_game_players
    where game_id=p_game_id and not is_bot and user_id is not null and chips>0
    order by seat
    for update
  loop
    update public.bet_wallets
    set balance=balance+v_player.chips,updated_at=now()
    where user_id=v_player.user_id;

    if not found then
      raise exception 'Portafoglio Aura non disponibile per %.',v_player.username;
    end if;

    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (
      v_player.user_id,
      v_player.chips,
      'payout',
      'Texas Hold’em: stack finale restituito al termine del torneo.'
    );
  end loop;

  update public.poker_games
  set status='completed',
      street='showdown',
      pot=0,
      winner_user_id=v_winner.user_id,
      winner_name=v_winner.username,
      winner_hand=coalesce(nullif(v_winner.best_hand,''),'Vincitore del torneo'),
      completed_at=now(),
      last_message=coalesce(nullif(p_message,''),v_winner.username||' vince il torneo Texas Hold’em.')
  where id=p_game_id;
end;
$function$;

revoke all on function public.poker_finish_match(uuid,integer,text) from public, anon, authenticated;

create or replace function public.poker_start_next_hand(
  p_game_id uuid,
  p_previous_result text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_deck jsonb;
  v_position integer:=0;
  v_round integer;
  v_player record;
  v_active_count integer;
  v_dealer_seat integer;
  v_small_seat integer;
  v_big_seat integer;
  v_first_seat integer;
  v_small_paid integer;
  v_big_paid integer;
  v_small_name text;
  v_big_name text;
  v_log jsonb;
  v_pot integer;
  v_next_hand integer;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;

  select count(*) into v_active_count
  from public.poker_game_players
  where game_id=p_game_id and chips>0;

  if v_active_count<=1 then
    select seat into v_dealer_seat
    from public.poker_game_players
    where game_id=p_game_id and chips>0
    order by seat
    limit 1;

    if v_dealer_seat is not null then
      perform public.poker_finish_match(
        p_game_id,
        v_dealer_seat,
        (select username from public.poker_game_players where game_id=p_game_id and seat=v_dealer_seat)
          ||' vince il torneo: è l’unico giocatore rimasto con fiches.'
      );
    end if;
    return;
  end if;

  v_dealer_seat:=public.poker_next_stack_seat(p_game_id,v_game.dealer_seat);
  if v_dealer_seat is null then
    raise exception 'Non è possibile assegnare il dealer per la nuova mano.';
  end if;

  if v_active_count=2 then
    v_small_seat:=v_dealer_seat;
  else
    v_small_seat:=public.poker_next_stack_seat(p_game_id,v_dealer_seat);
  end if;
  v_big_seat:=public.poker_next_stack_seat(p_game_id,v_small_seat);
  v_first_seat:=public.poker_next_stack_seat(p_game_id,v_big_seat);

  if v_small_seat is null or v_big_seat is null then
    raise exception 'Non è possibile assegnare i bui per la nuova mano.';
  end if;

  v_deck:=public.poker_build_deck();

  update public.poker_game_players
  set hole_cards='[]'::jsonb,
      street_commitment=0,
      hand_commitment=0,
      folded=(chips=0),
      all_in=false,
      acted=(chips=0),
      can_raise=(chips>0),
      best_hand=''
  where game_id=p_game_id;

  for v_round in 1..2 loop
    for v_player in
      select id
      from public.poker_game_players
      where game_id=p_game_id and chips>0
      order by seat
    loop
      update public.poker_game_players
      set hole_cards=hole_cards||jsonb_build_array(v_deck->v_position)
      where id=v_player.id;
      v_position:=v_position+1;
    end loop;
  end loop;

  select username into v_small_name
  from public.poker_game_players
  where game_id=p_game_id and seat=v_small_seat;

  select username into v_big_name
  from public.poker_game_players
  where game_id=p_game_id and seat=v_big_seat;

  v_small_paid:=least(
    v_game.small_blind,
    (select chips from public.poker_game_players where game_id=p_game_id and seat=v_small_seat)
  );
  v_big_paid:=least(
    v_game.big_blind,
    (select chips from public.poker_game_players where game_id=p_game_id and seat=v_big_seat)
  );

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

  v_pot:=v_small_paid+v_big_paid;
  v_log:=jsonb_build_array(
    jsonb_build_object(
      'seat',v_small_seat,'username',v_small_name,'action','small_blind',
      'amount',v_small_paid,'street_total',v_small_paid,
      'message',v_small_name||' versa il piccolo buio ('||v_small_paid||' Aura).'
    ),
    jsonb_build_object(
      'seat',v_big_seat,'username',v_big_name,'action','big_blind',
      'amount',v_big_paid,'street_total',v_big_paid,
      'message',v_big_name||' versa il grande buio ('||v_big_paid||' Aura).'
    )
  );

  v_next_hand:=v_game.hand_number+1;

  update public.poker_games
  set hand_number=v_next_hand,
      dealer_seat=v_dealer_seat,
      status='active',
      street='preflop',
      deck=v_deck,
      deck_position=v_position,
      board='[]'::jsonb,
      pot=v_pot,
      current_bet=greatest(v_small_paid,v_big_paid),
      min_raise=big_blind,
      current_seat=coalesce(v_first_seat,v_dealer_seat),
      action_log=v_log,
      winner_user_id=null,
      winner_name='',
      winner_hand='',
      completed_at=null,
      last_message='Mano #'||v_next_hand||'. '||
        coalesce(nullif(p_previous_result,''),'La mano precedente è terminata.')||
        ' Nuova distribuzione: pre-flop.'
  where id=p_game_id;

  -- Do not skip any street, even when a short stack is all-in.
  -- poker_advance_round reveals the flop, turn and river one at a time.
end;
$function$;

revoke all on function public.poker_start_next_hand(uuid,text) from public, anon, authenticated;

create or replace function public.poker_award_folded_hand(
  p_game_id uuid,
  p_winner_seat integer
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_winner public.poker_game_players%rowtype;
  v_remaining integer;
  v_result text;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;

  select * into v_winner
  from public.poker_game_players
  where game_id=p_game_id and seat=p_winner_seat and not folded;

  if not found then raise exception 'Il vincitore della mano non è valido.'; end if;

  update public.poker_game_players
  set chips=chips+v_game.pot
  where game_id=p_game_id and seat=p_winner_seat;

  v_result:=v_winner.username||' vince la mano #'||v_game.hand_number||
    ': tutti gli altri hanno passato. Il torneo continua con gli stack rimasti.';

  update public.poker_games
  set pot=0,last_message=v_result
  where id=p_game_id;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id=p_game_id and chips>0;

  if v_remaining<=1 then
    perform public.poker_finish_match(p_game_id,p_winner_seat,
      v_winner.username||' vince il torneo Texas Hold’em: tutti gli altri stack sono esauriti.');
  else
    perform public.poker_start_next_hand(p_game_id,v_result);
  end if;
end;
$function$;

revoke all on function public.poker_award_folded_hand(uuid,integer) from public, anon, authenticated;

create or replace function public.poker_finish_showdown(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_winner record;
  v_cards jsonb;
  v_rank integer[];
  v_best_rank integer[];
  v_winning_seats integer[];
  v_level integer;
  v_previous_level integer:=0;
  v_contributors integer;
  v_layer_amount integer;
  v_share integer;
  v_remainder integer;
  v_winner_count integer;
  v_winner_index integer;
  v_existing integer;
  v_payout integer;
  v_payouts jsonb:='{}'::jsonb;
  v_main_label text:='';
  v_winner_names text;
  v_recipient_count integer;
  v_message text;
  v_remaining integer;
  v_winner_seat integer;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;
  if jsonb_array_length(v_game.board)<5 then
    raise exception 'Lo showdown richiede il board completo.';
  end if;

  -- Reveal and evaluate every hand still eligible at showdown.
  for v_player in
    select *
    from public.poker_game_players
    where game_id=p_game_id and not folded
    order by seat
  loop
    v_cards:=v_player.hole_cards||v_game.board;
    v_rank:=public.poker_best_rank(v_cards);
    update public.poker_game_players
    set best_hand=public.poker_hand_label(v_rank)
    where id=v_player.id;
  end loop;

  -- Each contribution level creates a separate main/side-pot layer.
  -- Folded players contribute but can never win a layer.
  for v_level in
    select distinct hand_commitment
    from public.poker_game_players
    where game_id=p_game_id and hand_commitment>v_previous_level
    order by hand_commitment
  loop
    select count(*) into v_contributors
    from public.poker_game_players
    where game_id=p_game_id and hand_commitment>=v_level;

    v_layer_amount:=(v_level-v_previous_level)*v_contributors;
    v_best_rank:=null;
    v_winning_seats:=array[]::integer[];

    for v_player in
      select *
      from public.poker_game_players
      where game_id=p_game_id
        and not folded
        and hand_commitment>=v_level
      order by seat
    loop
      v_cards:=v_player.hole_cards||v_game.board;
      v_rank:=public.poker_best_rank(v_cards);
      if v_best_rank is null or v_rank>v_best_rank then
        v_best_rank:=v_rank;
        v_winning_seats:=array[v_player.seat];
      elsif v_rank=v_best_rank then
        v_winning_seats:=array_append(v_winning_seats,v_player.seat);
      end if;
    end loop;

    v_winner_count:=cardinality(v_winning_seats);
    if v_winner_count>0 and v_layer_amount>0 then
      v_share:=floor(v_layer_amount::numeric/v_winner_count)::integer;
      v_remainder:=v_layer_amount-(v_share*v_winner_count);
      if v_previous_level=0 then
        v_main_label:=public.poker_hand_label(v_best_rank);
      end if;

      for v_winner in
        select seat
        from public.poker_game_players
        where game_id=p_game_id and seat=any(v_winning_seats)
        order by seat
      loop
        v_winner_index:=array_position(v_winning_seats,v_winner.seat);
        v_payout:=v_share+case when v_winner_index<=v_remainder then 1 else 0 end;
        v_existing:=coalesce((v_payouts->>v_winner.seat::text)::integer,0);
        v_payouts:=jsonb_set(
          v_payouts,
          array[v_winner.seat::text],
          to_jsonb(v_existing+v_payout),
          true
        );
      end loop;
    end if;

    v_previous_level:=v_level;
  end loop;

  select string_agg(p.username,', ' order by p.seat),count(*)
  into v_winner_names,v_recipient_count
  from public.poker_game_players p
  where p.game_id=p_game_id
    and coalesce((v_payouts->>p.seat::text)::integer,0)>0;

  -- Payouts are returned to each player's in-game stack, not to Aura yet.
  update public.poker_game_players p
  set chips=p.chips+coalesce((v_payouts->>p.seat::text)::integer,0)
  where p.game_id=p_game_id;

  v_message:=case
    when coalesce(v_recipient_count,0)=1
      then coalesce(v_winner_names,'Un giocatore')||' vince la mano #'||
        v_game.hand_number||' allo showdown con '||
        coalesce(nullif(v_main_label,''),'la mano migliore')||'.'
    when coalesce(v_recipient_count,0)>1
      then 'Mano #'||v_game.hand_number||' conclusa: '||
        coalesce(v_winner_names,'più vincitori')||
        ' si dividono il piatto principale e gli eventuali piatti laterali.'
    else 'Mano #'||v_game.hand_number||' conclusa: piatto distribuito secondo i contributi e le mani idonee.'
  end;

  update public.poker_games
  set pot=0,
      winner_user_id=null,
      winner_name=coalesce(v_winner_names,''),
      winner_hand=coalesce(nullif(v_main_label,''),''),
      last_message=v_message
  where id=p_game_id;

  select count(*),min(seat) into v_remaining,v_winner_seat
  from public.poker_game_players
  where game_id=p_game_id and chips>0;

  if v_remaining<=1 then
    perform public.poker_finish_match(
      p_game_id,
      v_winner_seat,
      coalesce(v_winner_names,'Un giocatore')||
        ' vince la mano finale e il torneo Texas Hold’em. '||v_message
    );
  else
    perform public.poker_start_next_hand(p_game_id,v_message);
  end if;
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
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id=p_game_id and not folded;

  if v_remaining=1 then
    select seat into v_winner_seat
    from public.poker_game_players
    where game_id=p_game_id and not folded
    limit 1;

    perform public.poker_award_folded_hand(p_game_id,v_winner_seat);
    return;
  end if;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id=p_game_id and not folded and not all_in;

  if v_eligible<=1 then
    update public.poker_games
    set last_message='Tutti i rilanci sono terminati o i giocatori rimasti sono all-in. Il board verrà scoperto una fase alla volta.'
    where id=p_game_id;
    return;
  end if;

  select count(*) into v_pending
  from public.poker_game_players
  where game_id=p_game_id
    and not folded and not all_in
    and (not acted or street_commitment<v_game.current_bet);

  if v_pending>0 then
    select p.seat into v_next_seat
    from public.poker_game_players p
    where p.game_id=p_game_id
      and not p.folded and not p.all_in
      and (not p.acted or p.street_commitment<v_game.current_bet)
    order by mod(p.seat-p_last_actor_seat+v_game.target_players,v_game.target_players)
    limit 1;

    update public.poker_games
    set current_seat=v_next_seat
    where id=p_game_id;
    return;
  end if;

  if v_game.street='river' then
    perform public.poker_finish_showdown(p_game_id);
    return;
  end if;

  perform public.poker_deal_next_street(p_game_id);

  update public.poker_game_players
  set street_commitment=0,acted=false,can_raise=true
  where game_id=p_game_id and not folded and not all_in;

  select * into v_game
  from public.poker_games
  where id=p_game_id;

  v_next_seat:=public.poker_next_eligible(p_game_id,v_game.dealer_seat);

  update public.poker_games
  set current_bet=0,
      min_raise=big_blind,
      current_seat=coalesce(v_next_seat,v_game.dealer_seat),
      last_message=case v_game.street
        when 'flop' then 'Flop scoperto: inizia un nuovo giro di puntate.'
        when 'turn' then 'Turn scoperto: inizia un nuovo giro di puntate.'
        when 'river' then 'River scoperto: ultimo giro di puntate.'
        else last_message
      end
  where id=p_game_id;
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
  v_raise_chance numeric;
  v_raise_to integer;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then return; end if;

  select * into v_player
  from public.poker_game_players
  where game_id=p_game_id and seat=v_game.current_seat;

  if not found or not v_player.is_bot or v_player.folded or v_player.all_in then
    return;
  end if;

  v_needed:=greatest(0,v_game.current_bet-v_player.street_commitment);

  if jsonb_array_length(v_game.board)>=3 then
    v_cards:=v_player.hole_cards||v_game.board;
    v_rank:=public.poker_best_rank(v_cards);
    v_strength:=(coalesce(v_rank[1],0)*15)+coalesce(v_rank[2],0);
  else
    v_high:=greatest(
      (v_player.hole_cards->0->>'rank')::integer,
      (v_player.hole_cards->1->>'rank')::integer
    );
    v_low:=least(
      (v_player.hole_cards->0->>'rank')::integer,
      (v_player.hole_cards->1->>'rank')::integer
    );

    if v_high=v_low then
      v_strength:=42+v_high;
    else
      v_strength:=v_high+(v_low/10.0)
        +case when v_player.hole_cards->0->>'suit'=v_player.hole_cards->1->>'suit' then 3 else 0 end
        +case when v_high-v_low<=2 then 2 else 0 end
        +case when v_high>=13 then 1.5 else 0 end;
    end if;
  end if;

  v_threshold:=case v_player.bot_style
    when 'tight' then 27
    when 'aggressive' then 17
    else 22
  end;
  v_raise_chance:=case v_player.bot_style
    when 'aggressive' then 0.42
    else 0.18
  end;

  if v_needed>v_player.chips*0.45 then
    v_threshold:=v_threshold+13;
  end if;

  if v_needed=0 then
    if v_strength>=43
      and random()<v_raise_chance
      and v_player.can_raise
      and (v_game.current_bet+v_game.min_raise)<=(v_player.street_commitment+v_player.chips)
    then
      v_raise_to:=v_game.current_bet+v_game.min_raise;
      perform public.poker_apply_action_internal(p_game_id,v_player.id,'raise',v_raise_to);
    else
      perform public.poker_apply_action_internal(p_game_id,v_player.id,'check',null);
    end if;
  elsif v_strength>=v_threshold
    or (v_needed<=greatest(1,floor(v_player.chips*0.08)::integer) and random()<0.35)
  then
    perform public.poker_apply_action_internal(p_game_id,v_player.id,'call',null);
  else
    perform public.poker_apply_action_internal(p_game_id,v_player.id,'fold',null);
  end if;

  -- Exactly one CPU action per call; the client refreshes and shows the new
  -- turn before the next bot is allowed to act.
  perform public.poker_progress(p_game_id,v_player.seat);
end;
$function$;

create or replace function public.poker_advance_round(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_remaining integer;
  v_eligible integer;
  v_board_count integer;
  v_current_bot boolean;
begin
  if auth.uid() is null then raise exception 'Devi accedere al tavolo Poker.'; end if;

  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then
    return public.poker_state_json(p_game_id);
  end if;

  if not exists (
    select 1 from public.poker_game_players
    where game_id=p_game_id and user_id=auth.uid()
  ) then
    raise exception 'Non partecipi a questo tavolo Poker.';
  end if;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id=p_game_id and not folded;

  if v_remaining=1 then
    perform public.poker_progress(p_game_id,v_game.current_seat);
    return public.poker_state_json(p_game_id);
  end if;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id=p_game_id and not folded and not all_in;

  if v_eligible<=1 then
    v_board_count:=jsonb_array_length(v_game.board);

    if v_board_count<5 then
      perform public.poker_deal_next_street(p_game_id);

      update public.poker_game_players
      set street_commitment=0,acted=false,can_raise=true
      where game_id=p_game_id and not folded and not all_in;

      select * into v_game
      from public.poker_games
      where id=p_game_id;

      update public.poker_games
      set current_bet=0,
          min_raise=big_blind,
          current_seat=coalesce(public.poker_next_eligible(p_game_id,v_game.dealer_seat),v_game.dealer_seat),
          last_message=case v_game.street
            when 'flop' then 'Flop scoperto: board in runout.'
            when 'turn' then 'Turn scoperto: board in runout.'
            when 'river' then 'River scoperto: ultimo tratto prima dello showdown.'
            else 'Il board viene completato una carta alla volta.'
          end
      where id=p_game_id;
    else
      perform public.poker_finish_showdown(p_game_id);
    end if;

    return public.poker_state_json(p_game_id);
  end if;

  select is_bot into v_current_bot
  from public.poker_game_players
  where game_id=p_game_id and seat=v_game.current_seat;

  if coalesce(v_current_bot,false) then
    perform public.poker_process_cpu_turns(p_game_id);
  end if;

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

  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then
    raise exception 'La partita non è attiva.';
  end if;

  select * into v_player
  from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;

  if not found then raise exception 'Non è il tuo turno.'; end if;

  perform public.poker_apply_action_internal(p_game_id,v_player.id,p_action,p_amount);
  perform public.poker_progress(p_game_id,v_player.seat);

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
  end if;

  return public.poker_state_json(v_game_id);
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
  v_current_bot boolean:=false;
  v_player_count integer;
  v_remaining integer;
  v_eligible integer;
  v_runout_pending boolean:=false;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id;

  if not found then raise exception 'Partita Poker non trovata.'; end if;

  select * into v_me
  from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid();

  if not found then raise exception 'Non partecipi a questa partita Poker.'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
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
    ) order by p.seat),'[]'::jsonb),
    count(*)
  into v_players,v_player_count
  from public.poker_game_players p
  where p.game_id=p_game_id;

  select username,is_bot into v_current_name,v_current_bot
  from public.poker_game_players
  where game_id=p_game_id and seat=v_game.current_seat;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id=p_game_id and not folded;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id=p_game_id and not folded and not all_in;

  v_runout_pending:=v_game.status='active' and v_remaining>=2 and v_eligible<=1;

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
    'hand_number',v_game.hand_number,
    'board',v_game.board,
    'dealer_seat',v_game.dealer_seat,
    'current_seat',v_game.current_seat,
    'current_player_name',coalesce(v_current_name,''),
    'current_player_is_bot',coalesce(v_current_bot,false),
    'current_bet',v_game.current_bet,
    'min_raise',v_game.min_raise,
    'small_blind',v_game.small_blind,
    'big_blind',v_game.big_blind,
    'runout_pending',v_runout_pending,
    'remaining_players',(select count(*) from public.poker_game_players p where p.game_id=p_game_id and p.chips>0),
    'is_my_turn',(
      v_game.status='active'
      and not v_runout_pending
      and exists (
        select 1 from public.poker_game_players p
        where p.game_id=p_game_id and p.seat=v_game.current_seat
          and p.user_id=auth.uid()
      )
    ),
    'my_seat',v_me.seat,
    'my_stack',coalesce(v_me.chips,0),
    'my_street_commitment',coalesce(v_me.street_commitment,0),
    'call_amount',greatest(0,v_game.current_bet-coalesce(v_me.street_commitment,0)),
    'my_can_raise',coalesce(v_me.can_raise,false),
    'my_hole_cards',v_me.hole_cards,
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

create or replace function public.poker_advance_round(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.poker_games%rowtype;
  v_remaining integer;
  v_eligible integer;
  v_board_count integer;
  v_current_bot boolean;
begin
  if auth.uid() is null then raise exception 'Devi accedere al tavolo Poker.'; end if;

  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then
    return public.poker_state_json(p_game_id);
  end if;

  if not exists (
    select 1 from public.poker_game_players
    where game_id=p_game_id and user_id=auth.uid()
  ) then
    raise exception 'Non partecipi a questo tavolo Poker.';
  end if;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id=p_game_id and not folded;

  if v_remaining=1 then
    perform public.poker_progress(p_game_id,v_game.current_seat);
    return public.poker_state_json(p_game_id);
  end if;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id=p_game_id and not folded and not all_in;

  if v_eligible<=1 then
    v_board_count:=jsonb_array_length(v_game.board);

    if v_board_count<5 then
      perform public.poker_deal_next_street(p_game_id);

      update public.poker_game_players
      set street_commitment=0,acted=false,can_raise=true
      where game_id=p_game_id and not folded and not all_in;

      select * into v_game
      from public.poker_games
      where id=p_game_id;

      update public.poker_games
      set current_bet=0,
          min_raise=big_blind,
          current_seat=coalesce(public.poker_next_eligible(p_game_id,v_game.dealer_seat),v_game.dealer_seat),
          last_message=case v_game.street
            when 'flop' then 'Flop scoperto: board in runout.'
            when 'turn' then 'Turn scoperto: board in runout.'
            when 'river' then 'River scoperto: ultimo tratto prima dello showdown.'
            else 'Il board viene completato una carta alla volta.'
          end
      where id=p_game_id;
    else
      perform public.poker_finish_showdown(p_game_id);
    end if;

    return public.poker_state_json(p_game_id);
  end if;

  select is_bot into v_current_bot
  from public.poker_game_players
  where game_id=p_game_id and seat=v_game.current_seat;

  if coalesce(v_current_bot,false) then
    perform public.poker_process_cpu_turns(p_game_id);
  end if;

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

  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;

  if not found or v_game.status<>'active' then
    raise exception 'La partita non è attiva.';
  end if;

  select * into v_player
  from public.poker_game_players
  where game_id=p_game_id and user_id=auth.uid() and seat=v_game.current_seat
  for update;

  if not found then raise exception 'Non è il tuo turno.'; end if;

  perform public.poker_apply_action_internal(p_game_id,v_player.id,p_action,p_amount);
  perform public.poker_progress(p_game_id,v_player.seat);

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
  end if;

  return public.poker_state_json(v_game_id);
end;
$function$;

revoke all on function public.poker_advance_round(uuid) from public, anon;
grant execute on function public.poker_advance_round(uuid) to authenticated;
revoke all on function public.poker_player_action(uuid,text,integer) from public, anon;
grant execute on function public.poker_player_action(uuid,text,integer) to authenticated;
revoke all on function public.create_poker_game(integer,integer,text) from public, anon;
grant execute on function public.create_poker_game(integer,integer,text) to authenticated;
revoke all on function public.get_poker_game_state(uuid) from public, anon;
grant execute on function public.get_poker_game_state(uuid) to authenticated;
