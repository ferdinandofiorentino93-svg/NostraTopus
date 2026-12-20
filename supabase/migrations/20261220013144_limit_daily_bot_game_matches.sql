CREATE TABLE private.daily_bot_game_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_day date NOT NULL,
  games_count smallint NOT NULL DEFAULT 0 CHECK (games_count BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_day)
);

COMMENT ON TABLE private.daily_bot_game_usage IS
  'Conteggio giornaliero delle partite create contro CPU, condiviso tra tutti i giochi e calcolato sul fuso Europe/Rome.';

ALTER TABLE private.daily_bot_game_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.daily_bot_game_usage FROM PUBLIC, anon, authenticated, service_role;

-- Preserve today's usage for games created before this limit was installed.
WITH today_games AS (
  SELECT creator_user_id
  FROM public.battleship_games
  WHERE mode = 'computer'
    AND (created_at AT TIME ZONE 'Europe/Rome')::date =
        (now() AT TIME ZONE 'Europe/Rome')::date
  UNION ALL
  SELECT creator_user_id
  FROM public.risk_games
  WHERE mode = 'computer'
    AND (created_at AT TIME ZONE 'Europe/Rome')::date =
        (now() AT TIME ZONE 'Europe/Rome')::date
  UNION ALL
  SELECT creator_user_id
  FROM public.poker_games
  WHERE mode = 'computer'
    AND (created_at AT TIME ZONE 'Europe/Rome')::date =
        (now() AT TIME ZONE 'Europe/Rome')::date
  UNION ALL
  SELECT creator_user_id
  FROM public.uno_games
  WHERE mode = 'computer'
    AND (created_at AT TIME ZONE 'Europe/Rome')::date =
        (now() AT TIME ZONE 'Europe/Rome')::date
)
INSERT INTO private.daily_bot_game_usage AS current_usage
  (user_id, game_day, games_count)
SELECT
  creator_user_id,
  (now() AT TIME ZONE 'Europe/Rome')::date,
  LEAST(COUNT(*), 5)::smallint
FROM today_games
GROUP BY creator_user_id
ON CONFLICT (user_id, game_day)
DO UPDATE SET
  games_count = GREATEST(current_usage.games_count, EXCLUDED.games_count),
  updated_at = now();

CREATE OR REPLACE FUNCTION private.enforce_daily_bot_game_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_game_day date;
  v_games_count smallint;
BEGIN
  IF NEW.mode IS DISTINCT FROM 'computer' THEN
    RETURN NEW;
  END IF;

  IF NEW.creator_user_id IS NULL THEN
    RAISE EXCEPTION 'Non è possibile creare una partita CPU senza un account giocatore.';
  END IF;

  v_game_day := (pg_catalog.now() AT TIME ZONE 'Europe/Rome')::date;

  -- Serialize all CPU game creations for the same account across every game.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      NEW.creator_user_id::text || ':daily-bot-game-limit:' || v_game_day::text,
      0
    )
  );

  INSERT INTO private.daily_bot_game_usage AS current_usage
    (user_id, game_day, games_count)
  VALUES
    (NEW.creator_user_id, v_game_day, 1)
  ON CONFLICT (user_id, game_day)
  DO UPDATE SET
    games_count = current_usage.games_count + 1,
    updated_at = pg_catalog.statement_timestamp()
  WHERE current_usage.games_count < 5
  RETURNING games_count INTO v_games_count;

  IF v_games_count IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'P0001',
      MESSAGE = 'Limite giornaliero raggiunto: puoi giocare al massimo 5 partite contro il Bot al giorno, sommando tutti i giochi. Il limite si azzera a mezzanotte (ora italiana).';
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION private.enforce_daily_bot_game_limit() FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER limit_daily_bot_games_battleship
BEFORE INSERT ON public.battleship_games
FOR EACH ROW
EXECUTE FUNCTION private.enforce_daily_bot_game_limit();

CREATE TRIGGER limit_daily_bot_games_risk
BEFORE INSERT ON public.risk_games
FOR EACH ROW
EXECUTE FUNCTION private.enforce_daily_bot_game_limit();

CREATE TRIGGER limit_daily_bot_games_poker
BEFORE INSERT ON public.poker_games
FOR EACH ROW
EXECUTE FUNCTION private.enforce_daily_bot_game_limit();

CREATE TRIGGER limit_daily_bot_games_uno
BEFORE INSERT ON public.uno_games
FOR EACH ROW
EXECUTE FUNCTION private.enforce_daily_bot_game_limit();
