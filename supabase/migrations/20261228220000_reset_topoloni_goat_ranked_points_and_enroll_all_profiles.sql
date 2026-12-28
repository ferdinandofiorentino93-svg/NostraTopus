-- Start the Topoloni Goat ladder at zero and keep every NostraTopus profile
-- ready for the public launch. Until then, only developers with a Goat deck
-- are shown by the private leaderboard.

alter table public.topoloni_goat_ranked_players
  alter column ranked_points set default 0;

update public.topoloni_goat_ranked_players
   set ranked_points = 0,
       updated_at = pg_catalog.now()
 where ranked_points <> 0;

-- Enroll existing profiles now. New profiles are enrolled automatically below.
insert into public.topoloni_goat_ranked_players(user_id)
select p.id
  from public.profiles p
on conflict (user_id) do nothing;

create or replace function private.sync_topoloni_goat_ranked_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  insert into public.topoloni_goat_ranked_players(user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$function$;

revoke all on function private.sync_topoloni_goat_ranked_profile() from public, anon, authenticated;

drop trigger if exists sync_topoloni_goat_ranked_profile on public.profiles;
create trigger sync_topoloni_goat_ranked_profile
after insert on public.profiles
for each row
execute function private.sync_topoloni_goat_ranked_profile();

create or replace function public.get_topoloni_goat_ranked_leaderboard()
returns table(
  place bigint,
  user_id uuid,
  username text,
  ranked_points integer,
  wins integer,
  losses integer,
  draws integer,
  matches_played integer,
  global_points integer,
  is_current_user boolean
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    pg_catalog.row_number() over (
      order by rp.ranked_points desc,
               coalesce(lb.total_points, 0) desc,
               p.username asc nulls last,
               p.id asc
    ) as place,
    p.id,
    coalesce(nullif(pg_catalog.btrim(p.username), ''), 'Topolone'),
    rp.ranked_points,
    rp.wins,
    rp.losses,
    rp.draws,
    rp.matches_played,
    coalesce(lb.total_points, 0)::integer,
    p.id = auth.uid()
  from public.topoloni_goat_ranked_players rp
  join public.profiles p on p.id = rp.user_id
  left join public.leaderboard lb on lb.user_id = rp.user_id
  where auth.uid() is not null
    and (
      public.topoloni_goat_ranked_enabled()
      or (
        public.can_use_topoloni_goat_testing()
        and exists (
          select 1
            from public.topoloni_goat_decks d
           where d.owner_user_id = rp.user_id
        )
      )
    )
  order by rp.ranked_points desc,
           coalesce(lb.total_points, 0) desc,
           p.username asc nulls last,
           p.id asc;
$function$;

revoke all on function public.get_topoloni_goat_ranked_leaderboard() from public, anon;
grant execute on function public.get_topoloni_goat_ranked_leaderboard() to authenticated;
