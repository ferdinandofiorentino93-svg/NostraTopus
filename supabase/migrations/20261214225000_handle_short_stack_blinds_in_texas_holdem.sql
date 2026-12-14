-- Skip players forced all-in by blinds and auto-run out if nobody can act.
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
  v_eligible_count integer;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;
  if not found or v_game.status<>'open' then
    raise exception 'Il tavolo Poker non è in attesa di avvio.';
  end if;

  select count(*) into v_count
  from public.poker_game_players
  where game_id=p_game_id;
  if v_count<>v_game.target_players then
    raise exception using message='Per avviare servono tutti i '||v_game.target_players::text||' posti al tavolo.';
  end if;

  v_deck:=public.poker_build_deck();
  update public.poker_game_players
  set hole_cards='[]'::jsonb,
      street_commitment=0,
      hand_commitment=0,
      folded=false,
      all_in=false,
      acted=false,
      can_raise=true,
      best_hand=''
  where game_id=p_game_id;

  for v_round in 1..2 loop
    for v_player in
      select id
      from public.poker_game_players
      where game_id=p_game_id
      order by seat
    loop
      update public.poker_game_players
      set hole_cards=hole_cards||jsonb_build_array(v_deck->v_position)
      where id=v_player.id;
      v_position:=v_position+1;
    end loop;
  end loop;

  v_small_seat:=case
    when v_count=2 then v_game.dealer_seat
    else (v_game.dealer_seat%v_count)+1
  end;
  v_big_seat:=(v_small_seat%v_count)+1;
  v_first_seat:=(v_big_seat%v_count)+1;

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

  v_first_seat:=coalesce(
    public.poker_next_eligible(p_game_id,v_big_seat),
    v_first_seat
  );
  select count(*) into v_eligible_count
  from public.poker_game_players
  where game_id=p_game_id and not folded and not all_in;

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

  if v_eligible_count<=1 then
    perform public.poker_progress(p_game_id,v_big_seat);
  end if;

  return public.poker_state_json(p_game_id);
end;
$function$;
