-- Bind every encrypted card-key release to the exact server-side pack draw.
-- The app never submits card IDs: only the server-generated receipt ID.
create table if not exists public.nostratopus_pack_open_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete restrict,
  card_count smallint not null check (card_count = 5),
  created_at timestamptz not null default now()
);

create index if not exists nostratopus_pack_open_receipts_user_time_idx
  on public.nostratopus_pack_open_receipts(user_id, created_at desc);

create table if not exists public.nostratopus_pack_open_cards (
  receipt_id uuid not null references public.nostratopus_pack_open_receipts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete restrict,
  card_id uuid not null references public.collectible_cards(id) on delete restrict,
  slot smallint not null check (slot between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (receipt_id, slot)
);

create index if not exists nostratopus_pack_open_cards_user_receipt_idx
  on public.nostratopus_pack_open_cards(user_id, receipt_id);

create table if not exists public.nostratopus_pack_unlock_tokens (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  receipt_id uuid not null references public.nostratopus_pack_open_receipts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.nostratopus_encrypted_card_packs(id) on delete restrict,
  card_id uuid not null references public.collectible_cards(id) on delete restrict,
  slot smallint not null check (slot between 1 and 5),
  expires_at timestamptz not null,
  redeemed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (receipt_id, slot)
);

create index if not exists nostratopus_pack_unlock_tokens_user_expiry_idx
  on public.nostratopus_pack_unlock_tokens(user_id, expires_at);

alter table public.nostratopus_pack_open_receipts enable row level security;
alter table public.nostratopus_pack_open_cards enable row level security;
alter table public.nostratopus_pack_unlock_tokens enable row level security;

revoke all on table public.nostratopus_pack_open_receipts from public, anon, authenticated;
revoke all on table public.nostratopus_pack_open_cards from public, anon, authenticated;
revoke all on table public.nostratopus_pack_unlock_tokens from public, anon, authenticated;

grant all on table public.nostratopus_pack_open_receipts to service_role;
grant all on table public.nostratopus_pack_open_cards to service_role;
grant all on table public.nostratopus_pack_unlock_tokens to service_role;

-- Called only from the SECURITY DEFINER pack-opening implementations.
create or replace function private.create_collectible_pack_unlock_receipt(
  p_user_id uuid,
  p_cards jsonb
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_receipt_id uuid := pg_catalog.gen_random_uuid();
  v_pack_id uuid;
begin
  if p_user_id is null or p_user_id is distinct from auth.uid() then
    raise exception 'Ricevuta bustina non valida.'
      using errcode = '42501';
  end if;

  if pg_catalog.jsonb_typeof(p_cards) <> 'array'
     or pg_catalog.jsonb_array_length(p_cards) <> 5 then
    raise exception 'Lo sbusto deve contenere esattamente cinque carte.'
      using errcode = '22023';
  end if;

  select p.id
    into v_pack_id
  from public.nostratopus_encrypted_card_packs p
  where p.is_active = true
  order by p.created_at desc
  limit 1;

  if v_pack_id is null then
    raise exception 'Archivio cifrato delle carte non disponibile.'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_cards) as item(card)
    where not exists (
      select 1
      from public.nostratopus_encrypted_card_image_keys k
      where k.pack_id = v_pack_id
        and k.card_id = (item.card ->> 'id')::uuid
    )
  ) then
    raise exception 'Una carta estratta non ha una chiave cifrata disponibile. Nessuna bustina è stata completata.'
      using errcode = 'P0001';
  end if;

  insert into public.nostratopus_pack_open_receipts (
    id, user_id, pack_id, card_count
  )
  values (v_receipt_id, p_user_id, v_pack_id, 5);

  insert into public.nostratopus_pack_open_cards (
    receipt_id, user_id, pack_id, card_id, slot
  )
  select
    v_receipt_id,
    p_user_id,
    v_pack_id,
    (item.card ->> 'id')::uuid,
    item.ordinality::smallint
  from pg_catalog.jsonb_array_elements(p_cards)
    with ordinality as item(card, ordinality);

  return v_receipt_id;
end;
$function$;

revoke all on function private.create_collectible_pack_unlock_receipt(uuid, jsonb)
  from public, anon, authenticated, service_role;

-- Standard/free/paid pack draw: preserve its exact pull-rate implementation
-- and append only a receipt generated from the five cards it already selected.
do $migration$
declare
  v_def text;
  v_anchor text;
  v_replacement text;
begin
  v_def := pg_catalog.pg_get_functiondef('private.nt_api_secdef_impl_18532()'::regprocedure);

  v_anchor := '  v_pack jsonb;';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate standard pack JSON declaration; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor,
    v_anchor || E'\n  v_pack_open_id uuid;'
  );

  v_anchor :=
    '  perform private.record_collectible_pack_open(v_user_id);' || E'\n\n' ||
    '  return pg_catalog.jsonb_build_object(';
  v_replacement :=
    '  perform private.record_collectible_pack_open(v_user_id);' || E'\n' ||
    '  v_pack_open_id := private.create_collectible_pack_unlock_receipt(v_user_id, v_pack);' || E'\n\n' ||
    '  return pg_catalog.jsonb_build_object(';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate standard pack receipt insertion point; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);

  v_anchor := '    ''cards'', v_pack,';
  v_replacement := v_anchor || E'\n    ''pack_open_id'', v_pack_open_id,';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate standard pack return payload; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);
  execute v_def;

  -- Bonus packs (Soffocotto/CMP+) use their own existing rarity pools. If the
  -- standard draw did not already create a receipt, record the exact bonus draw.
  v_def := pg_catalog.pg_get_functiondef('private.nt_api_secdef_impl_21008()'::regprocedure);

  v_anchor := '  v_pack_result jsonb;';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate pack wrapper JSON declaration; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor,
    v_anchor || E'\n  v_pack_open_id uuid;'
  );

  v_anchor := '  select coalesce(array_agg(distinct drawn.id), array[]::uuid[])';
  v_replacement :=
    '  if nullif(v_pack_result ->> ''pack_open_id'', '''') is null then' || E'\n' ||
    '    v_pack_open_id := private.create_collectible_pack_unlock_receipt(' ||
    'v_user_id, coalesce(v_pack_result -> ''cards'', ''[]''::jsonb));' || E'\n' ||
    '    v_pack_result := v_pack_result || pg_catalog.jsonb_build_object(' ||
    '''pack_open_id'', v_pack_open_id);' || E'\n' ||
    '  end if;' || E'\n\n' ||
    v_anchor;
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate bonus pack receipt insertion point; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);
  execute v_def;
end;
$migration$;
