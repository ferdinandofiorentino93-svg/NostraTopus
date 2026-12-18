-- Expand UNO multiplayer tables from 2–6 to 2–10 seats.
alter table public.uno_games drop constraint if exists uno_games_target_players_check;
alter table public.uno_games add constraint uno_games_target_players_check check (target_players between 2 and 10);
alter table public.uno_games drop constraint if exists uno_games_current_seat_check;
alter table public.uno_games add constraint uno_games_current_seat_check check (current_seat between 1 and 10);
alter table public.uno_game_players drop constraint if exists uno_game_players_seat_check;
alter table public.uno_game_players add constraint uno_game_players_seat_check check (seat between 1 and 10);
