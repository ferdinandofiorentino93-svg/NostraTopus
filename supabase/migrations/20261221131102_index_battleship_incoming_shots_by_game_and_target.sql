CREATE INDEX IF NOT EXISTS battleship_shots_game_target_seat_idx
  ON public.battleship_shots (game_id, target_seat, created_at);
