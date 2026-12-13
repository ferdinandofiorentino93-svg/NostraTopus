-- Fix card-value concatenation precedence when a player plays a numbered card.
create or replace function public.uno_apply_play(
  p_game_id uuid,
  p_player_id uuid,
  p_card_id text,
  p_chosen_color text,
  p_call_uno boolean
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_game public.uno_games%rowtype;
  v_player public.uno_game_players%rowtype;
  v_card jsonb;
  v_hand jsonb;
  v_discard jsonb;
  v_card_index integer;
  v_card_type text;
  v_card_color text;
  v_next_seat integer;
  v_steps integer:=1;
  v_direction integer;
  v_penalty integer:=0;
  v_penalty_cards jsonb;
  v_next_player_id uuid;
  v_next_hand jsonb;
  v_message text;
  v_new_color text;
begin
  select * into v_game from public.uno_games where id=p_game_id for update;
  if not found or v_game.status<>'active' then raise exception 'La partita UNO non è attiva.'; end if;
  select * into v_player from public.uno_game_players
  where id=p_player_id and game_id=p_game_id and seat=v_game.current_seat for update;
  if not found then raise exception 'Non è il turno di questo partecipante.'; end if;

  select element.value,(element.ordinality-1)::integer
  into v_card,v_card_index
  from jsonb_array_elements(v_player.hand) with ordinality as element(value,ordinality)
  where element.value->>'id'=p_card_id;
  if v_card is null then raise exception 'Questa carta non è nella tua mano.'; end if;

  if v_game.phase='drawn' and v_game.drawn_card_id is distinct from p_card_id then
    raise exception 'Dopo aver pescato puoi giocare soltanto la carta appena pescata oppure passare.';
  end if;

  v_card_type:=v_card->>'type';
  v_card_color:=v_card->>'color';
  if v_card_type not in ('wild','wild_draw4')
    and v_card_color is distinct from v_game.current_color
    and not (
      v_card_type=v_game.top_card->>'type'
      and (v_card->>'value') is not distinct from (v_game.top_card->>'value')
    ) then
    raise exception 'Carta non giocabile: deve corrispondere al colore o al simbolo.';
  end if;

  if v_card_type='wild_draw4' and exists (
    select 1 from jsonb_array_elements(v_player.hand) h(value)
    where h.value->>'id'<>p_card_id
      and h.value->>'color'=v_game.current_color
  ) then
    raise exception 'Il +4 può essere giocato soltanto se non hai carte del colore attivo.';
  end if;

  if v_card_type in ('wild','wild_draw4') then
    if p_chosen_color not in ('red','yellow','green','blue') then
      raise exception 'Scegli il colore che deve continuare la partita.';
    end if;
    v_new_color:=p_chosen_color;
  else
    v_new_color:=v_card_color;
  end if;

  v_hand:=v_player.hand-v_card_index;
  v_discard:=v_game.discard_pile||jsonb_build_array(v_game.top_card);
  v_message:=v_player.username||' ha giocato '||
    case v_card_type
      when 'number' then v_card_color||' '||(v_card->>'value')
      when 'skip' then 'SALTA'
      when 'reverse' then 'INVERTI'
      when 'draw2' then '+2'
      when 'wild' then 'JOLLY'
      when 'wild_draw4' then 'JOLLY +4'
      else 'una carta'
    end||'.';

  update public.uno_game_players
  set hand=v_hand,uno_called=case when jsonb_array_length(v_hand)=1 then coalesce(p_call_uno,false) else false end
  where id=p_player_id;

  if jsonb_array_length(v_hand)=0 then
    update public.uno_games
    set top_card=v_card,current_color=v_new_color,discard_pile=v_discard,
        drawn_card_id=null,last_message=v_message
    where id=p_game_id;
    perform public.uno_complete_game(p_game_id,p_player_id,v_message||' Mano terminata.');
    return;
  end if;

  if jsonb_array_length(v_hand)=1 then
    if coalesce(p_call_uno,false) then
      v_message:=v_message||' UNO!';
    else
      v_penalty_cards:=public.uno_take_cards(p_game_id,2);
      v_hand:=v_hand||v_penalty_cards;
      update public.uno_game_players set hand=v_hand,uno_called=false where id=p_player_id;
      v_message:=v_message||' Non hai dichiarato UNO: peschi due carte di penalità.';
    end if;
  end if;

  v_direction:=v_game.direction;
  if v_card_type='reverse' then
    v_direction:=-v_direction;
    if v_game.target_players=2 then v_steps:=2; end if;
  elsif v_card_type='skip' then
    v_steps:=2;
  elsif v_card_type='draw2' then
    v_penalty:=2;
    v_steps:=2;
  elsif v_card_type='wild_draw4' then
    v_penalty:=4;
    v_steps:=2;
  end if;

  v_next_seat:=public.uno_next_seat(v_game.current_seat,1,v_direction,v_game.target_players);
  if v_penalty>0 then
    select id,hand into v_next_player_id,v_next_hand
    from public.uno_game_players
    where game_id=p_game_id and seat=v_next_seat
    for update;
    v_penalty_cards:=public.uno_take_cards(p_game_id,v_penalty);
    v_next_hand:=v_next_hand||v_penalty_cards;
    update public.uno_game_players
    set hand=v_next_hand,uno_called=false
    where id=v_next_player_id;
    v_message:=v_message||' '||(
      select username from public.uno_game_players where id=v_next_player_id
    )||' pesca '||v_penalty::text||' carte e salta il turno.';
  end if;

  v_next_seat:=public.uno_next_seat(v_game.current_seat,v_steps,v_direction,v_game.target_players);
  update public.uno_games
  set current_seat=v_next_seat,
      direction=v_direction,
      current_color=v_new_color,
      top_card=v_card,
      discard_pile=v_discard,
      phase='play',
      drawn_card_id=null,
      turn_number=turn_number+1,
      last_message=v_message
  where id=p_game_id;
end;
$function$;
