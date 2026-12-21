create or replace function public.get_topoloni_goat_commander_details()
returns table(
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text,
  game_type text,
  aura_cost integer,
  omega integer,
  effect_id text,
  goat_effect_description text,
  commander_passive_effect_id text,
  commander_enter_effect_id text,
  character_family text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_count integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per consultare i Commander.' using errcode = '42501';
  end if;
  if not private.nostratopus_access_allowed() then
    raise exception 'NostraTopus è in manutenzione.' using errcode = '42501';
  end if;

  select count(*) into v_count
  from public.collectible_cards c
  where c.game_type = 'commander'
    and c.rarity_key = 'profetica'
    and c.storage_path is not null;

  if v_count <> 10 then
    raise exception 'Galleria Commander non valida: attesi 10 Commander, trovati %.', v_count;
  end if;

  return query
    select c.id,c.name,c.public_number,c.rarity_key,c.storage_path,c.game_type,
      c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,
      c.commander_passive_effect_id,c.commander_enter_effect_id,c.character_family
    from public.collectible_cards c
    where c.game_type = 'commander'
      and c.rarity_key = 'profetica'
      and c.storage_path is not null
    order by c.name asc;
end;
$function$;

revoke all on function public.get_topoloni_goat_commander_details() from public, anon;
grant execute on function public.get_topoloni_goat_commander_details() to authenticated;
