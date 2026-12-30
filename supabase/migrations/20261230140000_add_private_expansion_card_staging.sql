-- Private staging catalogue for the second collectible expansion.
-- Nothing in this schema is exposed to normal players or used by the current pack draw.

create table if not exists public.collectible_expansions (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  display_name text not null,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint collectible_expansions_slug_format_check
    check (slug ~ '^[a-z0-9-]+$')
);

create table if not exists public.collectible_expansion_cards (
  id uuid primary key default gen_random_uuid(),
  expansion_id uuid not null references public.collectible_expansions(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 100),
  internal_id text not null unique check (length(btrim(internal_id)) between 1 and 32),
  public_number smallint,
  rarity_key text not null check (rarity_key in (
    'non-dignitosa','dignitosa','cmp','profetica','indegna','omega','special'
  )),
  storage_path text not null,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint collectible_expansion_cards_number_range_check
    check (public_number is null or public_number between 1 and 90),
  constraint collectible_expansion_cards_q4_path_check
    check (storage_path like 'game-q4/expansions/%')
);

create unique index if not exists collectible_expansion_cards_expansion_number_uidx
  on public.collectible_expansion_cards (expansion_id, public_number)
  where public_number is not null;

create index if not exists collectible_expansion_cards_expansion_sort_idx
  on public.collectible_expansion_cards (expansion_id, public_number, created_at);

alter table public.collectible_expansions enable row level security;
alter table public.collectible_expansion_cards enable row level security;

drop policy if exists "Admins can view collectible expansions"
  on public.collectible_expansions;
create policy "Admins can view collectible expansions"
  on public.collectible_expansions
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists "Admins can view collectible expansion cards"
  on public.collectible_expansion_cards;
create policy "Admins can view collectible expansion cards"
  on public.collectible_expansion_cards
  for select to authenticated
  using ((select public.is_admin()));

revoke all on table public.collectible_expansions from public, anon, authenticated;
revoke all on table public.collectible_expansion_cards from public, anon, authenticated;
grant select on table public.collectible_expansions to authenticated;
grant select on table public.collectible_expansion_cards to authenticated;

insert into public.collectible_expansions (slug, display_name, is_published)
values ('le-pazze-avventure', 'Le Pazze Avventure', false)
on conflict (slug) do nothing;

create or replace function public.save_collectible_expansion_card(
  p_card_id uuid,
  p_expansion_id uuid,
  p_internal_id text,
  p_name text,
  p_public_number smallint,
  p_rarity_key text,
  p_storage_path text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_card_id uuid;
  v_slug text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Solo gli amministratori possono gestire le carte delle espansioni.'
      using errcode = '42501';
  end if;

  if p_internal_id is null
     or pg_catalog.length(pg_catalog.btrim(p_internal_id)) = 0
     or pg_catalog.length(pg_catalog.btrim(p_internal_id)) > 32 then
    raise exception 'Codice identificativo interno non valido.'
      using errcode = '22023';
  end if;
  if p_name is null
     or pg_catalog.length(pg_catalog.btrim(p_name)) = 0
     or pg_catalog.length(pg_catalog.btrim(p_name)) > 100 then
    raise exception 'Nome della carta non valido.'
      using errcode = '22023';
  end if;
  if p_rarity_key is null or p_rarity_key not in (
    'non-dignitosa','dignitosa','cmp','profetica','indegna','omega','special'
  ) then
    raise exception 'Rarità non valida per questa espansione.'
      using errcode = '22023';
  end if;
  if p_public_number is not null and (p_public_number < 1 or p_public_number > 90) then
    raise exception 'I numeri dell''espansione vanno da 1 a 90. Le outnumbered non hanno numero.'
      using errcode = '22023';
  end if;
  if p_storage_path is null or pg_catalog.left(p_storage_path, 8) <> 'game-q4/' then
    raise exception 'La carta deve essere caricata direttamente in formato Q4.'
      using errcode = '22023';
  end if;

  select e.slug
    into v_slug
  from public.collectible_expansions e
  where e.id = p_expansion_id
    and e.is_published = false
  for update;

  if not found then
    raise exception 'Espansione non trovata o già pubblicata.'
      using errcode = 'P0002';
  end if;

  if pg_catalog.left(p_storage_path, pg_catalog.length('game-q4/expansions/' || v_slug || '/'))
     <> 'game-q4/expansions/' || v_slug || '/' then
    raise exception 'Il percorso immagine non appartiene a questa espansione.'
      using errcode = '22023';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'collectible-cards'
      and o.name = p_storage_path
  ) then
    raise exception 'L''immagine Q4 non è presente nello spazio di archiviazione.'
      using errcode = '22023';
  end if;

  if p_card_id is null then
    insert into public.collectible_expansion_cards (
      expansion_id, name, internal_id, public_number, rarity_key, storage_path, created_by, updated_at
    )
    values (
      p_expansion_id, pg_catalog.btrim(p_name), pg_catalog.btrim(p_internal_id),
      p_public_number, p_rarity_key, p_storage_path, auth.uid(), pg_catalog.now()
    )
    returning id into v_card_id;
  else
    update public.collectible_expansion_cards
    set name = pg_catalog.btrim(p_name),
        internal_id = pg_catalog.btrim(p_internal_id),
        public_number = p_public_number,
        rarity_key = p_rarity_key,
        storage_path = p_storage_path,
        updated_at = pg_catalog.now()
    where id = p_card_id
      and expansion_id = p_expansion_id
    returning id into v_card_id;

    if v_card_id is null then
      raise exception 'Carta di espansione non trovata.'
        using errcode = 'P0002';
    end if;
  end if;

  return v_card_id;
end;
$function$;

revoke all on function public.save_collectible_expansion_card(uuid, uuid, text, text, smallint, text, text)
  from public, anon, authenticated;
grant execute on function public.save_collectible_expansion_card(uuid, uuid, text, text, smallint, text, text)
  to authenticated;

create or replace function public.delete_collectible_expansion_card(p_card_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_storage_path text;
begin
  if auth.uid() is null or not public.is_admin() then
    raise exception 'Solo gli amministratori possono eliminare le carte delle espansioni.'
      using errcode = '42501';
  end if;

  select c.storage_path
    into v_storage_path
  from public.collectible_expansion_cards c
  join public.collectible_expansions e on e.id = c.expansion_id
  where c.id = p_card_id
    and e.is_published = false
  for update of c;

  if not found then
    raise exception 'Carta non trovata o appartenente a un''espansione pubblicata.'
      using errcode = 'P0002';
  end if;

  delete from public.collectible_expansion_cards
  where id = p_card_id;

  return v_storage_path;
end;
$function$;

revoke all on function public.delete_collectible_expansion_card(uuid)
  from public, anon, authenticated;
grant execute on function public.delete_collectible_expansion_card(uuid)
  to authenticated;
