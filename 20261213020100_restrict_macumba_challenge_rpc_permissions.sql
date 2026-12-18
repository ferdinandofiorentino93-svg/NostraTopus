-- Limita gli RPC introdotti o sostituiti dall'estensione di Macumba.
-- Le funzioni applicative restano disponibili agli utenti autenticati;
-- le funzioni helper e la serializzazione interna Tokyo non sono endpoint pubblici.

revoke execute on function public.start_challenge_run(uuid,text,uuid) from public, anon;
grant execute on function public.start_challenge_run(uuid,text,uuid) to authenticated;

revoke execute on function public.accept_challenge(uuid) from public, anon;
grant execute on function public.accept_challenge(uuid) to authenticated;

revoke execute on function public.answer_challenge_question(uuid,uuid,smallint) from public, anon;
grant execute on function public.answer_challenge_question(uuid,uuid,smallint) to authenticated;

revoke execute on function public.get_active_challenge_run() from public, anon;
grant execute on function public.get_active_challenge_run() to authenticated;

revoke execute on function public.create_tokyo_game(integer,integer) from public, anon;
grant execute on function public.create_tokyo_game(integer,integer) to authenticated;

revoke execute on function public.join_tokyo_game(uuid) from public, anon;
grant execute on function public.join_tokyo_game(uuid) to authenticated;

revoke execute on function public.tokyo_state_json(uuid) from public, anon, authenticated;

create index if not exists user_abilities_active_macumba_target_idx
  on public.user_abilities(target_user_id, expires_at)
  where ability_code='macumba' and status='active';
