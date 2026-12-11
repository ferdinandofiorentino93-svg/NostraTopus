-- Gate card ownership until all 90 numbered cards are uploaded with artwork.
-- This migration is already present in the NostraTopus Supabase migration history.

create or replace function public.collectible_catalog_is_complete()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $function$
  select
    count(*) = 90
    and count(distinct c.public_number) = 90
    and min(c.public_number) = 1
    and max(c.public_number) = 90
    and count(*) filter (
      where c.storage_path is null or btrim(c.storage_path) = ''
    ) = 0
  from public.collectible_cards c;
$function$;

revoke all on function public.collectible_catalog_is_complete()
  from public, anon, authenticated;

create or replace function public.guard_collectible_assignment_until_full_set()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if not public.collectible_catalog_is_complete() then
    return null;
  end if;

  return new;
end;
$function$;

revoke all on function public.guard_collectible_assignment_until_full_set()
  from public, anon, authenticated;

drop trigger if exists guard_collectible_assignment_until_full_set
  on public.user_collectible_cards;

create trigger guard_collectible_assignment_until_full_set
before insert on public.user_collectible_cards
for each row
execute function public.guard_collectible_assignment_until_full_set();
