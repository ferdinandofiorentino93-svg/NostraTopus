-- Show the Mary Holmes secret once, on each player's first official pack opening.
-- The marker is account-scoped and the insert is atomic across devices/tabs.

create table if not exists public.collectible_first_opening_intros (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  claimed_at timestamptz not null default now()
);

alter table public.collectible_first_opening_intros enable row level security;
revoke all on table public.collectible_first_opening_intros from public, anon, authenticated;

create or replace function public.claim_collectible_first_opening_intro()
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_claimed_user_id uuid;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per visualizzare il messaggio iniziale.'
      using errcode = '42501';
  end if;

  if not public.collectible_catalog_is_complete() then
    return false;
  end if;

  insert into public.collectible_first_opening_intros (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing
  returning user_id into v_claimed_user_id;

  return v_claimed_user_id is not null;
end;
$function$;

revoke all on function public.claim_collectible_first_opening_intro() from public, anon;
grant execute on function public.claim_collectible_first_opening_intro() to authenticated;
