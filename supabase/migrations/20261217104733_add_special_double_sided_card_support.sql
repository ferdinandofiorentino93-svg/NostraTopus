-- Support double-sided artwork for Special collectible cards only.
-- This migration is already applied in the linked NostraTopus Supabase project.

alter table public.collectible_cards
  add column if not exists storage_back_path text;

alter table public.collectible_cards
  drop constraint if exists collectible_cards_special_back_path_check;

alter table public.collectible_cards
  add constraint collectible_cards_special_back_path_check
  check (
    (
      rarity_key = 'special'
      and storage_back_path is not null
      and length(btrim(storage_back_path)) > 0
    )
    or (
      rarity_key <> 'special'
      and storage_back_path is null
    )
  );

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

  if p_rarity_key = 'special'
     and (p_storage_back_path is null or length(btrim(p_storage_back_path)) = 0) then
    raise exception 'Le carte Special richiedono un''immagine per il fronte e una per il retro.'
      using errcode = '22023';
  end if;

  if p_rarity_key <> 'special' and p_storage_back_path is not null then
    raise exception 'Solo le carte Special possono avere un''immagine del retro.'
      using errcode = '22023';
  end if;

  v_card_id := public.save_collectible_card(
    p_card_id,
    p_internal_id,
    p_name,
    p_public_number,
    p_rarity_key,
    p_storage_path
  );

  update public.collectible_cards
  set storage_back_path = p_storage_back_path,
      updated_at = now()
  where id = v_card_id;

  return v_card_id;
end;
$function$;
