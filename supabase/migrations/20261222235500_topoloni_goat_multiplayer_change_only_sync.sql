create or replace function public.get_topoloni_goat_multiplayer_sync(
  p_match_id uuid,
  p_known_version integer,
  p_known_status text,
  p_known_guest_user_id uuid
)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_payload jsonb;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then
    raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501';
  end if;
  select * into v_match
  from public.topoloni_goat_multiplayer_matches
  where id = p_match_id and (host_user_id = v_user_id or guest_user_id = v_user_id);
  if not found then raise exception 'Stanza non trovata o non accessibile.'; end if;

  if v_match.version = coalesce(p_known_version, -1)
     and v_match.status is not distinct from p_known_status
     and v_match.guest_user_id is not distinct from p_known_guest_user_id then
    return jsonb_build_object(
      'unchanged', true,
      'version', v_match.version,
      'status', v_match.status,
      'guest_user_id', v_match.guest_user_id
    );
  end if;

  v_payload := public.get_topoloni_goat_multiplayer_match(p_match_id);
  return v_payload || jsonb_build_object('unchanged', false);
end;
$function$;
revoke all on function public.get_topoloni_goat_multiplayer_sync(uuid,integer,text,uuid) from public, anon;
grant execute on function public.get_topoloni_goat_multiplayer_sync(uuid,integer,text,uuid) to authenticated;
