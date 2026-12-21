create or replace function public.get_topoloni_goat_character_details()
returns table(
  character_family text,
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
  commander_enter_effect_id text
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
    raise exception 'Devi accedere per consultare i personaggi.' using errcode = '42501';
  end if;
  if not private.nostratopus_access_allowed() then
    raise exception 'NostraTopus è in manutenzione.' using errcode = '42501';
  end if;

  select count(*) into v_count
  from public.collectible_cards c
  where c.game_type = 'troop'
    and c.rarity_key = 'profetica'
    and c.character_family is not null;

  if v_count <> 18 then
    raise exception 'Galleria personaggi non valida: attese 18 Profetiche, trovate %.', v_count;
  end if;

  return query
    select c.character_family,c.id,c.name,c.public_number,c.rarity_key,c.storage_path,
      c.game_type,c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,
      c.commander_passive_effect_id,c.commander_enter_effect_id
    from public.collectible_cards c
    where c.game_type = 'troop'
      and c.rarity_key = 'profetica'
      and c.character_family is not null
    order by array_position(
      array['Josh','Iaio','Bisio','Furiosa','Mary','Ferdi','Bera','Kuma','Giorgia','Vullo','Criminal','Chef','Ste','Samu','Pit','Marchett','Enry','Ivan']::text[],
      c.character_family
    );
end;
$function$;

revoke all on function public.get_topoloni_goat_character_details() from public, anon;
grant execute on function public.get_topoloni_goat_character_details() to authenticated;
