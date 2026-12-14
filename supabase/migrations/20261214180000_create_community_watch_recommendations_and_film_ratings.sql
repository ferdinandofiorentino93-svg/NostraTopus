create table public.community_recommendations (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  media_type text not null check (media_type in ('film','series')),
  title text not null check (length(btrim(title)) between 1 and 120),
  platform text not null default '' check (length(platform) <= 120),
  review text not null default '' check (length(review) <= 700),
  positive_votes integer not null default 0 check (positive_votes >= 0),
  negative_votes integer not null default 0 check (negative_votes >= 0),
  earned_points integer not null default 5 check (earned_points between 0 and 30),
  created_at timestamptz not null default now()
);

create index community_recommendations_created_at_idx
  on public.community_recommendations (created_at desc);
create index community_recommendations_creator_created_idx
  on public.community_recommendations (created_by, created_at desc);

create table public.community_recommendation_votes (
  recommendation_id uuid not null references public.community_recommendations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  appreciated boolean not null,
  created_at timestamptz not null default now(),
  primary key (recommendation_id, user_id)
);

create table public.community_films (
  id uuid primary key default gen_random_uuid(),
  normalized_title text not null unique,
  title text not null check (length(btrim(title)) between 1 and 160),
  created_by uuid not null references auth.users(id) on delete cascade,
  author_name text not null,
  created_at timestamptz not null default now()
);

create index community_films_created_at_idx
  on public.community_films (created_at desc);

