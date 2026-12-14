
alter table public.poker_games
  add column if not exists hand_history jsonb not null default '[]'::jsonb,
  add column if not exists next_automation_at timestamptz,
  add column if not exists cashout_user_id uuid,
  add column if not exists cashout_amount integer not null default 0;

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
  v_previous_level integer := 0;
  v_contributors integer;
  v_only_contributor integer;
  v_layer_amount integer;
  v_share integer;
  v_remainder integer;
  v_winner_count integer;
  v_winner_index integer;
  v_existing integer;
  v_payout integer;
  v_total_paid integer := 0;
  v_payouts jsonb := '{}'::jsonb;
  v_layer_winners jsonb;
  v_layers jsonb := '[]'::jsonb;
  v_main_winners jsonb := '[]'::jsonb;
  v_main_label text := '';
  v_main_names text := '';
  v_winner_names text := '';
  v_recipient_count integer;
  v_layer_kind text;
  v_layer_names text;
  v_message text;
  v_player_results jsonb;
  v_history_item jsonb;
  v_remaining integer;
  v_winner_seat integer;
begin
  select * into v_game
  from public.poker_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'active' then return; end if;
  if jsonb_array_length(v_game.board) < 5 then
    raise exception 'Lo showdown richiede il board completo.';
  end if;

  -- Evaluate every hand still active. Folded players continue contributing
  -- to the pot, but are never eligible to win a contested layer.
  for v_player in
    select *
    from public.poker_game_players
    where game_id = p_game_id and not folded
    order by seat
  loop
    v_cards := v_player.hole_cards || v_game.board;
    v_rank := public.poker_best_rank(v_cards);
    update public.poker_game_players
    set best_hand = public.poker_hand_label(v_rank)
    where id = v_player.id;
  end loop;

  -- Each contribution level creates a main or side-pot layer. A layer with
  -- one contributor is an uncalled bet and must be returned to that player,
  -- even if they later folded. If every contributor to a side pot folded,
  -- that dead side pot goes to the best hand among the players still active.
  for v_level in
    select distinct hand_commitment
    from public.poker_game_players
    where game_id = p_game_id and hand_commitment > 0
    order by hand_commitment
  loop
    select count(*)::integer, min(seat)
    into v_contributors, v_only_contributor
    from public.poker_game_players
    where game_id = p_game_id and hand_commitment >= v_level;

    v_layer_amount := (v_level - v_previous_level) * v_contributors;
    v_best_rank := null;
    v_winning_seats := array[]::integer[];
    v_layer_winners := '[]'::jsonb;

    if v_contributors = 1 then
      v_winning_seats := array[v_only_contributor];
      v_layer_kind := 'Rimborso puntata non coperta';
    else
      v_layer_kind := case when v_previous_level = 0
        then 'Piatto principale'
        else 'Piatto laterale'
      end;

      for v_player in
        select *
        from public.poker_game_players
        where game_id = p_game_id
          and not folded
          and hand_commitment >= v_level
        order by seat
      loop
        v_cards := v_player.hole_cards || v_game.board;
        v_rank := public.poker_best_rank(v_cards);
        if v_best_rank is null or v_rank > v_best_rank then
          v_best_rank := v_rank;
          v_winning_seats := array[v_player.seat];
        elsif v_rank = v_best_rank then
          v_winning_seats := array_append(v_winning_seats, v_player.seat);
        end if;
      end loop;

      if cardinality(v_winning_seats) = 0 then
        v_layer_kind := 'Piatto laterale non conteso';
        for v_player in
          select *
          from public.poker_game_players
          where game_id = p_game_id and not folded
          order by seat
        loop
          v_cards := v_player.hole_cards || v_game.board;
          v_rank := public.poker_best_rank(v_cards);
          if v_best_rank is null or v_rank > v_best_rank then
            v_best_rank := v_rank;
            v_winning_seats := array[v_player.seat];
          elsif v_rank = v_best_rank then
            v_winning_seats := array_append(v_winning_seats, v_player.seat);
          end if;
        end loop;
      end if;
    end if;

    v_winner_count := cardinality(v_winning_seats);
    if v_winner_count < 1 then
      raise exception 'Impossibile assegnare il livello di piatto da % Aura: nessun vincitore valido.', v_layer_amount;
    end if;

    v_share := floor(v_layer_amount::numeric / v_winner_count)::integer;
    v_remainder := v_layer_amount - (v_share * v_winner_count);

    if v_previous_level = 0 and v_layer_kind <> 'Rimborso puntata non coperta' then
      v_main_label := public.poker_hand_label(v_best_rank);
    end if;

    for v_winner in
      select seat, username
      from public.poker_game_players
      where game_id = p_game_id and seat = any(v_winning_seats)
      order by seat
    loop
      v_winner_index := array_position(v_winning_seats, v_winner.seat);
      v_payout := v_share + case when v_winner_index <= v_remainder then 1 else 0 end;
      v_existing := coalesce((v_payouts ->> v_winner.seat::text)::integer, 0);
      v_payouts := jsonb_set(
        v_payouts,
        array[v_winner.seat::text],
        to_jsonb(v_existing + v_payout),
        true
      );
      v_layer_winners := v_layer_winners || jsonb_build_array(jsonb_build_object(
        'seat', v_winner.seat,
        'username', v_winner.username,
        'amount', v_payout
      ));
    end loop;

    if v_previous_level = 0 and v_layer_kind <> 'Rimborso puntata non coperta' then
      v_main_winners := v_layer_winners;
    end if;

    select string_agg(x.value ->> 'username', ', ' order by (x.value ->> 'seat')::integer)
    into v_layer_names
    from jsonb_array_elements(v_layer_winners) as x(value);

    v_layers := v_layers || jsonb_build_array(jsonb_build_object(
      'kind', v_layer_kind,
      'amount', v_layer_amount,
      'winners', v_layer_winners,
      'summary', coalesce(v_layer_names, 'Nessun destinatario')
    ));

    v_previous_level := v_level;
  end loop;

  select coalesce(sum(value::integer), 0)::integer
  into v_total_paid
  from jsonb_each_text(v_payouts);

  if v_total_paid <> v_game.pot then
    raise exception 'Contabilità Poker non quadrata: piatto % Aura, assegnati % Aura. La mano non è stata liquidata.',
      v_game.pot, v_total_paid;
  end if;

  select string_agg(p.username, ', ' order by p.seat), count(*)
  into v_winner_names, v_recipient_count
  from public.poker_game_players p
  where p.game_id = p_game_id
    and coalesce((v_payouts ->> p.seat::text)::integer, 0) > 0;

  select string_agg(x.value ->> 'username', ', ' order by (x.value ->> 'seat')::integer)
  into v_main_names
  from jsonb_array_elements(v_main_winners) as x(value);

  -- Capture each player's stack immediately before and after this hand.
  -- chips + hand_commitment is the stack before the first bet of this hand.
  select coalesce(jsonb_agg(jsonb_build_object(
    'seat', p.seat,
    'username', p.username,
    'is_bot', p.is_bot,
    'starting_stack', p.chips + p.hand_commitment,
    'contribution', p.hand_commitment,
    'payout', coalesce((v_payouts ->> p.seat::text)::integer, 0),
    'ending_stack', p.chips + coalesce((v_payouts ->> p.seat::text)::integer, 0),
    'folded', p.folded,
    'best_hand', p.best_hand,
    'eliminated', (p.chips + coalesce((v_payouts ->> p.seat::text)::integer, 0)) = 0
  ) order by p.seat), '[]'::jsonb)
  into v_player_results
  from public.poker_game_players p
  where p.game_id = p_game_id;

  v_message := 'Mano #' || v_game.hand_number || ' conclusa. ' ||
    case
      when coalesce(v_main_names, '') <> ''
        then 'Piatto principale: ' || v_main_names ||
          case when coalesce(v_main_label, '') <> '' then ' con ' || v_main_label else '' end || '. '
      else ''
    end ||
    coalesce((
      select string_agg(
        (x.value ->> 'kind') || ': ' ||
        coalesce(x.value ->> 'summary', '') || ' (' ||
        coalesce(x.value ->> 'amount', '0') || ' Aura).',
        ' '
        order by x.ordinality
      )
      from jsonb_array_elements(v_layers) with ordinality as x(value, ordinality)
      where x.value ->> 'kind' <> 'Piatto principale'
    ), '');

  v_history_item := jsonb_build_object(
    'hand_number', v_game.hand_number,
    'outcome', 'showdown',
    'pot_total', v_game.pot,
    'board', v_game.board,
    'main_hand', v_main_label,
    'main_winners', v_main_winners,
    'layers', v_layers,
    'players', v_player_results,
    'completed_at', now()
  );

  -- Credit the in-game stacks exactly once. The entire pot must have been
  -- assigned above, otherwise the transaction is aborted instead of losing
  -- or duplicating chips.
  update public.poker_game_players p
  set chips = p.chips + coalesce((v_payouts ->> p.seat::text)::integer, 0)
  where p.game_id = p_game_id;

  update public.poker_games
  set pot = 0,
      winner_user_id = null,
      winner_name = coalesce(v_winner_names, ''),
      winner_hand = coalesce(nullif(v_main_label, ''), ''),
      last_message = v_message,
      hand_history = coalesce(hand_history, '[]'::jsonb) || jsonb_build_array(v_history_item)
  where id = p_game_id;

  select count(*)::integer, min(seat)
  into v_remaining, v_winner_seat
  from public.poker_game_players
  where game_id = p_game_id and chips > 0;

  if v_remaining <= 1 then
    perform public.poker_finish_match(
      p_game_id,
      v_winner_seat,
      coalesce(v_winner_names, 'Un giocatore') ||
        ' conclude il torneo Texas Hold’em. ' || v_message
    );
  else
    perform public.poker_start_next_hand(p_game_id, v_message);
  end if;
