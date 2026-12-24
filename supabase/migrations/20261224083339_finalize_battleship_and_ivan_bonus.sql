-- Finalize Ivan's Battleship game administratively and credit the promised bonus once.
do $$
declare
  v_user_id uuid;
  v_game_id uuid;
  v_ivan_count integer;
  v_bonus_note text := 'Bonus amministrativo: 1.000 Aura per chiusura Battaglia Navale.';
begin
  select count(*) into v_ivan_count
  from public.profiles
  where username='Ivan';

  if v_ivan_count <> 1 then
    raise exception 'Il profilo Ivan deve essere univoco.';
  end if;

  select id into v_user_id
  from public.profiles
  where username='Ivan';

  select id into v_game_id
  from public.battleship_games
  where creator_user_id=v_user_id
    and mode='computer'
    and status in ('cancelled','completed')
    and last_message='Battaglia Navale dismessa: le puntate reali sono state restituite.'
  order by created_at desc
  limit 1;

  if v_game_id is null then
    raise exception 'Partita Battaglia Navale di Ivan non trovata nello stato previsto.';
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
end
$$;
