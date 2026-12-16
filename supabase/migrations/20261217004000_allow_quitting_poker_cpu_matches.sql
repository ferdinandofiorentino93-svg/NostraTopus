CREATE OR REPLACE FUNCTION public.cancel_poker_game(p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_game public.poker_games%rowtype;
  v_player public.poker_game_players%rowtype;
  v_refund integer := 0;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Devi accedere per concludere il tavolo Poker.';
  END IF;

  SELECT *
  INTO v_game
  FROM public.poker_games
  WHERE id = p_game_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Partita Poker non trovata.';
  END IF;

  IF v_game.creator_user_id <> auth.uid() THEN
    RAISE EXCEPTION 'Solo chi ha creato il tavolo può concluderlo.';
  END IF;

  IF v_game.mode = 'computer' THEN
    IF v_game.status NOT IN ('open', 'active') THEN
      RAISE EXCEPTION 'Questa sfida contro il Computer è già conclusa.';
    END IF;

    SELECT *
    INTO v_player
    FROM public.poker_game_players
    WHERE game_id = p_game_id
      AND user_id = auth.uid()
      AND NOT is_bot
    FOR UPDATE;

    IF NOT FOUND OR COALESCE(v_player.stake_paid, 0) <= 0 THEN
      RAISE EXCEPTION 'Non è stato trovato il buy-in da restituire.';
    END IF;

    -- The CPU stacks are virtual: refund the user's original buy-in in full,
    -- regardless of chips already committed or the current virtual stack.
    v_refund := v_player.stake_paid;

    UPDATE public.bet_wallets
    SET balance = balance + v_refund,
        updated_at = now()
    WHERE user_id = auth.uid();

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Portafoglio Aura non disponibile per il rimborso.';
    END IF;

    INSERT INTO public.bet_transactions(user_id, amount, transaction_type, note)
    VALUES (
      auth.uid(),
      v_refund,
      'refund',
      'Texas Hold’em contro il Computer: sfida interrotta volontariamente, buy-in restituito per intero.'
    );

    UPDATE public.poker_games
    SET status = 'cancelled',
        pot = 0,
        completed_at = now(),
        next_automation_at = NULL,
        winner_user_id = NULL,
        winner_name = '',
        winner_hand = '',
        cashout_user_id = NULL,
        cashout_amount = 0,
        last_message = 'Sfida contro il Computer conclusa volontariamente. Buy-in restituito: '
          || v_refund::text || ' Aura.'
    WHERE id = p_game_id;

  ELSE
    -- Preserve the existing multiplayer behavior: only a waiting room can
    -- be cancelled, and every real player's paid buy-in is returned.
    IF v_game.status <> 'open' THEN
      RAISE EXCEPTION 'Puoi annullare soltanto un tavolo multiplayer non ancora iniziato.';
    END IF;

    FOR v_player IN
      SELECT user_id, stake_paid
      FROM public.poker_game_players
      WHERE game_id = p_game_id
        AND NOT is_bot
        AND user_id IS NOT NULL
        AND stake_paid > 0
      FOR UPDATE
    LOOP
      UPDATE public.bet_wallets
      SET balance = balance + v_player.stake_paid,
          updated_at = now()
      WHERE user_id = v_player.user_id;

      INSERT INTO public.bet_transactions(user_id, amount, transaction_type, note)
      VALUES (
        v_player.user_id,
        v_player.stake_paid,
        'refund',
        'Buy-in Texas Hold’em restituito: tavolo annullato.'
      );
    END LOOP;

    UPDATE public.poker_games
    SET status = 'cancelled',
        pot = 0,
        completed_at = now(),
        next_automation_at = NULL,
        last_message = 'Tavolo Poker annullato: tutti i buy-in reali sono stati restituiti.'
    WHERE id = p_game_id;
  END IF;

  RETURN public.poker_state_json(p_game_id);
END;
$function$;
