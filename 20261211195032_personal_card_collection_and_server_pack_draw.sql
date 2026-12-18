-- Personal card inventory and server-authoritative Before The K.O. pack draws.
-- Two guaranteed Non Dignitose, one guaranteed Dignitosa-or-higher,
-- plus two weighted draws using the updated pull rates.

create table if not exists public.user_collectible_cards (
  user_id uuid not null references public.profiles(id) on delete cascade,
  card_id uuid not null references public.collectible_cards(id) on delete cascade,
  quantity integer not null default 1 check (quantity >= 1),
  first_obtained_at timestamptz not null default now(),
  last_obtained_at timestamptz not null default now(),
  primary key (user_id, card_id)
);

create index if not exists user_collectible_cards_card_id_idx
  on public.user_collectible_cards (card_id);

alter table public.user_collectible_cards enable row level security;

drop policy if exists "Players can view their own collectible cards" on public.user_collectible_cards;
create policy "Players can view their own collectible cards"
  on public.user_collectible_cards
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke all on table public.user_collectible_cards from public, anon, authenticated;
grant select on table public.user_collectible_cards to authenticated;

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

  if not exists (
    select 1 from public.profiles p where p.id = v_user_id
  ) then
    raise exception 'Profilo giocatore non trovato.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.collectible_cards c
    where c.rarity_key = 'non-dignitosa'
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
  ) then
    raise exception 'Per aprire una bustina serve almeno una carta Non Dignitosa con immagine.';
  end if;

  if not exists (
    select 1
    from public.collectible_cards c
    where c.rarity_key in ('dignitosa', 'cmp', 'profetica')
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
  ) then
    raise exception 'Per garantire una carta premium, carica almeno una carta Dignitosa, CMP o Profetica con immagine.';
  end if;

  -- Two guaranteed Non Dignitose.
  for v_iteration in 1..2 loop
    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = 'non-dignitosa'
      and c.storage_path is not null
      and btrim(c.storage_path) <> ''
    order by random()
    limit 1;

    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  -- One guaranteed premium card. Premium weights are normalized over
  -- the rarities that currently have at least one uploaded image.
  select w.rarity_key
    into v_rarity_key
  from (
    values
      ('dignitosa'::text, 26.25::numeric),
      ('cmp'::text, 3.0::numeric),
      ('profetica'::text, 0.75::numeric)
  ) as w(rarity_key, weight)
  where exists (
    select 1
    from public.collectible_cards c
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

  v_drawn_ids := array_append(v_drawn_ids, v_card_id);

  -- Two independent draws at 70 / 26.25 / 3 / 0.75.
  -- If a rarity has no uploaded card, its weight is redistributed
  -- proportionally across the remaining available rarities.
  for v_iteration in 1..2 loop
    select w.rarity_key
      into v_rarity_key
    from (
      values
        ('non-dignitosa'::text, 70.0::numeric),
        ('dignitosa'::text, 26.25::numeric),
        ('cmp'::text, 3.0::numeric),
        ('profetica'::text, 0.75::numeric)
    ) as w(rarity_key, weight)
    where exists (
      select 1
      from public.collectible_cards c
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

    v_drawn_ids := array_append(v_drawn_ids, v_card_id);
  end loop;

  -- Credit every drawn copy to the signed-in player's personal album.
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

  -- Return the exact cards in reveal order.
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

revoke all on function public.open_collectible_pack() from public, anon;
grant execute on function public.open_collectible_pack() to authenticated;
