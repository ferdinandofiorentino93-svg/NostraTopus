
create or replace function public.create_risk_game(p_stake integer,p_target_players integer,p_mode text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid:=auth.uid();
  v_balance integer;
  v_game_id uuid;
  v_username text;
  v_target integer;
  v_bot_names text[]:=array['CPU · Stratega','CPU · Imprevedibile','CPU · Conquistatore'];
  v_i integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per creare una partita Risiko.'; end if;
  if p_stake is null or p_stake<1 then raise exception 'La puntata minima è 1 Aura.'; end if;
  if p_mode not in ('multiplayer','computer') then raise exception 'Modalità Risiko non valida.'; end if;
  v_target:=case when p_mode='computer' then 4 else p_target_players end;
  if v_target<2 or v_target>6 then raise exception 'Scegli un tavolo da 2 a 6 giocatori.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user_id::text||':risk-active',0));
  if exists(select 1 from public.risk_game_players p join public.risk_games g on g.id=p.game_id
    where p.user_id=v_user_id and g.status in ('open','active')) then
    raise exception 'Hai già una partita Risiko aperta o in corso.';
  end if;
  select balance into v_balance from public.bet_wallets where user_id=v_user_id for update;
  if not found then raise exception 'Portafoglio Aura non disponibile.'; end if;
  if v_balance<p_stake then raise exception 'Non hai Aura sufficienti per questa puntata.'; end if;
  select coalesce(nullif(username,''),nullif(display_name,''),'Topolone')
    into v_username from public.profiles where id=v_user_id;
  update public.bet_wallets set balance=balance-p_stake,updated_at=now() where user_id=v_user_id;
  insert into public.bet_transactions(user_id,amount,transaction_type,note)
  values(v_user_id,-p_stake,'wager',case when p_mode='computer'
    then 'Puntata Risiko contro il Computer.' else 'Puntata Risiko multiplayer.' end);
  insert into public.risk_games(creator_user_id,mode,target_players,stake,pot,status,last_message)
  values(v_user_id,p_mode,v_target,p_stake,
    case when p_mode='computer' then p_stake*v_target else p_stake end,
    'open',case when p_mode='computer'
      then 'Partita contro tre avversari CPU. Le loro quote sono virtuali.'
      else 'Sala creata: attendi che gli altri Topoloni versino la puntata.' end)
  returning id into v_game_id;
  insert into public.risk_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
  values(v_game_id,v_user_id,v_username,false,1,p_stake);
  if p_mode='computer' then
    for v_i in 1..3 loop
      insert into public.risk_game_players(game_id,user_id,username,is_bot,seat,stake_paid)
      values(v_game_id,null,v_bot_names[v_i],true,v_i+1,0);
    end loop;
    return public.risk_start_internal(v_game_id);
  end if;
  return public.risk_state_json(v_game_id);
end;
$function$;
revoke all on function public.create_risk_game(integer,integer,text) from public,anon,authenticated;
grant execute on function public.create_risk_game(integer,integer,text) to authenticated;
