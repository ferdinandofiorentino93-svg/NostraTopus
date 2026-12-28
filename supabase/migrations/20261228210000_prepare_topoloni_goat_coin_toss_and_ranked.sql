-- Topoloni Goat: hidden ranked infrastructure and fair pre-match coin toss.
-- All player-facing ranked entry points stay disabled until a later release.
alter table public.topoloni_goat_multiplayer_matches
  add column if not exists coin_toss_result text
    check (coin_toss_result is null or coin_toss_result in ('heads','tails')),
  add column if not exists first_player_user_id uuid references auth.users(id) on delete set null,
  add column if not exists winner_user_id uuid references auth.users(id) on delete set null,
  add column if not exists ranked_processed_at timestamptz,
  add column if not exists ranked_enabled boolean not null default false;

create table if not exists public.topoloni_goat_ranked_players (
  user_id uuid primary key references auth.users(id) on delete cascade,
  ranked_points integer not null default 1000 check (ranked_points >= 0),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  matches_played integer not null default 0 check (matches_played >= 0),
  updated_at timestamptz not null default pg_catalog.now()
);
create index if not exists topoloni_goat_ranked_players_order_idx
  on public.topoloni_goat_ranked_players(ranked_points desc, wins desc, matches_played asc, user_id);

create table if not exists private.topoloni_goat_ranked_results (
  match_id uuid primary key references public.topoloni_goat_multiplayer_matches(id) on delete restrict,
  winner_user_id uuid not null references auth.users(id) on delete restrict,
  loser_user_id uuid not null references auth.users(id) on delete restrict,
  winner_points_before integer not null,
  loser_points_before integer not null,
  points_transferred integer not null check (points_transferred >= 0),
  created_at timestamptz not null default pg_catalog.now(),
  constraint topoloni_goat_ranked_different_players check (winner_user_id <> loser_user_id)
);
alter table public.topoloni_goat_ranked_players enable row level security;
alter table private.topoloni_goat_ranked_results enable row level security;
revoke all on public.topoloni_goat_ranked_players from public, anon, authenticated;
revoke all on private.topoloni_goat_ranked_results from public, anon, authenticated;

create or replace function public.topoloni_goat_ranked_enabled()
returns boolean language sql stable set search_path = ''
as $function$
  select false;
$function$;
revoke all on function public.topoloni_goat_ranked_enabled() from public, anon, authenticated;

create or replace function public.record_topoloni_goat_ranked_result(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_winner uuid;
  v_loser uuid;
  v_winner_points integer;
  v_loser_points integer;
  v_points integer;
  v_winner_rank integer;
  v_loser_rank integer;
  v_global_tie_winner integer;
  v_global_tie_loser integer;
begin
  select * into v_match
  from public.topoloni_goat_multiplayer_matches
  where id = p_match_id
  for update;

  if not found or not v_match.ranked_enabled or v_match.status <> 'finished' or v_match.winner_user_id is null
     or v_match.host_user_id is null or v_match.guest_user_id is null
     or v_match.winner_user_id not in (v_match.host_user_id, v_match.guest_user_id) then
    raise exception 'La partita non ha un risultato ranked valido.';
  end if;

  if exists (select 1 from private.topoloni_goat_ranked_results r where r.match_id = p_match_id) then
    return jsonb_build_object('status', 'already_processed');
  end if;

  v_winner := v_match.winner_user_id;
  v_loser := case when v_winner = v_match.host_user_id then v_match.guest_user_id else v_match.host_user_id end;

  insert into public.topoloni_goat_ranked_players(user_id) values (v_winner) on conflict do nothing;
  insert into public.topoloni_goat_ranked_players(user_id) values (v_loser) on conflict do nothing;

  perform 1 from public.topoloni_goat_ranked_players
   where user_id in (v_winner, v_loser) order by user_id for update;

  select ranked_points into v_winner_points from public.topoloni_goat_ranked_players where user_id = v_winner;
  select ranked_points into v_loser_points from public.topoloni_goat_ranked_players where user_id = v_loser;

  -- Elo-like transfer: defeating a higher-rated opponent awards more.
  -- Rating gap scales the transfer, capped to prevent runaway swings.
  v_points := greatest(16, least(48, 24 + ((v_loser_points - v_winner_points) / 40)));

  insert into private.topoloni_goat_ranked_results(
    match_id, winner_user_id, loser_user_id,
    winner_points_before, loser_points_before, points_transferred
  ) values (p_match_id, v_winner, v_loser, v_winner_points, v_loser_points, v_points);

  update public.topoloni_goat_ranked_players
     set ranked_points = ranked_points + v_points,
         wins = wins + 1,
         matches_played = matches_played + 1,
         updated_at = pg_catalog.now()
   where user_id = v_winner;

  update public.topoloni_goat_ranked_players
     set ranked_points = greatest(0, ranked_points - v_points),
         losses = losses + 1,
         matches_played = matches_played + 1,
         updated_at = pg_catalog.now()
   where user_id = v_loser;

  update public.topoloni_goat_multiplayer_matches
     set ranked_processed_at = pg_catalog.now()
   where id = p_match_id;

  -- Exact ranking uses global NostraTopus points only as the final tie-breaker.
  select count(*)::integer + 1 into v_winner_rank
    from public.topoloni_goat_ranked_players p
    left join public.leaderboard l on l.user_id = p.user_id
   where p.ranked_points > (select ranked_points from public.topoloni_goat_ranked_players where user_id = v_winner)
      or (p.ranked_points = (select ranked_points from public.topoloni_goat_ranked_players where user_id = v_winner)
          and coalesce(l.total_points,0) > coalesce((select total_points from public.leaderboard where user_id = v_winner),0));
  select count(*)::integer + 1 into v_loser_rank
    from public.topoloni_goat_ranked_players p
    left join public.leaderboard l on l.user_id = p.user_id
   where p.ranked_points > (select ranked_points from public.topoloni_goat_ranked_players where user_id = v_loser)
      or (p.ranked_points = (select ranked_points from public.topoloni_goat_ranked_players where user_id = v_loser)
          and coalesce(l.total_points,0) > coalesce((select total_points from public.leaderboard where user_id = v_loser),0));

  return jsonb_build_object(
    'status', 'recorded',
    'winner_rank', v_winner_rank,
    'loser_rank', v_loser_rank,
    'points_transferred', v_points
  );
end;
$function$;
revoke all on function public.record_topoloni_goat_ranked_result(uuid) from public, anon, authenticated;

-- The Edge Function uses the service-role client for this private accounting call.
