-- Include Special cards in the authenticated personal outnumbered catalogue.
-- Names and private image paths remain visible only to players who own each card.
create or replace function public.get_collectible_outnumbered_catalog()
returns table (
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    c.id,
    case
      when c.rarity_key = 'special' and not exists (
        select 1
        from public.user_collectible_cards own
        where own.user_id = auth.uid()
          and own.card_id = c.id
          and own.quantity > 0
      )
      then null::text
      else c.name
    end as name,
    c.public_number,
    c.rarity_key,
    case
      when exists (
        select 1
        from public.user_collectible_cards own
        where own.user_id = auth.uid()
          and own.card_id = c.id
          and own.quantity > 0
      )
      then c.storage_path
      else null::text
    end as storage_path
  from public.collectible_cards c
  where auth.uid() is not null
    and c.public_number is null
    and c.rarity_key in ('profetica', 'omega', 'special')
  order by
    case c.rarity_key
      when 'profetica' then 1
      when 'omega' then 2
      else 3
    end,
    c.name;
$function$;

revoke all on function public.get_collectible_outnumbered_catalog()
  from public, anon;
grant execute on function public.get_collectible_outnumbered_catalog()
  to authenticated;
