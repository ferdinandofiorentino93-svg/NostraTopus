CREATE OR REPLACE FUNCTION private.finalize_bingo_round(p_round_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_round public.bingo_rounds%rowtype;
  v_drawn_numbers smallint[];
  v_ticket_pool integer;
  v_pool_total integer;
  v_distributed integer;
  v_rollover integer;
  v_entry record;
  v_award record;
  v_message text;
BEGIN
  SELECT * INTO v_round
  FROM public.bingo_rounds r
  WHERE r.id = p_round_id AND r.status = 'open' AND r.draw_at <= pg_catalog.now()
  FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  v_drawn_numbers := coalesce(v_round.drawn_numbers, ARRAY[]::smallint[]);
  IF pg_catalog.cardinality(v_drawn_numbers) <> 6 THEN
    RAISE EXCEPTION 'Il Bingo può assegnare i premi soltanto dopo aver rivelato tutti e sei i numeri.';
  END IF;

  SELECT coalesce(sum(e.ticket_cost), 0)::integer INTO v_ticket_pool
  FROM public.bingo_entries e WHERE e.round_id = p_round_id;
  v_pool_total := v_ticket_pool + v_round.carryover_in;

  WITH hits AS (
    SELECT e.id, e.user_id, e.created_at,
      (SELECT count(*)::integer FROM pg_catalog.unnest(e.selected_numbers) AS selected(number)
       WHERE selected.number = ANY(v_drawn_numbers)) AS match_count
    FROM public.bingo_entries e WHERE e.round_id = p_round_id
  ),
  tier_stats AS (
    SELECT tiers.tier, count(h.id)::integer AS winner_count,
      pg_catalog.floor(v_pool_total * coalesce(
        nullif(v_round.prize_distribution ->> tiers.tier::text, '')::numeric,
        CASE tiers.tier WHEN 2 THEN 2 WHEN 3 THEN 3 WHEN 4 THEN 5 WHEN 5 THEN 10 WHEN 6 THEN 80 END::numeric
      ) / 100.0)::integer AS base_amount
    FROM unnest(array[2,3,4,5,6]) AS tiers(tier)
    LEFT JOIN hits h ON h.match_count = tiers.tier
    GROUP BY tiers.tier
  ),
  paid_base AS (
    SELECT tier, CASE WHEN winner_count > 0 THEN base_amount ELSE 0 END AS allocated
    FROM tier_stats
  ),
  tier_pools AS (
    SELECT p.tier, p.allocated AS tier_amount FROM paid_base p
  ),
  ranked_winners AS (
    SELECT h.id, h.user_id, h.match_count, tp.tier_amount,
      count(*) OVER (PARTITION BY h.match_count)::integer AS winner_count,
      row_number() OVER (PARTITION BY h.match_count ORDER BY h.created_at, h.id)::integer AS winner_order
    FROM hits h JOIN tier_pools tp ON tp.tier = h.match_count
    WHERE h.match_count BETWEEN 2 AND 6
  ),
  final_awards AS (
    SELECT id AS entry_id, user_id, match_count,
      CASE match_count WHEN 2 THEN 'ambo' WHEN 3 THEN 'terna' WHEN 4 THEN 'quaterna'
        WHEN 5 THEN 'cinquina' WHEN 6 THEN 'tombola' END AS prize_tier,
      (tier_amount / winner_count
        + CASE WHEN winner_order <= pg_catalog.mod(tier_amount, winner_count) THEN 1 ELSE 0 END
      )::integer AS prize_points
    FROM ranked_winners
  )
  INSERT INTO public.bingo_awards(round_id, entry_id, user_id, match_count, prize_tier, prize_points)
  SELECT p_round_id, entry_id, user_id, match_count, prize_tier, prize_points FROM final_awards;

  FOR v_award IN
    SELECT a.user_id, a.match_count, a.prize_tier, a.prize_points, r.title
    FROM public.bingo_awards a JOIN public.bingo_rounds r ON r.id = a.round_id
    WHERE a.round_id = p_round_id
  LOOP
    IF v_award.prize_points > 0 THEN
      INSERT INTO public.bet_wallets(user_id, balance) VALUES (v_award.user_id, 0)
      ON CONFLICT (user_id) DO NOTHING;
      UPDATE public.bet_wallets SET balance = balance + v_award.prize_points, updated_at = pg_catalog.now()
      WHERE user_id = v_award.user_id;
      INSERT INTO public.bet_transactions(user_id, amount, transaction_type, note)
      VALUES (v_award.user_id, v_award.prize_points, 'bingo_prize',
        'Premio ' || v_award.prize_tier || ' · ' || v_award.title);
    END IF;
  END LOOP;

  SELECT coalesce(sum(a.prize_points), 0)::integer INTO v_distributed
  FROM public.bingo_awards a WHERE a.round_id = p_round_id;
  v_rollover := greatest(v_pool_total - v_distributed, 0);

  UPDATE public.bingo_settings SET carryover_balance = v_rollover, updated_at = pg_catalog.now()
  WHERE singleton = true;
  UPDATE public.bingo_rounds SET status = 'drawn', drawn_numbers = v_drawn_numbers,
    drawn_at = coalesce(v_round.drawn_at, pg_catalog.now()), pool_total = v_pool_total,
    distributed_points = v_distributed, rollover_out = v_rollover
  WHERE id = p_round_id;

  FOR v_entry IN
    SELECT e.user_id, a.match_count, a.prize_tier, a.prize_points
    FROM public.bingo_entries e
    LEFT JOIN public.bingo_awards a ON a.round_id = e.round_id AND a.entry_id = e.id
    WHERE e.round_id = p_round_id
  LOOP
    IF v_entry.match_count IS NULL THEN
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Questa volta non hai ottenuto un premio. Le quote dei premi non assegnati vengono riportate alle prossime estrazioni.';
    ELSE
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto ' || v_entry.prize_tier || ' (' || v_entry.match_count ||
        ' numeri) e hai ricevuto ' || v_entry.prize_points || ' punti.';
    END IF;
    INSERT INTO public.user_notifications(user_id, notification_type, title, body, reference_type, reference_id)
    VALUES (v_entry.user_id, 'bingo_result', 'BINGO · ESTRAZIONE COMPLETATA', v_message, 'bingo', p_round_id);
  END LOOP;
  RETURN true;
END;
$function$;

DO $repair$
DECLARE
  v_round public.bingo_rounds%rowtype;
  v_award public.bingo_awards%rowtype;
  v_wallet_balance integer;
  v_correct_award integer;
  v_excess integer;
  v_recovered integer;
  v_unrecovered integer;
  v_distributed integer;
BEGIN
  SELECT * INTO v_round FROM public.bingo_rounds
  WHERE id = 'a972832c-62c8-47e4-bb0d-0679b54d1a71' FOR UPDATE;
  IF NOT FOUND OR v_round.status <> 'drawn' THEN
    RAISE EXCEPTION 'Impossibile rettificare: ultima estrazione Bingo non trovata o non conclusa.';
  END IF;

  SELECT * INTO v_award FROM public.bingo_awards
  WHERE round_id = v_round.id AND user_id = '915dc47e-7137-46ba-9b61-a0fed20802cc'
    AND match_count = 3 AND prize_tier = 'terna' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Impossibile rettificare: premio terna dell''utente atteso non trovato.';
  END IF;

  v_correct_award := pg_catalog.floor(v_round.pool_total * coalesce(
    nullif(v_round.prize_distribution ->> '3', '')::numeric, 3::numeric
  ) / 100.0)::integer;
  v_excess := v_award.prize_points - v_correct_award;

  IF v_excess > 0 THEN
    SELECT balance INTO v_wallet_balance FROM public.bet_wallets
    WHERE user_id = v_award.user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Portafoglio dell''utente non trovato: rettifica annullata.'; END IF;

    v_recovered := least(greatest(v_wallet_balance, 0), v_excess);
    v_unrecovered := v_excess - v_recovered;

    UPDATE public.bet_wallets SET balance = balance - v_recovered, updated_at = pg_catalog.now()
    WHERE user_id = v_award.user_id;

    IF v_recovered > 0 THEN
      INSERT INTO public.bet_transactions(user_id, amount, transaction_type, note)
      VALUES (v_award.user_id, -v_recovered, 'admin_adjustment',
        'Rettifica premio terna Bingo NostraTopus · round ' || v_round.id ||
        ' · premio corretto ' || v_correct_award || ' · recuperati ' || v_recovered ||
        ' · già spesi e non recuperati ' || v_unrecovered);
    END IF;

    UPDATE public.bingo_awards SET prize_points = v_correct_award WHERE id = v_award.id;
    SELECT coalesce(sum(prize_points), 0)::integer INTO v_distributed
    FROM public.bingo_awards WHERE round_id = v_round.id;

    UPDATE public.bingo_rounds SET distributed_points = v_distributed, rollover_out = v_recovered
    WHERE id = v_round.id;
    UPDATE public.bingo_settings SET carryover_balance = carryover_balance + v_recovered,
      updated_at = pg_catalog.now() WHERE singleton = true;

    UPDATE public.user_notifications
    SET body = 'Numeri estratti: ' || pg_catalog.array_to_string(v_round.drawn_numbers, ', ') ||
      '. Hai fatto terna (3 numeri) e il premio corretto è di ' || v_correct_award ||
      ' punti. Il residuo recuperabile di ' || v_recovered ||
      ' punti è stato riportato nel montepremi delle prossime estrazioni.'
    WHERE reference_type = 'bingo' AND reference_id = v_round.id AND user_id = v_award.user_id;

    UPDATE public.user_notifications
    SET body = 'Numeri estratti: ' || pg_catalog.array_to_string(v_round.drawn_numbers, ', ') ||
      '. Questa volta non hai ottenuto un premio. Le quote dei premi non assegnati vengono riportate alle prossime estrazioni.'
    WHERE reference_type = 'bingo' AND reference_id = v_round.id AND user_id <> v_award.user_id;
  ELSIF v_excess < 0 THEN
    RAISE EXCEPTION 'Il premio registrato è inferiore alla quota corretta: verifica manuale richiesta.';
  END IF;
END;
$repair$;