end;
$function$;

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
  v_player_results jsonb;
  v_history_item jsonb;
begin
  select * into v_game
  from public.poker_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'active' then return; end if;

  select * into v_winner
  from public.poker_game_players
  where game_id = p_game_id and seat = p_winner_seat and not folded;

  if not found then raise exception 'Il vincitore della mano non è valido.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'seat', p.seat,
    'username', p.username,
    'is_bot', p.is_bot,
    'starting_stack', p.chips + p.hand_commitment,
    'contribution', p.hand_commitment,
    'payout', case when p.seat = p_winner_seat then v_game.pot else 0 end,
    'ending_stack', p.chips + case when p.seat = p_winner_seat then v_game.pot else 0 end,
    'folded', p.folded,
    'best_hand', p.best_hand,
    'eliminated', (p.chips + case when p.seat = p_winner_seat then v_game.pot else 0 end) = 0
  ) order by p.seat), '[]'::jsonb)
  into v_player_results
  from public.poker_game_players p
  where p.game_id = p_game_id;

  v_result := v_winner.username || ' vince la mano #' || v_game.hand_number ||
    ' perché tutti gli altri hanno passato. Incassa ' || v_game.pot ||
    ' Aura di fiches; il torneo continua solo per chi ha uno stack positivo.';

  v_history_item := jsonb_build_object(
    'hand_number', v_game.hand_number,
    'outcome', 'fold',
    'pot_total', v_game.pot,
    'board', v_game.board,
    'main_hand', '',
    'main_winners', jsonb_build_array(jsonb_build_object(
      'seat', v_winner.seat,
      'username', v_winner.username,
      'amount', v_game.pot
    )),
    'layers', jsonb_build_array(jsonb_build_object(
      'kind', 'Piatto vinto per fold',
      'amount', v_game.pot,
      'winners', jsonb_build_array(jsonb_build_object(
        'seat', v_winner.seat,
        'username', v_winner.username,
        'amount', v_game.pot
      )),
      'summary', v_winner.username
    )),
    'players', v_player_results,
    'completed_at', now()
  );

  update public.poker_game_players
  set chips = chips + v_game.pot
  where game_id = p_game_id and seat = p_winner_seat;

  update public.poker_games
  set pot = 0,
      winner_user_id = null,
      winner_name = v_winner.username,
      winner_hand = '',
      last_message = v_result,
      hand_history = coalesce(hand_history, '[]'::jsonb) || jsonb_build_array(v_history_item)
  where id = p_game_id;

  select count(*)::integer into v_remaining
  from public.poker_game_players
  where game_id = p_game_id and chips > 0;

  if v_remaining <= 1 then
    perform public.poker_finish_match(
      p_game_id,
      p_winner_seat,
      v_winner.username || ' vince il torneo Texas Hold’em: tutti gli altri stack sono esauriti.'
    );
  else
    perform public.poker_start_next_hand(p_game_id, v_result);
  end if;
