-- Give the admin catalogue an isolated, guarded read path.
-- Do not broaden direct table access: ordinary users continue to use public catalog queries.

create or replace function public.get_admin_collectible_cards()
returns table (
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text,
  storage_back_path text,
  created_at timestamptz,
  updated_at timestamptz,
  internal_id text
)
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
  ) then
    raise exception 'Solo gli amministratori possono visualizzare il catalogo completo.'
      using errcode = '42501';
  end if;

  return query
  select
    c.id,
    c.name,
    c.public_number,
    c.rarity_key,
    c.storage_path,
    c.storage_back_path,
    c.created_at,
    c.updated_at,
    coalesce(p.internal_id, '')::text
  from public.collectible_cards c
  left join public.collectible_card_private_ids p
    on p.card_id = c.id
  order by c.public_number asc nulls last, c.created_at asc;
end;
$function$;

revoke all on function public.get_admin_collectible_cards() from public;
revoke all on function public.get_admin_collectible_cards() from anon;
grant execute on function public.get_admin_collectible_cards() to authenticated;
