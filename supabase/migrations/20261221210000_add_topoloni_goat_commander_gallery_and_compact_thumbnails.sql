-- Arcade commander gallery plus narrowly scoped read access for compact TCG thumbnails.
create or replace function public.get_topoloni_goat_commander_gallery()
returns table (
  id uuid,
  name text,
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
  where c.game_type = 'commander'
    and c.rarity_key = 'profetica'
    and c.storage_path is not null;

  if v_count <> 10 then
    raise exception 'Galleria Commander non valida: attesi 10 Commander Profetici Outnumbered, trovati %.', v_count;
  end if;

  return query
    select c.id, c.name, c.storage_path
    from public.collectible_cards c
    where c.game_type = 'commander'
      and c.rarity_key = 'profetica'
      and c.storage_path is not null
    order by c.name asc;
end;
$function$;

revoke all on function public.get_topoloni_goat_commander_gallery() from public, anon;
grant execute on function public.get_topoloni_goat_commander_gallery() to authenticated;

drop policy if exists "Signed-in users can read compact Topoloni Goat thumbnails"
  on storage.objects;

create policy "Signed-in users can read compact Topoloni Goat thumbnails"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'goat-thumbs'
  and (
    (select public.is_admin())
    or exists (
      select 1
      from public.collectible_cards c
      where ('goat-thumbs/' || c.storage_path) = storage.objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
          or exists (
            select 1
            from public.user_collectible_cards own
            where own.card_id = c.id
              and own.user_id = (select auth.uid())
              and own.quantity > 0
          )
        )
    )
  )
);