create table public.community_film_ratings (
  id uuid primary key default gen_random_uuid(),
  film_id uuid not null references public.community_films(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rater_name text not null,
  rating smallint not null check (rating between 1 and 10),
  review text not null default '' check (length(review) <= 700),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (film_id, user_id)
);

create index community_film_ratings_film_idx
  on public.community_film_ratings (film_id);

alter table public.community_recommendations enable row level security;
alter table public.community_recommendation_votes enable row level security;
alter table public.community_films enable row level security;
alter table public.community_film_ratings enable row level security;

create policy community_recommendations_authenticated_read
  on public.community_recommendations for select to authenticated using (true);
create policy community_recommendation_votes_own_read
  on public.community_recommendation_votes for select to authenticated using (auth.uid() = user_id);
create policy community_films_authenticated_read
  on public.community_films for select to authenticated using (true);
create policy community_film_ratings_authenticated_read
  on public.community_film_ratings for select to authenticated using (true);

revoke all on public.community_recommendations from anon, authenticated;
revoke all on public.community_recommendation_votes from anon, authenticated;
revoke all on public.community_films from anon, authenticated;
revoke all on public.community_film_ratings from anon, authenticated;
grant select on public.community_recommendations, public.community_films, public.community_film_ratings to authenticated;
grant select (recommendation_id, appreciated) on public.community_recommendation_votes to authenticated;

alter table public.bet_transactions
  drop constraint bet_transactions_transaction_type_check;
alter table public.bet_transactions
  add constraint bet_transactions_transaction_type_check
  check (transaction_type = any (array[
    'welcome','wager','payout','refund','ability_purchase','dignita_refund',
    'wheel_reward','wheel_gift','challenge_game','challenge_reward','card_burn',
    'market_bid','market_bid_refund','market_sale','bingo_entry','bingo_prize',
    'bingo_refund','collectible_pack_purchase','admin_adjustment',
    'community_recommendation_reward'
  ]::text[]));

create or replace function public.create_community_recommendation(
  p_media_type text,
  p_title text,
  p_platform text default '',
  p_review text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_today date := (pg_catalog.now() at time zone 'Europe/Rome')::date;
  v_today_count integer;
  v_title text := btrim(coalesce(p_title, ''));
  v_platform text := btrim(coalesce(p_platform, ''));
  v_review text := btrim(coalesce(p_review, ''));
  v_author_name text;
  v_wallet_balance integer;
  v_recommendation_id uuid;
  v_ledger_rows integer;
  v_points_awarded integer := 5;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per pubblicare un consiglio.' using errcode = '42501';
  end if;
  if p_media_type not in ('film','series') then
    raise exception 'Seleziona un film o una serie.';
  end if;
  if length(v_title) < 1 or length(v_title) > 120 then
    raise exception 'Il titolo deve contenere da 1 a 120 caratteri.';
  end if;
  if length(v_platform) > 120 or length(v_review) > 700 then
    raise exception 'Piattaforma o recensione troppo lunghe.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('community-recommendation:' || v_user_id::text, 0)
  );

  select count(*)::integer into v_today_count
  from public.community_recommendations r
  where r.created_by = v_user_id
    and (r.created_at at time zone 'Europe/Rome')::date = v_today;

  if v_today_count >= 3 then
    raise exception 'Hai già pubblicato i 3 consigli disponibili per oggi. Torna domani!';
  end if;

  select coalesce(nullif(btrim(p.display_name), ''), p.username)
    into v_author_name
  from public.profiles p
  where p.id = v_user_id;
  if v_author_name is null then
    raise exception 'Profilo utente non trovato.';
  end if;

  update public.bet_wallets
  set balance = balance + 5, updated_at = pg_catalog.now()
  where user_id = v_user_id
  returning balance into v_wallet_balance;
  if not found then
    raise exception 'Portafoglio Aura non trovato.';
  end if;

  insert into public.community_recommendations (
    created_by, author_name, media_type, title, platform, review, earned_points
  ) values (
    v_user_id, v_author_name, p_media_type, v_title, v_platform, v_review, 5
  )
  returning id into v_recommendation_id;

  insert into public.bet_transactions(user_id, amount, transaction_type, note)
  values (
    v_user_id, 5, 'community_recommendation_reward',
    'Ricompensa iniziale per il consiglio: ' || v_title
  );
  get diagnostics v_ledger_rows = row_count;

  if v_ledger_rows = 0 then
    v_points_awarded := 0;
    update public.community_recommendations
    set earned_points = 0
    where id = v_recommendation_id;
  end if;

  select w.balance into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_user_id;

  return pg_catalog.jsonb_build_object(
    'recommendation_id', v_recommendation_id,
    'daily_count', v_today_count + 1,
    'daily_limit', 3,
    'points_awarded', v_points_awarded,
    'wallet_balance', v_wallet_balance
  );
end;
$function$;

create or replace function public.rate_community_recommendation(
  p_recommendation_id uuid,
  p_appreciated boolean
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_recommendation public.community_recommendations%rowtype;
  v_wallet_balance integer;
  v_points_earned integer;
  v_ledger_rows integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per votare.' using errcode = '42501';
  end if;
  if p_recommendation_id is null or p_appreciated is null then
    raise exception 'Voto non valido.';
  end if;

  select * into v_recommendation
  from public.community_recommendations
  where id = p_recommendation_id
  for update;
  if not found then
    raise exception 'Consiglio non trovato.';
  end if;
  if v_recommendation.created_by = v_user_id then
    raise exception 'Non puoi votare un tuo consiglio.';
  end if;
  if exists (
    select 1 from public.community_recommendation_votes v
    where v.recommendation_id = p_recommendation_id
      and v.user_id = v_user_id
  ) then
    raise exception 'Hai già espresso il tuo parere su questo consiglio.';
  end if;

  insert into public.community_recommendation_votes(
    recommendation_id, user_id, appreciated
  ) values (p_recommendation_id, v_user_id, p_appreciated);

  v_points_earned := v_recommendation.earned_points;
  if p_appreciated and v_points_earned < 30 then
    update public.bet_wallets
    set balance = balance + 1, updated_at = pg_catalog.now()
    where user_id = v_recommendation.created_by;
    if found then
      insert into public.bet_transactions(user_id, amount, transaction_type, note)
      values (
        v_recommendation.created_by, 1, 'community_recommendation_reward',
        'Apprezzamento ricevuto per il consiglio: ' || v_recommendation.title
      );
      get diagnostics v_ledger_rows = row_count;
      if v_ledger_rows > 0 then
        v_points_earned := v_points_earned + 1;
      end if;
    end if;
  end if;

  update public.community_recommendations
  set positive_votes = positive_votes + case when p_appreciated then 1 else 0 end,
      negative_votes = negative_votes + case when p_appreciated then 0 else 1 end,
      earned_points = v_points_earned
  where id = p_recommendation_id;

  select w.balance into v_wallet_balance
  from public.bet_wallets w where w.user_id = v_recommendation.created_by;

  return pg_catalog.jsonb_build_object(
    'recommendation_id', p_recommendation_id,
    'positive_votes', v_recommendation.positive_votes + case when p_appreciated then 1 else 0 end,
    'negative_votes', v_recommendation.negative_votes + case when p_appreciated then 0 else 1 end,
    'points_earned', v_points_earned,
    'wallet_balance', v_wallet_balance
  );
end;
$function$;

create or replace function public.submit_community_film_rating(
  p_title text,
  p_rating smallint,
  p_review text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_title text := btrim(coalesce(p_title, ''));
  v_normalized_title text;
  v_review text := btrim(coalesce(p_review, ''));
  v_author_name text;
  v_film_id uuid;
  v_is_new boolean := false;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per inserire una valutazione.' using errcode = '42501';
  end if;
  if length(v_title) < 1 or length(v_title) > 160 then
    raise exception 'Il titolo deve contenere da 1 a 160 caratteri.';
  end if;
  if p_rating is null or p_rating < 1 or p_rating > 10 then
    raise exception 'La valutazione deve essere compresa tra 1 e 10.';
  end if;
  if length(v_review) > 700 then
    raise exception 'La recensione non può superare 700 caratteri.';
  end if;

  v_normalized_title := pg_catalog.lower(
    pg_catalog.regexp_replace(v_title, '[[:space:]]+', ' ', 'g')
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('community-film:' || v_normalized_title, 0)
  );

  select coalesce(nullif(btrim(p.display_name), ''), p.username)
    into v_author_name
  from public.profiles p
  where p.id = v_user_id;
  if v_author_name is null then
    raise exception 'Profilo utente non trovato.';
  end if;

  select f.id into v_film_id
  from public.community_films f
  where f.normalized_title = v_normalized_title
  for update;

  if v_film_id is null then
    insert into public.community_films(
      normalized_title, title, created_by, author_name
    ) values (
      v_normalized_title, v_title, v_user_id, v_author_name
    )
    returning id into v_film_id;
    v_is_new := true;
  end if;

  insert into public.community_film_ratings(
    film_id, user_id, rater_name, rating, review
  ) values (
    v_film_id, v_user_id, v_author_name, p_rating, v_review
  )
  on conflict (film_id, user_id) do update
  set rater_name = excluded.rater_name,
      rating = excluded.rating,
      review = excluded.review,
      updated_at = pg_catalog.now();

  return pg_catalog.jsonb_build_object(
    'film_id', v_film_id,
    'created', v_is_new,
    'title', v_title,
    'rating', p_rating
  );
end;
$function$;

create or replace function public.get_my_community_film_ratings()
returns table (film_id uuid, rating smallint, review text)
language sql
stable
security definer
set search_path to 'pg_catalog', 'public'
as $function$
  select r.film_id, r.rating, r.review
  from public.community_film_ratings r
  where r.user_id = auth.uid();
$function$;

revoke all on function public.create_community_recommendation(text,text,text,text) from public, anon;
revoke all on function public.rate_community_recommendation(uuid,boolean) from public, anon;
revoke all on function public.submit_community_film_rating(text,smallint,text) from public, anon;
revoke all on function public.get_my_community_film_ratings() from public, anon;
grant execute on function public.create_community_recommendation(text,text,text,text) to authenticated;
grant execute on function public.rate_community_recommendation(uuid,boolean) to authenticated;
grant execute on function public.submit_community_film_rating(text,smallint,text) to authenticated;
grant execute on function public.get_my_community_film_ratings() to authenticated;
