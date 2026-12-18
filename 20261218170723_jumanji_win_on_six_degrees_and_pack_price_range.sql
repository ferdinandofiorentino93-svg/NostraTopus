create or replace function private.jumanji_advance_turn(p_game_id uuid,p_user_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $function$
declare v_player public.jumanji_players%rowtype; v_next_user uuid;
begin
 select * into v_player from public.jumanji_players where game_id=p_game_id and user_id=p_user_id for update;
 if not found then raise exception 'Giocatore JumanJi non trovato.'; end if;
 if cardinality(v_player.degree_topic_ids)>=6 then
  update public.jumanji_games set status='completed',winner_user_id=p_user_id,current_turn_user_id=null,completed_at=pg_catalog.now()
  where id=p_game_id;
  return pg_catalog.jsonb_build_object('completed',true,'winner_user_id',p_user_id);
 end if;
 select p.user_id into v_next_user from public.jumanji_players p
  where p.game_id=p_game_id and p.seat>v_player.seat order by p.seat limit 1;
 if v_next_user is null then
  select p.user_id into v_next_user from public.jumanji_players p
   where p.game_id=p_game_id order by p.seat limit 1;
 end if;
 update public.jumanji_games set current_turn_user_id=v_next_user where id=p_game_id;
 return pg_catalog.jsonb_build_object('completed',false,'next_user_id',v_next_user);
end;
$function$;

do $$
declare v_def text;
begin
 select pg_get_functiondef('public.open_collectible_pack()'::regprocedure) into v_def;
 v_def:=replace(v_def,'''max_price'', 50,','''max_price'', least(150::numeric,pg_catalog.ceil(50::numeric*v_jumanji_multiplier))::integer,');
 execute v_def;

 select pg_get_functiondef('public.get_collectible_pack_status()'::regprocedure) into v_def;
 v_def:=replace(v_def,'''max_price'', 50,','''max_price'', least(150::numeric,pg_catalog.ceil(50::numeric*v_jumanji_multiplier))::integer,');
 execute v_def;
end;
$$;
