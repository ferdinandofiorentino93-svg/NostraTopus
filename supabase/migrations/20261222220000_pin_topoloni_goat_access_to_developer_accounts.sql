-- Freeze Topoloni Goat developer access to the two current developer accounts.
-- Future admin accounts do not automatically inherit this testing/multiplayer access.
create or replace function public.can_use_topoloni_goat_testing()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and lower(btrim(p.username)) in ('ferdi -topo omega-', 'vullex')
  );
$function$;
revoke all on function public.can_use_topoloni_goat_testing() from public, anon;
grant execute on function public.can_use_topoloni_goat_testing() to authenticated;