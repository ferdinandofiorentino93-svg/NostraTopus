-- Let a participant close a finished or abandoned multiplayer session.
-- Lobby guests can still leave without cancelling the host's open room.
create or replace function public.leave_topoloni_goat_multiplayer_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
begin
  if v_user_id is null or not public.can_use_topoloni_goat_testing() then
    raise exception 'Accesso multiplayer non autorizzato.' using errcode = '42501';
  end if;

  select *
    into v_match
    from public.topoloni_goat_multiplayer_matches
   where id = p_match_id
     and (host_user_id = v_user_id or guest_user_id = v_user_id)
   for update;

  -- Idempotent: a second client-side cleanup call must not reopen or break anything.
  if not found or v_match.status = 'cancelled' then
    return;
  end if;

  if v_match.status = 'lobby' then
    if v_match.host_user_id = v_user_id then
      update public.topoloni_goat_multiplayer_matches
         set status = 'cancelled',
             game_state = null,
             version = version + 1,
             updated_at = pg_catalog.now()
       where id = p_match_id;
    else
      update public.topoloni_goat_multiplayer_matches
         set guest_user_id = null,
             guest_deck_id = null,
             version = version + 1,
             updated_at = pg_catalog.now()
       where id = p_match_id;
    end if;
    return;
  end if;

  if v_match.status in ('active', 'finished') then
    -- Leaving an active or completed room closes it for both participants.
    -- The finished result has already been shown to the clients; the room must
    -- no longer be restored by get_my_topoloni_goat_multiplayer_match().
    update public.topoloni_goat_multiplayer_matches
       set status = 'cancelled',
           game_state = null,
           version = version + 1,
           updated_at = pg_catalog.now(),
           completed_at = coalesce(completed_at, pg_catalog.now())
     where id = p_match_id;
  end if;
end;
$function$;

revoke all on function public.leave_topoloni_goat_multiplayer_match(uuid) from public, anon;
grant execute on function public.leave_topoloni_goat_multiplayer_match(uuid) to authenticated;
