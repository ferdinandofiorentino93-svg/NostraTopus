-- Fix the Special card save path: persist both images atomically so the
-- collectible_cards_special_back_path_check constraint is satisfied.
-- The previous seven-argument overload called the six-argument function
-- (which inserted a Special row with a NULL back path) and only afterwards
-- tried to update storage_back_path. The CHECK constraint rejected the
-- initial INSERT before the UPDATE could run.

create or replace function public.save_collectible_card(
  p_card_id uuid,
  p_internal_id text,
  p_name text,
  p_public_number smallint,
  p_rarity_key text,
  p_storage_path text,
  p_storage_back_path text
)
returns uuid
language plpgsql
set search_path to 'public', 'pg_temp'
as $function$
declare
  v_card_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Solo gli amministratori possono gestire il catalogo.'
      using errcode = '42501';
  end if;

  if p_internal_id is null
     or length(trim(p_internal_id)) = 0
     or length(trim(p_internal_id)) > 32 then
    raise exception 'Codice identificativo non valido.'
      using errcode = '22023';
  end if;

  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'Nome della carta obbligatorio.'
      using errcode = '22023';
  end if;

  if p_rarity_key is null
     or p_rarity_key not in (
       'non-dignitosa',
       'dignitosa',
       'cmp',
       'profetica',
       'indegna',
       'omega',
       'forbidden',
       'special'
     ) then
    raise exception 'Tipologia di carta non valida.'
      using errcode = '22023';
  end if;

  if (p_rarity_key in ('indegna', 'special') and p_public_number is not null)
     or (p_rarity_key = 'forbidden' and p_public_number is distinct from 91)
     or (
       p_rarity_key not in ('indegna', 'special', 'forbidden')
       and (
         p_public_number is null
         or p_public_number < 1
         or p_public_number > 90
       )
     ) then
    raise exception 'Special e Indegna non hanno numero; Forbidden è riservata al numero 91; le altre tipologie usano i numeri da 1 a 90.'
      using errcode = '22023';
  end if;

  if p_rarity_key = 'special'
     and (
       p_storage_back_path is null
       or length(btrim(p_storage_back_path)) = 0
     ) then
    raise exception 'Le carte Special richiedono un''immagine per il fronte e una per il retro.'
      using errcode = '22023';
  end if;

  if p_rarity_key <> 'special' and p_storage_back_path is not null then
    raise exception 'Solo le carte Special possono avere un''immagine del retro.'
      using errcode = '22023';
  end if;

  if p_card_id is null then
    insert into public.collectible_cards (
      name,
      public_number,
      rarity_key,
      storage_path,
      storage_back_path,
      created_by,
      updated_at
    )
    values (
      trim(p_name),
      p_public_number,
      p_rarity_key,
      p_storage_path,
      p_storage_back_path,
      auth.uid(),
      now()
    )
    returning id into v_card_id;
  else
    update public.collectible_cards
    set name = trim(p_name),
        public_number = p_public_number,
        rarity_key = p_rarity_key,
        storage_path = p_storage_path,
        storage_back_path = p_storage_back_path,
        updated_at = now()
    where id = p_card_id
    returning id into v_card_id;

    if v_card_id is null then
      raise exception 'Carta non trovata.'
        using errcode = 'P0002';
    end if;
  end if;

  insert into public.collectible_card_private_ids(card_id, internal_id, updated_at)
  values (v_card_id, trim(p_internal_id), now())
  on conflict (card_id)
  do update set
    internal_id = excluded.internal_id,
    updated_at = now();

  return v_card_id;
end;
$function$;
