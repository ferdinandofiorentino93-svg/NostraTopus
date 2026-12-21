-- Espone in modo controllato le sole miniature Profetiche usate dalla selezione personaggi di Topoloni Goat.
create or replace function public.get_topoloni_goat_character_gallery()
returns table (
  character_family text,
  name text,
  public_number smallint,
  storage_path text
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
    raise exception 'Devi accedere.' using errcode = '42501';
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
    select c.character_family, c.name, c.public_number, c.storage_path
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

revoke all on function public.get_topoloni_goat_character_gallery() from public, anon;
grant execute on function public.get_topoloni_goat_character_gallery() to authenticated;
