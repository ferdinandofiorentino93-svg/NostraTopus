-- Make all five cards in every pack independent weighted draws.
-- Weights are 70 / 27.25 / 2 / 0.75; unavailable rarities are
-- proportionally redistributed among rarities with at least one uploaded image.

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
  v_rarity_key text;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina di prova.'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles p where p.id = v_user_id) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.profiles p
    where p.id = v_user_id and p.role = 'admin'
  ) into v_is_admin;

  if not exists (
    select 1 from public.collectible_cards c
    where c.storage_path is not null
      and btrim(c.storage_path) <> ''
  ) then
    raise exception 'Per provare lo sbusto serve almeno una carta con immagine caricata.'
      using errcode = 'P0001';
  end if;

  -- Enforce the limit atomically. Admin users bypass the counter.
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

  -- Five independent pulls. Duplicates, including within the same pack, are allowed.
  for v_iteration in 1..5 loop
    select w.rarity_key
      into v_rarity_key
    from (
      values
        ('non-dignitosa'::text, 70.0::numeric),
        ('dignitosa'::text, 27.25::numeric),
        ('cmp'::text, 2.0::numeric),
        ('profetica'::text, 0.75::numeric)
    ) as w(rarity_key, weight)
    where exists (
      select 1 from public.collectible_cards c
      where c.rarity_key = w.rarity_key
        and c.storage_path is not null
        and btrim(c.storage_path) <> ''
    )
    order by -ln(1.0 - random()) / w.weight
    limit 1;

    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_rarity_key
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
    order by random()
    limit 1;

    if v_card_id is null then
      raise exception 'Non è stato possibile estrarre una carta dal catalogo.'
        using errcode = 'P0001';
    end if;

    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
    v_card_id := null;
    v_rarity_key := null;
  end loop;

  -- Preview draws are never inserted into user_collectible_cards.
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
  v_rarity_key text;
  v_iteration integer;
  v_pack jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per aprire una bustina.'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.profiles p where p.id = v_user_id) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  if (
    select count(*) from public.collectible_cards c
    where c.storage_path is not null and btrim(c.storage_path) <> ''
  ) <> 90
  or (
    select count(distinct c.public_number) from public.collectible_cards c
    where c.storage_path is not null and btrim(c.storage_path) <> ''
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

  -- Five independent pulls. Duplicates, including within the same pack, are allowed.
  for v_iteration in 1..5 loop
    select w.rarity_key
      into v_rarity_key
    from (
      values
        ('non-dignitosa'::text, 70.0::numeric),
        ('dignitosa'::text, 27.25::numeric),
        ('cmp'::text, 2.0::numeric),
        ('profetica'::text, 0.75::numeric)
    ) as w(rarity_key, weight)
    where exists (
      select 1 from public.collectible_cards c
      where c.rarity_key = w.rarity_key
        and c.storage_path is not null
        and btrim(c.storage_path) <> ''
    )
    order by -ln(1.0 - random()) / w.weight
    limit 1;

    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_rarity_key
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
    order by random()
    limit 1;

    if v_card_id is null then
      raise exception 'Non è stato possibile estrarre una carta dal catalogo.'
        using errcode = 'P0001';
    end if;

    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
    v_card_id := null;
    v_rarity_key := null;
  end loop;

  insert into public.user_collectible_cards (
    user_id, card_id, quantity, first_obtained_at, last_obtained_at
  )
  select v_user_id, d.card_id, count(*)::integer, now(), now()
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
