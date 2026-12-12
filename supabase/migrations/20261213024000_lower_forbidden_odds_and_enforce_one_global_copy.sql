-- Set Forbidden to 0.000005% and enforce one global successful pull.
-- Odds are expressed as percentage points on random() * 100.
-- Test openings deliberately cannot consume or reveal the unique Forbidden card.

create table if not exists public.collectible_forbidden_claim (
  singleton boolean primary key default true check (singleton),
  card_id uuid not null unique references public.collectible_cards(id) on delete restrict,
  claimed_by uuid not null references public.profiles(id) on delete restrict,
  claimed_at timestamptz not null default now()
);

alter table public.collectible_forbidden_claim enable row level security;
revoke all on table public.collectible_forbidden_claim from public, anon, authenticated;

-- Preserve a previously assigned Forbidden, if one existed before this rule.
insert into public.collectible_forbidden_claim (singleton, card_id, claimed_by, claimed_at)
select true, c.id, u.user_id, u.first_obtained_at
from public.user_collectible_cards u
join public.collectible_cards c on c.id = u.card_id
where c.public_number = 91 and c.rarity_key = 'forbidden'
order by u.first_obtained_at asc
limit 1
on conflict (singleton) do nothing;

create or replace function public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
begin
  if v_roll < 0.000005 then
    if p_allow_forbidden and auth.uid() is not null then
      -- A transaction-level lock serializes the exceedingly rare candidate pull
      -- across all players, including simultaneous pack openings.
      perform pg_catalog.pg_advisory_xact_lock(913202612, 91);

      if not exists (
        select 1 from public.collectible_forbidden_claim claim
      ) then
        select c.id
          into v_card_id
        from public.collectible_cards c
        where c.public_number = 91
          and c.rarity_key = 'forbidden'
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;

        if v_card_id is not null then
          insert into public.collectible_forbidden_claim (
            singleton, card_id, claimed_by, claimed_at
          )
          values (true, v_card_id, auth.uid(), pg_catalog.now())
          on conflict (singleton) do nothing;

          if found then
            return v_card_id;
          end if;
        end if;
      end if;
    end if;

    -- The unique card is already claimed, or the draw is only a test:
    -- move this tiny probability mass to the commonest tier.
    v_selected_rarity := 'indegna';
  elsif v_roll < 0.250005 then
    v_selected_rarity := 'omega';
  elsif v_roll < 0.750005 then
    v_selected_rarity := 'profetica';
  elsif v_roll < 6.125005 then
    v_selected_rarity := 'cmp';
  elsif v_roll < 22.750005 then
    v_selected_rarity := 'dignitosa';
  elsif v_roll < 52.500005 then
    v_selected_rarity := 'non-dignitosa';
  else
    v_selected_rarity := 'indegna';
  end if;

  select c.id
    into v_card_id
  from public.collectible_cards c
  where c.rarity_key = v_selected_rarity
    and c.storage_path is not null
    and pg_catalog.btrim(c.storage_path) <> ''
  order by pg_catalog.random()
  limit 1;

  if v_card_id is not null then
    return v_card_id;
  end if;

  if v_selected_rarity = 'indegna' then
    v_fallback_rarities := array['non-dignitosa']::text[];
  else
    v_fallback_rarities := array['indegna', 'non-dignitosa']::text[];
  end if;

  foreach v_fallback_rarity in array v_fallback_rarities loop
    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_fallback_rarity
      and c.storage_path is not null
      and pg_catalog.btrim(c.storage_path) <> ''
    order by pg_catalog.random()
    limit 1;

    if v_card_id is not null then
      return v_card_id;
    end if;
  end loop;

  raise exception 'Per aprire una bustina serve almeno una carta Indegna o Non Dignitosa con immagine caricata.'
    using errcode = 'P0001';
end;
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate(boolean)
  from public, anon, authenticated;

-- Keep the restricted no-argument helper compatible with any older internal caller.
create or replace function public.draw_collectible_card_by_pull_rate()
returns uuid
language sql
security definer
set search_path = ''
as $function$
  select public.draw_collectible_card_by_pull_rate(true);
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate()
  from public, anon, authenticated;

