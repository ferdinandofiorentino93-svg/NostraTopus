-- Normalize Goat Ranked to a zero-point opening state and include every NostraTopus profile at public launch.
alter table public.topoloni_goat_ranked_players
  alter column ranked_points set default 0;

update public.topoloni_goat_ranked_players
   set ranked_points = 0,
       updated_at = pg_catalog.now()
 where ranked_points <> 0;

-- Ensure every currently registered profile has a ranked row, without requiring
-- a Goat deck or a previous match. New profiles are included by the leaderboard
-- query itself as soon as the public ranked gate is opened.
insert into public.topoloni_goat_ranked_players(user_id)
select p.id
  from public.profiles p
on conflict (user_id) do nothing;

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
      order by coalesce(rp.ranked_points, 0) desc,
               coalesce(lb.total_points, 0) desc,
               p.username asc nulls last,
               p.id asc
    ) as place,
    p.id,
    coalesce(nullif(pg_catalog.btrim(p.username), ''), 'Topolone'),
    coalesce(rp.ranked_points, 0)::integer,
    coalesce(rp.wins, 0)::integer,
    coalesce(rp.losses, 0)::integer,
    coalesce(rp.draws, 0)::integer,
    coalesce(rp.matches_played, 0)::integer,
    coalesce(lb.total_points, 0)::integer,
    p.id = auth.uid()
  from public.profiles p
  left join public.topoloni_goat_ranked_players rp on rp.user_id = p.id
  left join public.leaderboard lb on lb.user_id = p.id
  where auth.uid() is not null
    and (
      public.topoloni_goat_ranked_enabled()
      or (
        public.can_use_topoloni_goat_testing()
        and exists (
          select 1
            from public.topoloni_goat_decks d
           where d.owner_user_id = p.id
        )
      )
    )
  order by coalesce(rp.ranked_points, 0) desc,
           coalesce(lb.total_points, 0) desc,
           p.username asc nulls last,
           p.id asc;
$function$;
revoke all on function public.get_topoloni_goat_ranked_leaderboard() from public, anon;
grant execute on function public.get_topoloni_goat_ranked_leaderboard() to authenticated;

create or replace function public.record_topoloni_goat_ranked_result(p_match_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_match public.topoloni_goat_multiplayer_matches%rowtype;
  v_winner uuid;
  v_loser uuid;
  v_loser_rank integer;
  v_points integer;
begin
  select * into v_match
  from public.topoloni_goat_multiplayer_matches
  where id = p_match_id
  for update;

  if not found or not v_match.ranked_enabled or v_match.status <> 'finished'
     or v_match.host_user_id is null or v_match.guest_user_id is null then
    raise exception 'La partita non ha un risultato ranked valido.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:topoloni-goat-ranked-ladder', 0)
  );

  if exists (select 1 from private.topoloni_goat_ranked_results r where r.match_id = p_match_id) then
    return jsonb_build_object('status', 'already_processed');
  end if;

  v_winner := v_match.winner_user_id;
  if v_winner is null then
    insert into private.topoloni_goat_ranked_results(match_id, is_draw)
    values (p_match_id, true);

    insert into public.topoloni_goat_ranked_players(user_id)
    values (v_match.host_user_id), (v_match.guest_user_id)
    on conflict do nothing;

    update public.topoloni_goat_ranked_players
       set draws = draws + 1,
           matches_played = matches_played + 1,
           updated_at = pg_catalog.now()
     where user_id in (v_match.host_user_id, v_match.guest_user_id);
  else
    if v_winner not in (v_match.host_user_id, v_match.guest_user_id) then
      raise exception 'Vincitore partita non valido.';
    end if;
    v_loser := case
      when v_winner = v_match.host_user_id then v_match.guest_user_id
      else v_match.host_user_id
    end;

    insert into public.topoloni_goat_ranked_players(user_id)
    values (v_winner), (v_loser)
    on conflict do nothing;

    perform 1
      from public.topoloni_goat_ranked_players
     where user_id in (v_winner, v_loser)
     order by user_id
     for update;

    -- Rank the loser against every registered NostraTopus profile.
    -- Goat points are primary; the global NostraTopus score breaks ties.
    select ranked.ranked_place into v_loser_rank
    from (
      select p.id as user_id,
        pg_catalog.row_number() over (
          order by coalesce(rp.ranked_points, 0) desc,
                   coalesce(lb.total_points, 0) desc,
                   p.username asc nulls last,
                   p.id asc
        )::integer as ranked_place
      from public.profiles p
      left join public.topoloni_goat_ranked_players rp on rp.user_id = p.id
      left join public.leaderboard lb on lb.user_id = p.id
    ) ranked
    where ranked.user_id = v_loser;

    -- Beat rank #1: +50. Lower places yield fewer points, down to +5.
    v_points := greatest(5, least(50, 51 - coalesce(v_loser_rank, 50)));

    insert into private.topoloni_goat_ranked_results(
      match_id, winner_user_id, loser_user_id, points_transferred, is_draw
    )
    values (p_match_id, v_winner, v_loser, v_points, false);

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
  end if;

  update public.topoloni_goat_multiplayer_matches
     set ranked_processed_at = pg_catalog.now()
   where id = p_match_id;

  return jsonb_build_object(
    'status', 'recorded',
    'points_transferred', coalesce(v_points, 0),
    'defeated_player_rank', v_loser_rank
  );
end;
$function$;
revoke all on function public.record_topoloni_goat_ranked_result(uuid) from public, anon, authenticated;
