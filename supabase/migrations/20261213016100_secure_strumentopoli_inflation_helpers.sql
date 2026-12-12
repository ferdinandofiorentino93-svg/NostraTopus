revoke all on function private.track_ability_store_aura_earned() from public, anon, authenticated;
revoke all on function public.get_ability_store() from public, anon;
grant execute on function public.get_ability_store() to authenticated;
