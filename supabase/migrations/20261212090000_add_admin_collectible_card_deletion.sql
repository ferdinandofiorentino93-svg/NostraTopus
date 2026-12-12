-- Allow admins to remove an unassigned collectible card so its public number can be reused.
-- Existing player inventories are protected: assigned cards must be edited in place.

create or replace function public.delete_collectible_card(p_card_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_user_id uuid := auth.uid();
  v_storage_path text;
begin
  if v_user_id is null or not exists (
    select 1
    from public.profiles p
    where p.id = v_user_id
      and p.role = 'admin'
  ) then
    raise exception 'Solo gli amministratori possono eliminare carte dal catalogo.'
      using errcode = '42501';
  end if;

  -- Lock the card row so a pack cannot assign it while it is being removed.
  select c.storage_path
    into v_storage_path
  from public.collectible_cards c
  where c.id = p_card_id
  for update;

  if not found then
    raise exception 'Carta non trovata.'
      using errcode = 'P0002';
  end if;

  if exists (
    select 1
    from public.user_collectible_cards u
    where u.card_id = p_card_id
  ) then
    raise exception 'Questa carta è già presente in uno o più album personali. Per sostituirla, aprila in modifica e carica la nuova illustrazione.'
      using errcode = 'P0001';
  end if;

  delete from public.collectible_cards
  where id = p_card_id;

  -- The private M-code record is removed by its ON DELETE CASCADE relation.
  return v_storage_path;
end;
$function$;

revoke all on function public.delete_collectible_card(uuid)
  from public, anon, authenticated;
grant execute on function public.delete_collectible_card(uuid)
  to authenticated;
