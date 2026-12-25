-- Enforce one Risk participation per user per Italian calendar day.
-- Creating a room or joining one consumes the daily allowance, even if the
-- room is later cancelled or the game is abandoned.

CREATE INDEX IF NOT EXISTS risk_game_players_user_joined_at_idx
  ON public.risk_game_players (user_id, joined_at)
  WHERE user_id IS NOT NULL;

DO $migration$
DECLARE
  v_create_definition text;
  v_join_definition text;
  v_lock_anchor text := '  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||'':risk-active'',0));';
  v_daily_guard text := $guard$
  if exists (
    select 1
    from public.risk_game_players p
    where p.user_id = v_user_id
      and p.joined_at >= timezone(
        'Europe/Rome',
        date_trunc('day', timezone('Europe/Rome', now()))
      )
      and p.joined_at < timezone(
        'Europe/Rome',
        date_trunc('day', timezone('Europe/Rome', now())) + interval '1 day'
      )
  ) then
    raise exception 'Hai già partecipato a una partita Risiko oggi. Potrai giocare di nuovo dopo la mezzanotte (ora italiana).';
  end if;
$guard$;
BEGIN
  SELECT pg_get_functiondef('private.nt_api_secdef_impl_19939(integer,integer,text)'::regprocedure)
    INTO v_create_definition;
  SELECT pg_get_functiondef('private.nt_api_secdef_impl_19940(uuid)'::regprocedure)
    INTO v_join_definition;

  IF length(v_create_definition) = 0 OR length(v_join_definition) = 0
     OR position(v_lock_anchor IN v_create_definition) = 0
     OR position(v_lock_anchor IN v_join_definition) = 0 THEN
    RAISE EXCEPTION 'Risk functions changed unexpectedly; daily limit migration aborted.';
  END IF;

  IF position('Europe/Rome' IN v_create_definition) > 0
     OR position('Europe/Rome' IN v_join_definition) > 0 THEN
    RAISE EXCEPTION 'Risk daily limit already appears to be installed; migration aborted.';
  END IF;

  v_create_definition := replace(
    v_create_definition,
    v_lock_anchor,
    v_lock_anchor || E'\n' || v_daily_guard
  );

  v_join_definition := replace(
    v_join_definition,
    v_lock_anchor,
    v_lock_anchor || E'\n' || v_daily_guard
  );

  EXECUTE v_create_definition;
  EXECUTE v_join_definition;
END
$migration$;
