-- Fixed six-tier Before The K.O. pull rates.
-- Indegna 75%, Non Dignitosa 20%, Dignitosa 4%, CMP 0.8%,
-- Profetica 0.19%, Omega 0.01%.
-- If a rarity has no uploaded card, that probability falls only to the
-- common fallback pool (Indegna / Non Dignitosa); it is never redistributed
-- into CMP or Profetica. Five independent draws and preview-only behavior remain.

create or replace function public.draw_collectible_card_by_pull_rate()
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
  if v_roll < 0.01 then
    v_selected_rarity := 'omega';
  elsif v_roll < 0.20 then
    v_selected_rarity := 'profetica';
  elsif v_roll < 1.00 then
    v_selected_rarity := 'cmp';
  elsif v_roll < 5.00 then
    v_selected_rarity := 'dignitosa';
  elsif v_roll < 25.00 then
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

  -- Missing rarity weights never inflate CMP or Profetica.
  -- All unavailable high/common tiers fall toward Indegna first,
  -- then Non Dignitosa. If Indegna itself is missing, use Non Dignitosa.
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

revoke all on function public.draw_collectible_card_by_pull_rate() from public, anon, authenticated;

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

  -- Keep the existing atomic three-pack trial limit. Admins remain unlimited.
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

  -- Five independent pulls, with duplicates allowed.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate();
    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  -- Test draws are never inserted into user_collectible_cards.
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

  -- The real personal collection remains locked until all 90 numbered cards
  -- have an uploaded image, exactly as before.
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
    raise exception 'La collezione personale si attiva soltanto quando tutte le 90 carte numerate sono caricate.';
  end if;

  -- Five independent pulls, using the same fixed odds as preview mode.
  for v_iteration in 1..5 loop
    v_card_id := public.draw_collectible_card_by_pull_rate();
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

revoke all on function public.open_collectible_pack_preview() from public, anon;
revoke all on function public.open_collectible_pack() from public, anon;
grant execute on function public.open_collectible_pack_preview() to authenticated;
grant execute on function public.open_collectible_pack() to authenticated;
