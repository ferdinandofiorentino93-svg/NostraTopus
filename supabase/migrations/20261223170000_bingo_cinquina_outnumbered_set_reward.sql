-- The Bingo cinquina now awards one complete extra set of all Profetica Outnumbered cards.
-- Bonus cards are inserted into the winner's collection without incrementing the
-- global pack-pull counters, so they do not consume the six-copy pack availability.

ALTER TABLE public.bingo_awards
  ADD COLUMN prize_reward_key text;

ALTER TABLE public.bingo_awards
  ADD CONSTRAINT bingo_awards_prize_reward_key_check
  CHECK (prize_reward_key IS NULL OR prize_reward_key = 'profetica_outnumbered_set');

COMMENT ON COLUMN public.bingo_awards.prize_reward_key IS
  'Non-currency Bingo reward identifier. profetica_outnumbered_set grants the complete 10-card extra set without consuming global pack-pull copies.';

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  IF (
    SELECT count(*)
    FROM public.collectible_cards c
    WHERE c.rarity_key = 'profetica'
      AND c.public_number IS NULL
  ) <> 10 THEN
    RAISE EXCEPTION 'Il set Profetiche Outnumbered deve contenere esattamente 10 carte prima di attivare il premio Bingo.';
  END IF;

  -- New Bingo rounds must advertise that cinquina is no longer a point prize.
  SELECT pg_catalog.pg_get_functiondef(p.oid)
    INTO v_def
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'nt_api_secdef_impl_19424';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'Implementazione amministrativa del Bingo non trovata.';
  END IF;

  v_old := $old$'{"2":2,"3":3,"4":5,"5":10,"6":80}'::jsonb$old$;
  v_new := $new$'{"2":2,"3":3,"4":5,"5":0,"6":80}'::jsonb$new$;

  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Ripartizione premi Bingo non corrispondente alla versione attesa; migrazione interrotta.';
  END IF;

  EXECUTE pg_catalog.replace(v_def, v_old, v_new);

  -- Finalize rounds using the full Outnumbered set as the cinquina reward.
  SELECT pg_catalog.pg_get_functiondef(p.oid)
    INTO v_def
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'finalize_bingo_round';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'Funzione di chiusura del Bingo non trovata.';
  END IF;

  v_old := $old$WHEN 5 THEN 10 WHEN 6 THEN 80$old$;
  v_new := $new$WHEN 5 THEN 0 WHEN 6 THEN 80$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Fallback della ripartizione Bingo non corrispondente; migrazione interrotta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
      (tier_amount / winner_count
        + CASE WHEN winner_order <= pg_catalog.mod(tier_amount, winner_count) THEN 1 ELSE 0 END
      )::integer AS prize_points
$old$;
  v_new := $new$
      CASE
        WHEN match_count = 5 THEN 0
        ELSE (
          tier_amount / winner_count
          + CASE WHEN winner_order <= pg_catalog.mod(tier_amount, winner_count) THEN 1 ELSE 0 END
        )::integer
      END AS prize_points,
      CASE WHEN match_count = 5
        THEN 'profetica_outnumbered_set'::text
        ELSE NULL::text
      END AS prize_reward_key
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Calcolo premi Bingo non corrispondente; migrazione interrotta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
  INSERT INTO public.bingo_awards(round_id, entry_id, user_id, match_count, prize_tier, prize_points)
  SELECT p_round_id, entry_id, user_id, match_count, prize_tier, prize_points FROM final_awards;
$old$;
  v_new := $new$
  INSERT INTO public.bingo_awards(
    round_id, entry_id, user_id, match_count, prize_tier, prize_points, prize_reward_key
  )
  SELECT
    p_round_id, entry_id, user_id, match_count, prize_tier, prize_points, prize_reward_key
  FROM final_awards;

  -- These are bonus reward copies. Deliberately do not update
  -- private.collectible_profetica_outnumbered_pull_counters.
  INSERT INTO public.user_collectible_cards(
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  SELECT
    a.user_id,
    c.id,
    1,
    pg_catalog.now(),
    pg_catalog.now()
  FROM public.bingo_awards a
  CROSS JOIN public.collectible_cards c
  WHERE a.round_id = p_round_id
    AND a.prize_reward_key = 'profetica_outnumbered_set'
    AND c.rarity_key = 'profetica'
    AND c.public_number IS NULL
  ON CONFLICT (user_id, card_id) DO UPDATE
    SET quantity = public.user_collectible_cards.quantity + 1,
        last_obtained_at = pg_catalog.now();
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Inserimento premi Bingo non corrispondente; migrazione interrotta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
    SELECT e.user_id, a.match_count, a.prize_tier, a.prize_points
$old$;
  v_new := $new$
    SELECT e.user_id, a.match_count, a.prize_tier, a.prize_points, a.prize_reward_key
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Lettura premi per le notifiche Bingo non corrispondente; migrazione interrotta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  v_old := $old$
    ELSE
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto ' || v_entry.prize_tier || ' (' || v_entry.match_count ||
        ' numeri) e hai ricevuto ' || v_entry.prize_points || ' punti.';
    END IF;
$old$;
  v_new := $new$
    ELSIF v_entry.prize_reward_key = 'profetica_outnumbered_set' THEN
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto cinquina (5 numeri) e hai vinto l''intero set Profetiche Outnumbered: tutte e 10 le carte EXTRA. ' ||
        'Il set è stato aggiunto alla tua collezione senza consumare le copie disponibili della tiratura.';
    ELSE
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto ' || v_entry.prize_tier || ' (' || v_entry.match_count ||
        ' numeri) e hai ricevuto ' || v_entry.prize_points || ' punti.';
    END IF;
$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Messaggio premi Bingo non corrispondente; migrazione interrotta.';
  END IF;
  v_def := pg_catalog.replace(v_def, v_old, v_new);

  EXECUTE v_def;

  -- Expose the reward type to the in-app Bingo history.
  SELECT pg_catalog.pg_get_functiondef(p.oid)
    INTO v_def
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private'
    AND p.proname = 'nt_api_secdef_impl_19431';

  IF v_def IS NULL THEN
    RAISE EXCEPTION 'Lettore dello stato Bingo non trovato.';
  END IF;

  v_old := $old$'prize_points', a.prize_points$old$;
  v_new := $new$'prize_points', a.prize_points,
            'prize_reward_key', a.prize_reward_key$new$;
  IF pg_catalog.strpos(v_def, v_old) = 0
     OR pg_catalog.length(v_def) - pg_catalog.length(pg_catalog.replace(v_def, v_old, '')) <> pg_catalog.length(v_old) THEN
    RAISE EXCEPTION 'Lettura storico premi Bingo non corrispondente; migrazione interrotta.';
  END IF;

  EXECUTE pg_catalog.replace(v_def, v_old, v_new);
END;
$migration$;