end;
$function$;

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
  v_positive_stacks integer;
  v_positive_seat integer;
  v_paid integer := 0;
begin
  select * into v_game
  from public.poker_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'active' then return; end if;

  select count(*)::integer, min(seat)
  into v_positive_stacks, v_positive_seat
  from public.poker_game_players
  where game_id = p_game_id and chips > 0;

  if v_positive_stacks <> 1 or v_positive_seat is distinct from p_winner_seat then
    raise exception 'Il torneo può essere liquidato solo quando resta un unico stack positivo.';
  end if;

  select * into v_winner
  from public.poker_game_players
  where game_id = p_game_id and seat = p_winner_seat and chips > 0;

  if not found then
    raise exception 'Il vincitore del torneo Texas Hold’em non è valido.';
  end if;

  -- Only the actual surviving human winner is paid. Eliminated players and
  -- losing players are never refunded, even if a future settlement bug leaves
  -- an unexpected positive stack on another seat (the guard above aborts).
  if not v_winner.is_bot and v_winner.user_id is not null then
    v_paid := v_winner.chips;

    update public.bet_wallets
    set balance = balance + v_paid,
        updated_at = now()
    where user_id = v_winner.user_id;

    if not found then
      raise exception 'Portafoglio Aura non disponibile per %.', v_winner.username;
    end if;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (
      v_winner.user_id,
      v_paid,
      'payout',
      'Texas Hold’em: incasso unico dello stack finale del vincitore.'
    );
  end if;

  update public.poker_games
  set status = 'completed',
      street = 'showdown',
      pot = 0,
      winner_user_id = v_winner.user_id,
      winner_name = v_winner.username,
      winner_hand = coalesce(nullif(v_winner.best_hand, ''), 'Vincitore del torneo'),
      completed_at = now(),
      next_automation_at = null,
      cashout_user_id = case when v_paid > 0 then v_winner.user_id else null end,
      cashout_amount = v_paid,
      last_message = coalesce(nullif(p_message, ''), v_winner.username || ' vince il torneo Texas Hold’em.')
  where id = p_game_id;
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
  v_current_bot boolean := false;
  v_player_count integer;
  v_remaining integer;
  v_eligible integer;
  v_runout_pending boolean := false;
