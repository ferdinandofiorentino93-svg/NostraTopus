-- Allow players to concede during fleet placement as well as during battle.
create or replace function public.battleship_resign(p_game_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.battleship_games%rowtype;
  v_player public.battleship_game_players%rowtype;
  v_winner_seat integer;
  v_message text;
begin
  if auth.uid() is null then
    raise exception 'Devi accedere per abbandonare la partita.';
  end if;

  select * into v_game
  from public.battleship_games
  where id=p_game_id
  for update;

  if not found or v_game.status not in ('setup','active') then
    raise exception 'Non c’è una partita da abbandonare in questa fase.';
  end if;

  select * into v_player
  from public.battleship_game_players
  where game_id=p_game_id and user_id=auth.uid()
  for update;

  if not found then
    raise exception 'Non partecipi a questa partita.';
  end if;

  v_winner_seat:=case when v_player.seat=1 then 2 else 1 end;
  if v_game.status='setup' then
    v_message:=v_player.username||' ha abbandonato durante lo schieramento. Vittoria a tavolino per l''avversario.';
  else
    v_message:=v_player.username||' ha abbandonato. Vittoria a tavolino per l''avversario.';
  end if;

  perform private.battleship_finish_game(
    p_game_id,
    v_winner_seat,
    v_message
  );

  return private.battleship_state_json(p_game_id);
end;
$function$;

revoke all on function public.battleship_resign(uuid) from public, anon;
grant execute on function public.battleship_resign(uuid) to authenticated;
