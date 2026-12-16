-- Improve CPU poker decision-making and add blind escalation for computer tournaments.

CREATE OR REPLACE FUNCTION public.poker_process_cpu_turns(p_game_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_cards jsonb;
  v_rank integer[];
  v_strength numeric := 0;
  v_high integer;
  v_low integer;
  v_gap integer;
  v_needed integer;
  v_draw_bonus integer := 0;
  v_suit_count integer := 0;
  v_run_count integer := 0;
  v_call_threshold numeric;
  v_bet_threshold numeric;
  v_raise_chance numeric;
  v_bluff_chance numeric;
  v_pot_odds_limit numeric;
  v_pot_odds numeric;
  v_bet_size numeric;
  v_raise_to integer;
  v_max_raise_to integer;
  v_should_raise boolean := false;
BEGIN
  SELECT * INTO v_game
  FROM public.poker_games
  WHERE id = p_game_id
  FOR UPDATE;

  IF NOT FOUND OR v_game.status <> 'active' THEN
    RETURN;
  END IF;

  SELECT * INTO v_player
  FROM public.poker_game_players
  WHERE game_id = p_game_id
    AND seat = v_game.current_seat;

  IF NOT FOUND OR NOT v_player.is_bot OR v_player.folded OR v_player.all_in THEN
    RETURN;
  END IF;

  v_needed := greatest(0, v_game.current_bet - v_player.street_commitment);
  v_max_raise_to := v_player.street_commitment + v_player.chips;

  /*
   * Hand evaluation:
   * - pre-flop: pocket pairs, high cards, suitedness and connected cards;
   * - post-flop: made hand category plus flush/straight draw equity.
   * The score is a decision heuristic, not a replacement for showdown ranking.
   */
  IF jsonb_array_length(v_game.board) >= 3 THEN
    v_cards := v_player.hole_cards || v_game.board;
    v_rank := public.poker_best_rank(v_cards);

    v_strength := CASE coalesce(v_rank[1], 0)
      WHEN 0 THEN 7 + coalesce(v_rank[2], 0) * 0.65 + coalesce(v_rank[3], 0) * 0.15
      WHEN 1 THEN 20 + coalesce(v_rank[2], 0) * 0.78 + coalesce(v_rank[3], 0) * 0.16
      WHEN 2 THEN 36 + coalesce(v_rank[2], 0) * 0.55 + coalesce(v_rank[3], 0) * 0.25
      WHEN 3 THEN 50 + coalesce(v_rank[2], 0) * 0.45
      WHEN 4 THEN 65 + coalesce(v_rank[2], 0) * 0.20
      WHEN 5 THEN 73 + coalesce(v_rank[2], 0) * 0.20
      WHEN 6 THEN 83 + coalesce(v_rank[2], 0) * 0.20
      WHEN 7 THEN 92 + coalesce(v_rank[2], 0) * 0.20
      ELSE 100 + coalesce(v_rank[2], 0) * 0.10
    END;

    IF v_game.street IN ('flop', 'turn') THEN
      SELECT coalesce(max(suit_total), 0)::integer
      INTO v_suit_count
      FROM (
        SELECT count(*) AS suit_total
        FROM jsonb_array_elements(v_cards) AS card(value)
        GROUP BY card.value ->> 'suit'
      ) AS suit_counts;

      IF v_suit_count >= 4 THEN
        v_draw_bonus := 7;
      END IF;

      -- Four cards in any five-rank window represent an open-ended or
      -- gutshot straight draw. Treat the wheel (A-2-3-4-5) separately.
      FOR v_high IN REVERSE 14..5 LOOP
        SELECT count(DISTINCT (card.value ->> 'rank')::integer)::integer
        INTO v_run_count
        FROM jsonb_array_elements(v_cards) AS card(value)
        WHERE (card.value ->> 'rank')::integer BETWEEN v_high - 4 AND v_high;

        IF v_run_count >= 4 THEN
          v_draw_bonus := greatest(v_draw_bonus, 5);
          EXIT;
        END IF;
      END LOOP;

      SELECT count(DISTINCT (card.value ->> 'rank')::integer)::integer
      INTO v_run_count
      FROM jsonb_array_elements(v_cards) AS card(value)
      WHERE (card.value ->> 'rank')::integer IN (14, 2, 3, 4, 5);

      IF v_run_count >= 4 THEN
        v_draw_bonus := greatest(v_draw_bonus, 5);
      END IF;
    END IF;
  ELSE
    v_high := greatest(
      (v_player.hole_cards -> 0 ->> 'rank')::integer,
      (v_player.hole_cards -> 1 ->> 'rank')::integer
    );
    v_low := least(
      (v_player.hole_cards -> 0 ->> 'rank')::integer,
      (v_player.hole_cards -> 1 ->> 'rank')::integer
    );
    v_gap := v_high - v_low - 1;

    IF v_high = v_low THEN
      v_strength := 28 + ((v_high - 2) * 1.65);
    ELSE
      v_strength :=
        (v_high * 1.25)
        + (v_low * 0.40)
        + CASE
            WHEN v_player.hole_cards -> 0 ->> 'suit' = v_player.hole_cards -> 1 ->> 'suit' THEN 4.5
            ELSE 0
          END
        + CASE
            WHEN v_gap = 0 THEN 0
            WHEN v_gap = 1 THEN 3.5
            WHEN v_gap = 2 THEN 2
            WHEN v_gap = 3 THEN 0.5
            ELSE 0
          END
        + CASE WHEN v_high >= 11 AND v_low >= 10 THEN 2.5 ELSE 0 END;
    END IF;
  END IF;

  -- Each named CPU has a recognisable style: prudent, balanced or aggressive.
  CASE v_player.bot_style
    WHEN 'tight' THEN
      v_call_threshold := 27;
      v_bet_threshold := 30;
      v_raise_chance := 0.28;
      v_bluff_chance := 0.035;
      v_pot_odds_limit := 0.19;
      v_bet_size := 0.50;
    WHEN 'aggressive' THEN
      v_call_threshold := 20;
      v_bet_threshold := 22;
      v_raise_chance := 0.68;
      v_bluff_chance := 0.16;
      v_pot_odds_limit := 0.38;
      v_bet_size := 0.75;
    ELSE
      v_call_threshold := 23;
      v_bet_threshold := 26;
      v_raise_chance := 0.46;
      v_bluff_chance := 0.09;
      v_pot_odds_limit := 0.28;
      v_bet_size := 0.60;
  END CASE;

  v_strength := v_strength + v_draw_bonus;
  v_pot_odds := CASE
    WHEN v_needed <= 0 THEN 0
    ELSE v_needed::numeric / greatest(1, v_game.pot + v_needed)
  END;

  IF v_needed = 0 THEN
    -- Do not let strong one-pair hands check through every street:
    -- value-bet good pairs, raise two-pair+ often, and bluff selectively.
    v_should_raise :=
      (
        v_strength >= v_bet_threshold
        AND (
          random() < v_raise_chance
          OR v_strength >= v_bet_threshold + 13
        )
      )
      OR (
        v_player.can_raise
        AND v_strength >= v_call_threshold - 7
        AND random() < v_bluff_chance
      );

    IF v_should_raise
       AND v_player.can_raise
       AND v_max_raise_to > v_game.current_bet THEN
      v_raise_to := least(
        v_max_raise_to,
        v_game.current_bet + greatest(
          v_game.min_raise,
          ceil(greatest(v_game.big_blind, v_game.pot * v_bet_size))::integer
        )
      );

      IF v_raise_to > v_game.current_bet
         AND (
           v_raise_to >= v_game.current_bet + v_game.min_raise
           OR v_raise_to = v_max_raise_to
         ) THEN
        PERFORM public.poker_apply_action_internal(
          p_game_id, v_player.id, 'raise', v_raise_to
        );
      ELSE
        PERFORM public.poker_apply_action_internal(
          p_game_id, v_player.id, 'check', NULL
        );
      END IF;
    ELSE
      PERFORM public.poker_apply_action_internal(
        p_game_id, v_player.id, 'check', NULL
      );
    END IF;
  ELSE
    -- Re-raise occasionally with premium hands. Otherwise compare hand
    -- strength and draws against the actual price of the call.
    IF v_player.can_raise
       AND v_strength >= v_bet_threshold + 15
       AND random() < v_raise_chance
       AND v_max_raise_to > v_game.current_bet THEN
      v_raise_to := least(
        v_max_raise_to,
        v_game.current_bet + greatest(
          v_game.min_raise,
          ceil(greatest(v_game.big_blind, (v_game.pot + v_needed) * v_bet_size))::integer
        )
      );

      IF v_raise_to > v_game.current_bet
         AND (
           v_raise_to >= v_game.current_bet + v_game.min_raise
           OR v_raise_to = v_max_raise_to
         ) THEN
        PERFORM public.poker_apply_action_internal(
          p_game_id, v_player.id, 'raise', v_raise_to
        );
      ELSE
        PERFORM public.poker_apply_action_internal(
          p_game_id, v_player.id, 'call', NULL
        );
      END IF;
    ELSIF v_strength >= v_call_threshold
       OR (
         v_strength >= v_call_threshold - 6
         AND v_pot_odds <= v_pot_odds_limit
       )
       OR (
         v_player.chips <= v_game.big_blind * 2
         AND v_strength >= v_call_threshold - 9
         AND v_needed <= v_player.chips
       ) THEN
      PERFORM public.poker_apply_action_internal(
        p_game_id, v_player.id, 'call', NULL
      );
    ELSE
      PERFORM public.poker_apply_action_internal(
        p_game_id, v_player.id, 'fold', NULL
      );
    END IF;
  END IF;

  -- One CPU decision per automation cycle keeps the turn visible to the player.
  PERFORM public.poker_progress(p_game_id, v_player.seat);
END;
$function$;

CREATE OR REPLACE FUNCTION public.poker_start_next_hand(p_game_id uuid, p_previous_result text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_game public.poker_games%rowtype;
  v_deck jsonb;
  v_position integer := 0;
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
  v_next_small_blind integer;
  v_next_big_blind integer;
  v_blind_increased boolean := false;
BEGIN
  SELECT * INTO v_game
  FROM public.poker_games
  WHERE id = p_game_id
  FOR UPDATE;

  IF NOT FOUND OR v_game.status <> 'active' THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_active_count
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND chips > 0;

  IF v_active_count <= 1 THEN
    SELECT seat INTO v_dealer_seat
    FROM public.poker_game_players
    WHERE game_id = p_game_id AND chips > 0
    ORDER BY seat
    LIMIT 1;

    IF v_dealer_seat IS NOT NULL THEN
      PERFORM public.poker_finish_match(
        p_game_id,
        v_dealer_seat,
        (
          SELECT username
          FROM public.poker_game_players
          WHERE game_id = p_game_id AND seat = v_dealer_seat
        ) || ' vince il torneo: è l’unico giocatore rimasto con fiches.'
      );
    END IF;
    RETURN;
  END IF;

  v_next_hand := v_game.hand_number + 1;
  v_next_small_blind := v_game.small_blind;
  v_next_big_blind := v_game.big_blind;

  -- The CPU tournament has escalating blind levels; human multiplayer tables
  -- retain their original fixed blinds. A level lasts four hands, then blinds
  -- grow by 50%, accelerating elimination without abruptly forcing all-ins.
  IF v_game.mode = 'computer'
     AND v_next_hand > 1
     AND mod(v_next_hand - 1, 4) = 0 THEN
    v_next_small_blind := greatest(
      v_game.small_blind + 1,
      ceil(v_game.small_blind * 1.5)::integer
    );
    v_next_big_blind := v_next_small_blind * 2;
    v_blind_increased := true;
  END IF;

  v_dealer_seat := public.poker_next_stack_seat(p_game_id, v_game.dealer_seat);
  IF v_dealer_seat IS NULL THEN
    RAISE EXCEPTION 'Non è possibile assegnare il dealer per la nuova mano.';
  END IF;

  IF v_active_count = 2 THEN
    v_small_seat := v_dealer_seat;
  ELSE
    v_small_seat := public.poker_next_stack_seat(p_game_id, v_dealer_seat);
  END IF;
  v_big_seat := public.poker_next_stack_seat(p_game_id, v_small_seat);
  v_first_seat := public.poker_next_stack_seat(p_game_id, v_big_seat);

  IF v_small_seat IS NULL OR v_big_seat IS NULL THEN
    RAISE EXCEPTION 'Non è possibile assegnare i bui per la nuova mano.';
  END IF;

  v_deck := public.poker_build_deck();

  UPDATE public.poker_game_players
  SET hole_cards = '[]'::jsonb,
      street_commitment = 0,
      hand_commitment = 0,
      folded = (chips = 0),
      all_in = false,
      acted = (chips = 0),
      can_raise = (chips > 0),
      best_hand = ''
  WHERE game_id = p_game_id;

  FOR v_round IN 1..2 LOOP
    FOR v_player IN
      SELECT id
      FROM public.poker_game_players
      WHERE game_id = p_game_id AND chips > 0
      ORDER BY seat
    LOOP
      UPDATE public.poker_game_players
      SET hole_cards = hole_cards || jsonb_build_array(v_deck -> v_position)
      WHERE id = v_player.id;
      v_position := v_position + 1;
    END LOOP;
  END LOOP;

  SELECT username INTO v_small_name
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND seat = v_small_seat;

  SELECT username INTO v_big_name
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND seat = v_big_seat;

  v_small_paid := least(
    v_next_small_blind,
    (SELECT chips FROM public.poker_game_players WHERE game_id = p_game_id AND seat = v_small_seat)
  );
  v_big_paid := least(
    v_next_big_blind,
    (SELECT chips FROM public.poker_game_players WHERE game_id = p_game_id AND seat = v_big_seat)
  );

  UPDATE public.poker_game_players
  SET chips = chips - v_small_paid,
      street_commitment = v_small_paid,
      hand_commitment = v_small_paid,
      all_in = (chips - v_small_paid) = 0
  WHERE game_id = p_game_id AND seat = v_small_seat;

  UPDATE public.poker_game_players
  SET chips = chips - v_big_paid,
      street_commitment = v_big_paid,
      hand_commitment = v_big_paid,
      all_in = (chips - v_big_paid) = 0
  WHERE game_id = p_game_id AND seat = v_big_seat;

  v_pot := v_small_paid + v_big_paid;
  v_log := jsonb_build_array(
    jsonb_build_object(
      'seat', v_small_seat, 'username', v_small_name, 'action', 'small_blind',
      'amount', v_small_paid, 'street_total', v_small_paid,
      'message', v_small_name || ' versa il piccolo buio (' || v_small_paid || ' Aura).'
    ),
    jsonb_build_object(
      'seat', v_big_seat, 'username', v_big_name, 'action', 'big_blind',
      'amount', v_big_paid, 'street_total', v_big_paid,
      'message', v_big_name || ' versa il grande buio (' || v_big_paid || ' Aura).'
    )
  );

  v_first_seat := coalesce(
    public.poker_next_eligible(p_game_id, v_big_seat),
    v_first_seat
  );

  SELECT count(*) INTO v_active_count
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND NOT folded AND NOT all_in;

  UPDATE public.poker_games
  SET hand_number = v_next_hand,
      dealer_seat = v_dealer_seat,
      small_blind = v_next_small_blind,
      big_blind = v_next_big_blind,
      status = 'active',
      street = 'preflop',
      deck = v_deck,
      deck_position = v_position,
      board = '[]'::jsonb,
      pot = v_pot,
      current_bet = greatest(v_small_paid, v_big_paid),
      min_raise = v_next_big_blind,
      current_seat = coalesce(v_first_seat, v_dealer_seat),
      action_log = v_log,
      winner_user_id = NULL,
      winner_name = '',
      winner_hand = '',
      completed_at = NULL,
      next_automation_at = NULL,
      last_message = 'Mano #' || v_next_hand || '. ' ||
        coalesce(nullif(p_previous_result, ''), 'La mano precedente è terminata.') ||
        CASE WHEN v_blind_increased
          THEN ' Nuovo livello bui: ' || v_next_small_blind || '/' || v_next_big_blind || ' Aura.'
          ELSE ''
        END ||
        ' Nuova distribuzione: pre-flop.'
  WHERE id = p_game_id;

  -- Do not skip any street, even when a short stack is all-in.
  -- poker_advance_round reveals the flop, turn and river one at a time.
END;
$function$;

CREATE OR REPLACE FUNCTION public.poker_advance_round(p_game_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_game public.poker_games%rowtype;
  v_remaining integer;
  v_eligible integer;
  v_board_count integer;
  v_current_bot boolean := false;
  v_runout_pending boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Devi accedere al tavolo Poker.';
  END IF;

  SELECT * INTO v_game
  FROM public.poker_games
  WHERE id = p_game_id
  FOR UPDATE;

  IF NOT FOUND OR v_game.status <> 'active' THEN
    RETURN public.poker_state_json(p_game_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.poker_game_players
    WHERE game_id = p_game_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Non partecipi a questo tavolo Poker.';
  END IF;

  SELECT count(*) INTO v_remaining
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND NOT folded;

  IF v_remaining = 1 THEN
    PERFORM public.poker_progress(p_game_id, v_game.current_seat);
    RETURN public.poker_state_json(p_game_id);
  END IF;

  SELECT count(*) INTO v_eligible
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND NOT folded AND NOT all_in;

  SELECT is_bot INTO v_current_bot
  FROM public.poker_game_players
  WHERE game_id = p_game_id AND seat = v_game.current_seat;

  v_runout_pending := v_remaining >= 2 AND v_eligible <= 1;

  IF NOT coalesce(v_current_bot, false) AND NOT v_runout_pending THEN
    RETURN public.poker_state_json(p_game_id);
  END IF;

  -- Automation is rate-limited per game, while remaining responsive enough
  -- for a complete CPU table to move at a reasonable pace.
  IF v_game.next_automation_at IS NOT NULL
     AND v_game.next_automation_at > now() THEN
    RETURN public.poker_state_json(p_game_id);
  END IF;

  UPDATE public.poker_games
  SET next_automation_at = now() + interval '1500 milliseconds'
  WHERE id = p_game_id;

  IF v_runout_pending THEN
    v_board_count := jsonb_array_length(v_game.board);
    IF v_board_count < 5 THEN
      PERFORM public.poker_deal_next_street(p_game_id);

      UPDATE public.poker_game_players
      SET street_commitment = 0, acted = false, can_raise = true
      WHERE game_id = p_game_id AND NOT folded AND NOT all_in;

      SELECT * INTO v_game
      FROM public.poker_games
      WHERE id = p_game_id;

      UPDATE public.poker_games
      SET current_bet = 0,
          min_raise = big_blind,
          current_seat = coalesce(
            public.poker_next_eligible(p_game_id, v_game.dealer_seat),
            v_game.dealer_seat
          ),
          last_message = CASE v_game.street
            WHEN 'flop' THEN 'Flop scoperto: board in runout.'
            WHEN 'turn' THEN 'Turn scoperto: board in runout.'
            WHEN 'river' THEN 'River scoperto: ultimo tratto prima dello showdown.'
            ELSE 'Il board viene completato una carta alla volta.'
          END
      WHERE id = p_game_id;
    ELSE
      PERFORM public.poker_finish_showdown(p_game_id);
    END IF;
  ELSIF coalesce(v_current_bot, false) THEN
    PERFORM public.poker_process_cpu_turns(p_game_id);
  END IF;

  RETURN public.poker_state_json(p_game_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.poker_process_cpu_turns(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.poker_process_cpu_turns(uuid) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.poker_start_next_hand(uuid, text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.poker_start_next_hand(uuid, text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.poker_advance_round(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.poker_advance_round(uuid) TO authenticated;
