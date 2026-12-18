create or replace function public.jumanji_get_my_games()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare v_user_id uuid:=auth.uid();
begin
  if v_user_id is null then raise exception 'Devi accedere a JumanJi.'; end if;
  return coalesce((
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id',g.id,
      'status',g.status,
      'created_by',g.created_by,
      'creator_name',coalesce(creator.username,creator.display_name,'Topolone'),
      'max_players',g.max_players,
      'player_count',(select count(*) from public.jumanji_players jp2 where jp2.game_id=g.id),
      'current_turn_user_id',g.current_turn_user_id,
      'turn_no',g.turn_no,
      'winner_user_id',g.winner_user_id,
      'is_creator',g.created_by=v_user_id,
      'my_seat',mine.seat,
      'created_at',g.created_at,
      'completed_at',g.completed_at
    ) order by
      case g.status when 'active' then 0 when 'lobby' then 1 else 2 end,
      g.created_at desc)
    from public.jumanji_games g
    join public.jumanji_players mine on mine.game_id=g.id and mine.user_id=v_user_id
    join public.profiles creator on creator.id=g.created_by
    where g.status in ('lobby','active')
       or (g.status='completed' and g.completed_at>pg_catalog.now()-interval '2 days')
  ),'[]'::jsonb);
end;
$function$;

revoke all on function public.jumanji_get_my_games() from public,anon,authenticated;
grant execute on function public.jumanji_get_my_games() to authenticated;
