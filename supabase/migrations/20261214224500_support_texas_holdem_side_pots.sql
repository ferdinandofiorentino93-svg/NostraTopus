-- Texas Hold'em showdown: settle the main pot and all side pots by eligibility.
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
  v_winner_users uuid[];
  v_winner_user_id uuid;
  v_message text;
begin
  select * into v_game
  from public.poker_games
  where id=p_game_id
  for update;
  if not found or v_game.status<>'active' then
    return;
  end if;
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

  -- Each contribution level creates a separate pot layer. Folded players
  -- still contribute chips to the layer, but can never win it.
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

  select array_agg(p.user_id order by p.seat)
  into v_winner_users
  from public.poker_game_players p
  where p.game_id=p_game_id
    and not p.is_bot
    and p.user_id is not null
    and coalesce((v_payouts->>p.seat::text)::integer,0)>0;

  if coalesce(v_recipient_count,0)=1 and cardinality(v_winner_users)=1 then
    v_winner_user_id:=v_winner_users[1];
  end if;

  -- Return uncommitted chips and credit each real player with their actual
  -- share of the main/side pots. CPU stacks remain virtual.
  for v_player in
    select *
    from public.poker_game_players
    where game_id=p_game_id and not is_bot and user_id is not null
    order by seat
  loop
    v_payout:=coalesce((v_payouts->>v_player.seat::text)::integer,0);
    update public.bet_wallets
    set balance=balance+v_player.chips+v_payout,
        updated_at=now()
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
    if v_payout>0 then
      insert into public.bet_transactions(user_id,amount,transaction_type,note)
      values (
        v_player.user_id,v_payout,'payout',
        'Texas Hold''em: quota del piatto principale o laterale vinto.'
      );
    end if;
  end loop;

  v_message:=case
    when coalesce(v_recipient_count,0)=1
      then coalesce(v_winner_names,'Un giocatore')||' vince allo showdown con '||coalesce(nullif(v_main_label,''),'la mano migliore')||'.'
    when coalesce(v_recipient_count,0)>1
      then 'Showdown concluso: '||coalesce(v_winner_names,'più vincitori')||' si dividono il piatto principale e gli eventuali piatti laterali.'
    else 'Showdown concluso: piatto distribuito secondo i contributi e le mani idonee.'
  end;

  update public.poker_games
  set status='completed',
      street='showdown',
      winner_user_id=v_winner_user_id,
      winner_name=coalesce(v_winner_names,''),
      winner_hand=coalesce(nullif(v_main_label,''),''),
      completed_at=now(),
      last_message=v_message||' Piatto complessivo: '||v_game.pot::text||' Aura.'
  where id=p_game_id;
end;
$function$;
