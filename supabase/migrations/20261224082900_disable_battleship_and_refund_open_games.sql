-- Disable Battleship RPC access and refund any game that is still open.
do $$
declare
  v_game record;
  v_player record;
begin
  for v_game in
    select id
    from public.battleship_games
    where status in ('open', 'setup', 'active')
    for update
  loop
    for v_player in
      select user_id, stake_paid
      from public.battleship_game_players
      where game_id = v_game.id
        and not is_bot
        and user_id is not null
        and stake_paid > 0
      for update
    loop
      update public.bet_wallets
      set balance = balance + v_player.stake_paid,
          updated_at = now()
      where user_id = v_player.user_id;

      if not found then
        raise exception 'Wallet missing for Battleship refund: %', v_player.user_id;
      end if;

      insert into public.bet_transactions(user_id, amount, transaction_type, note)
      values (
        v_player.user_id,
        v_player.stake_paid,
        'refund',
        'Puntata Battaglia Navale restituita: modalità dismessa.'
      );
    end loop;

    update public.battleship_games
    set status = 'cancelled',
        completed_at = now(),
        last_message = 'Battaglia Navale dismessa: le puntate reali sono state restituite.'
    where id = v_game.id;
  end loop;
end
$$;

revoke all on function public.battleship_cancel_game(uuid) from public, anon, authenticated;
revoke all on function public.battleship_fire(uuid, integer) from public, anon, authenticated;
revoke all on function public.battleship_place_fleet(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.battleship_resign(uuid) from public, anon, authenticated;
revoke all on function public.create_battleship_game(integer, text) from public, anon, authenticated;
revoke all on function public.get_battleship_game_state(uuid) from public, anon, authenticated;
revoke all on function public.get_battleship_lobby() from public, anon, authenticated;
revoke all on function public.get_battleship_lobby_bundle(uuid, text, text) from public, anon, authenticated;
revoke all on function public.join_battleship_game(uuid) from public, anon, authenticated;

revoke all on table public.battleship_games from public, anon, authenticated;
revoke all on table public.battleship_game_players from public, anon, authenticated;
revoke all on table public.battleship_shots from public, anon, authenticated;
