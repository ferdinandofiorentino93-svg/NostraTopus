-- Correct the Q4 storage prefix check in the expansion-card save RPC.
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

