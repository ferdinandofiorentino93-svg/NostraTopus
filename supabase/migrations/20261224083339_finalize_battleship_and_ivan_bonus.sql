-- Finalize Ivan's Battleship game administratively and credit the promised bonus once.
do $$
declare
  v_user_id uuid := '97f2a768-481f-457f-a38e-b7065f5eb4f7';
  v_game_id uuid := 'c699ef33-b595-419a-bd01-489da75de39d';
  v_bonus_note text := 'Bonus amministrativo: 1.000 Aura per chiusura Battaglia Navale.';
begin
  if not exists (
    select 1 from public.profiles where id=v_user_id and username='Ivan'
  ) then
    raise exception 'Profilo Ivan non trovato.';
  end if;

  if not exists (
    select 1 from public.bet_transactions
    where user_id=v_user_id
      and transaction_type='refund'
      and note='Puntata Battaglia Navale restituita: modalità dismessa.'
  ) then
    raise exception 'Rimborso della puntata non trovato.';
  end if;

  if not exists (
    select 1 from public.bet_transactions
    where user_id=v_user_id
      and transaction_type='admin_adjustment'
      and note=v_bonus_note
  ) then
    update public.bet_wallets
    set balance=balance+1000, updated_at=now()
    where user_id=v_user_id;
    if not found then raise exception 'Wallet di Ivan non trovato.'; end if;

    insert into public.bet_transactions(user_id,amount,transaction_type,note)
    values (v_user_id,1000,'admin_adjustment',v_bonus_note);
  end if;

  update public.battleship_games
  set status='completed',
      winner_user_id=v_user_id,
      winner_name='Ivan',
      last_message='Partita chiusa amministrativamente in favore di Ivan per la dismissione della modalità. Puntata restituita; bonus amministrativo di 1.000 Aura accreditato. Nessun turno era stato giocato.',
      completed_at=coalesce(completed_at,now())
  where id=v_game_id and status in ('cancelled','completed');

  if not found then
    raise exception 'Partita di Ivan non trovata nello stato previsto.';
  end if;
end
$$;