begin
  select * into v_game
  from public.poker_games
  where id = p_game_id;

  if not found then raise exception 'Partita Poker non trovata.'; end if;

  select * into v_me
  from public.poker_game_players
  where game_id = p_game_id and user_id = auth.uid();

  if not found then raise exception 'Non partecipi a questa partita Poker.'; end if;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'player_id', p.id,
      'user_id', p.user_id,
      'username', p.username,
      'is_bot', p.is_bot,
      'seat', p.seat,
      'chips', p.chips,
      'street_commitment', p.street_commitment,
      'hand_commitment', p.hand_commitment,
      'folded', p.folded,
      'all_in', p.all_in,
      'eliminated', (p.chips <= 0),
      'acted', p.acted,
      'is_current', p.seat = v_game.current_seat,
      'hole_cards', case when p.user_id = auth.uid() or v_game.status = 'completed' then p.hole_cards else null end,
      'best_hand', case when v_game.status = 'completed' then p.best_hand else '' end
    ) order by p.seat), '[]'::jsonb),
    count(*)
  into v_players, v_player_count
  from public.poker_game_players p
  where p.game_id = p_game_id;

  select username, is_bot into v_current_name, v_current_bot
  from public.poker_game_players
  where game_id = p_game_id and seat = v_game.current_seat;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id = p_game_id and not folded;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id = p_game_id and not folded and not all_in;

  v_runout_pending := v_game.status = 'active' and v_remaining >= 2 and v_eligible <= 1;

  return jsonb_build_object(
    'id', v_game.id,
    'creator_user_id', v_game.creator_user_id,
    'mode', v_game.mode,
    'target_players', v_game.target_players,
    'player_count', v_player_count,
    'stake', v_game.stake,
    'pot', v_game.pot,
    'status', v_game.status,
    'street', v_game.street,
    'hand_number', v_game.hand_number,
    'board', v_game.board,
    'dealer_seat', v_game.dealer_seat,
    'current_seat', v_game.current_seat,
    'current_player_name', coalesce(v_current_name, ''),
    'current_player_is_bot', coalesce(v_current_bot, false),
    'current_bet', v_game.current_bet,
    'min_raise', v_game.min_raise,
    'small_blind', v_game.small_blind,
    'big_blind', v_game.big_blind,
    'runout_pending', v_runout_pending,
    'next_automation_at', v_game.next_automation_at,
    'hand_history', coalesce(v_game.hand_history, '[]'::jsonb),
    'cashout_user_id', v_game.cashout_user_id,
    'cashout_amount', coalesce(v_game.cashout_amount, 0),
    'remaining_players', (
      select count(*) from public.poker_game_players p
      where p.game_id = p_game_id and p.chips > 0
    ),
    'my_eliminated', (v_me.chips <= 0),
    'is_my_turn', (
      v_game.status = 'active'
      and not v_runout_pending
      and v_me.chips > 0
      and exists (
        select 1
        from public.poker_game_players p
        where p.game_id = p_game_id
          and p.seat = v_game.current_seat
          and p.user_id = auth.uid()
      )
    ),
    'my_seat', v_me.seat,
    'my_stack', coalesce(v_me.chips, 0),
    'my_street_commitment', coalesce(v_me.street_commitment, 0),
    'call_amount', greatest(0, v_game.current_bet - coalesce(v_me.street_commitment, 0)),
    'my_can_raise', coalesce(v_me.can_raise, false),
    'my_hole_cards', v_me.hole_cards,
    'players', v_players,
    'action_log', v_game.action_log,
    'winner_user_id', v_game.winner_user_id,
    'winner_name', v_game.winner_name,
    'winner_hand', v_game.winner_hand,
    'last_message', v_game.last_message,
    'created_at', v_game.created_at,
    'started_at', v_game.started_at,
    'completed_at', v_game.completed_at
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
  v_current_bot boolean := false;
  v_runout_pending boolean := false;
begin
  if auth.uid() is null then raise exception 'Devi accedere al tavolo Poker.'; end if;

  select * into v_game
  from public.poker_games
  where id = p_game_id
  for update;

  if not found or v_game.status <> 'active' then
    return public.poker_state_json(p_game_id);
  end if;

  if not exists (
    select 1 from public.poker_game_players
    where game_id = p_game_id and user_id = auth.uid()
  ) then
    raise exception 'Non partecipi a questo tavolo Poker.';
  end if;

  select count(*) into v_remaining
  from public.poker_game_players
  where game_id = p_game_id and not folded;

  if v_remaining = 1 then
    perform public.poker_progress(p_game_id, v_game.current_seat);
    return public.poker_state_json(p_game_id);
  end if;

  select count(*) into v_eligible
  from public.poker_game_players
  where game_id = p_game_id and not folded and not all_in;

  select is_bot into v_current_bot
  from public.poker_game_players
  where game_id = p_game_id and seat = v_game.current_seat;

  v_runout_pending := v_remaining >= 2 and v_eligible <= 1;

  -- An automated CPU move or runout step can happen no more than once every
  -- 2.5 seconds, even if multiple clients refresh the same game at once.
  if not coalesce(v_current_bot, false) and not v_runout_pending then
    return public.poker_state_json(p_game_id);
  end if;

  if v_game.next_automation_at is not null
     and v_game.next_automation_at > now() then
    return public.poker_state_json(p_game_id);
  end if;

  update public.poker_games
  set next_automation_at = now() + interval '2500 milliseconds'
  where id = p_game_id;

  if v_runout_pending then
    v_board_count := jsonb_array_length(v_game.board);
    if v_board_count < 5 then
      perform public.poker_deal_next_street(p_game_id);

      update public.poker_game_players
      set street_commitment = 0, acted = false, can_raise = true
      where game_id = p_game_id and not folded and not all_in;

      select * into v_game
      from public.poker_games
      where id = p_game_id;

      update public.poker_games
      set current_bet = 0,
          min_raise = big_blind,
          current_seat = coalesce(
            public.poker_next_eligible(p_game_id, v_game.dealer_seat),
            v_game.dealer_seat
          ),
          last_message = case v_game.street
            when 'flop' then 'Flop scoperto: board in runout.'
            when 'turn' then 'Turn scoperto: board in runout.'
            when 'river' then 'River scoperto: ultimo tratto prima dello showdown.'
            else 'Il board viene completato una carta alla volta.'
          end
      where id = p_game_id;
    else
      perform public.poker_finish_showdown(p_game_id);
    end if;
  elsif coalesce(v_current_bot, false) then
    perform public.poker_process_cpu_turns(p_game_id);
  end if;

  return public.poker_state_json(p_game_id);
end;
$function$;

revoke all on function public.poker_advance_round(uuid) from public, anon;
grant execute on function public.poker_advance_round(uuid) to authenticated;
