create or replace function public.get_my_topoloni_goat_multiplayer_match()
returns jsonb language plpgsql security definer stable set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_host_username text;
  v_guest_username text;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then raise exception 'Accesso multiplayer non autorizzato.' using errcode='42501'; end if;
  select * into v_match from public.topoloni_goat_multiplayer_matches
    where (host_user_id=v_user_id or guest_user_id=v_user_id) and status in ('lobby','active','finished')
    order by updated_at desc limit 1;
  if not found then return null; end if;
  select p.username into v_host_username from public.profiles p where p.id=v_match.host_user_id;
  if v_match.guest_user_id is not null then select p.username into v_guest_username from public.profiles p where p.id=v_match.guest_user_id; end if;
  return pg_catalog.jsonb_build_object('id',v_match.id,'invite_code',v_match.invite_code,'status',v_match.status,'host_user_id',v_match.host_user_id,
    'guest_user_id',v_match.guest_user_id,'host_deck_id',v_match.host_deck_id,'guest_deck_id',v_match.guest_deck_id,'game_state',v_match.game_state,
    'version',v_match.version,'host_username',v_host_username,'guest_username',v_guest_username,
    'viewer_role',case when v_match.host_user_id=v_user_id then 'host' else 'guest' end);
end;
$function$;
revoke all on function public.get_my_topoloni_goat_multiplayer_match() from public, anon;
grant execute on function public.get_my_topoloni_goat_multiplayer_match() to authenticated;