-- Official openings can claim the unique Forbidden once, globally.
create or replace function public.open_collectible_pack()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  -- Keep real ownership locked until every standard card from 1 to 90
  -- has an uploaded image. Forbidden #91 is deliberately outside this gate.
  if (
    select count(*) from public.collectible_cards c
    where c.public_number between 1 and 90
      and c.storage_path is not null and btrim(c.storage_path) <> ''
  ) <> 90
  or (
    select count(distinct c.public_number) from public.collectible_cards c
    where c.public_number between 1 and 90
      and c.storage_path is not null and btrim(c.storage_path) <> ''
  ) <> 90
  or exists (
    select 1 from generate_series(1,90) n
    where not exists (
      select 1 from public.collectible_cards c
      where c.public_number = n
        and c.storage_path is not null
        and btrim(c.storage_path) <> ''
    )
  ) then
    raise exception 'La collezione personale si attiva soltanto quando tutte le 90 carte standard sono caricate.';
  end if;

  -- Five independent official pulls. The claim row prevents a second winner,
  -- including another pull later in this same five-card pack.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(true);
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  insert into public.user_collectible_cards (
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  select
    v_user_id,
    d.card_id,
    count(*)::integer,
    now(),
    now()
  from unnest(v_drawn_ids) as d(card_id)
  group by d.card_id
  on conflict (user_id, card_id)
  do update set
    quantity = public.user_collectible_cards.quantity + excluded.quantity,
    last_obtained_at = now();

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path
      )
      order by d.ordinality
    ),
    '[]'::jsonb
  )
  into v_pack
  from unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
  join public.collectible_cards c on c.id = d.card_id;

  return v_pack;
end;
$function$;

-- Trial openings keep the same rarity ratios but cannot consume Forbidden.
create or replace function public.open_collectible_pack_preview()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean;
  v_used integer := 0;
  v_remaining integer;
  v_drawn_ids uuid[] := array[]::uuid[];
  v_card_id uuid;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina di prova.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  if not exists (
    select 1 from public.collectible_cards c
    where c.rarity_key in ('indegna', 'non-dignitosa')
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
  ) then
    raise exception 'Per provare lo sbusto serve almeno una carta Indegna o Non Dignitosa con immagine.'
      using errcode = 'P0001';
  end if;

  -- Preserve the existing atomic three-pack test cap; admins remain unlimited.
  if not v_is_admin then
    insert into public.collectible_pack_test_usage (user_id, openings, updated_at)
    values (v_user_id, 1, now())
    on conflict (user_id) do update
      set openings = public.collectible_pack_test_usage.openings + 1,
          updated_at = now()
      where public.collectible_pack_test_usage.openings < 3
    returning openings into v_used;

    if not found then
      select coalesce(u.openings, 0)
        into v_used
      from public.collectible_pack_test_usage u
      where u.user_id = v_user_id;
      raise exception 'Hai esaurito le 3 sbustate di prova disponibili.'
        using errcode = 'P0001';
    end if;

    v_remaining := greatest(0, 3 - v_used);
  end if;

  -- Test draws never generate or claim the one-of-one Forbidden.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate(false);
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'public_number', c.public_number,
        'rarity_key', c.rarity_key,
        'storage_path', c.storage_path
      )
      order by d.ordinality
    ),
    '[]'::jsonb
  )
  into v_pack
  from unnest(v_drawn_ids) with ordinality as d(card_id, ordinality)
  join public.collectible_cards c on c.id = d.card_id;

  return jsonb_build_object(
    'cards', v_pack,
    'is_admin', v_is_admin,
    'limit', 3,
    'used', case when v_is_admin then 0 else v_used end,
    'remaining', case when v_is_admin then null else v_remaining end,
    'test_mode', true
  );
end;
$function$;

revoke all on function public.open_collectible_pack() from public, anon;
grant execute on function public.open_collectible_pack() to authenticated;
revoke all on function public.open_collectible_pack_preview() from public, anon;
grant execute on function public.open_collectible_pack_preview() to authenticated;
