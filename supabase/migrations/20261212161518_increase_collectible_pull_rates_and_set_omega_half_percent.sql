-- Increase the six-tier Before The K.O. pull rates.
-- Indegna 50%, Non Dignitosa 28.5%, Dignitosa 15%, CMP 5%,
-- Profetica 1%, Omega 0.5%.
-- Five independent draws and common-tier fallback behavior remain unchanged.

create or replace function public.draw_collectible_card_by_pull_rate()
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
begin
  if v_roll < 0.5 then
    v_selected_rarity := 'omega';
  elsif v_roll < 1.5 then
    v_selected_rarity := 'profetica';
  elsif v_roll < 6.5 then
    v_selected_rarity := 'cmp';
  elsif v_roll < 21.5 then
    v_selected_rarity := 'dignitosa';
  elsif v_roll < 50.0 then
    v_selected_rarity := 'non-dignitosa';
  else
    v_selected_rarity := 'indegna';
  end if;

  select c.id
    into v_card_id
  from public.collectible_cards c
  where c.rarity_key = v_selected_rarity
    and c.storage_path is not null
    and pg_catalog.btrim(c.storage_path) <> ''
  order by pg_catalog.random()
  limit 1;

  if v_card_id is not null then
    return v_card_id;
  end if;

  -- Missing rarity weights never inflate Dignitosa, CMP, Profetica or Omega.
  -- Unavailable tiers fall back to Indegna first, then Non Dignitosa.
  if v_selected_rarity = 'indegna' then
    v_fallback_rarities := array['non-dignitosa']::text[];
  else
    v_fallback_rarities := array['indegna', 'non-dignitosa']::text[];
  end if;

  foreach v_fallback_rarity in array v_fallback_rarities loop
    select c.id
      into v_card_id
    from public.collectible_cards c
    where c.rarity_key = v_fallback_rarity
      and c.storage_path is not null
      and pg_catalog.btrim(c.storage_path) <> ''
    order by pg_catalog.random()
    limit 1;

    if v_card_id is not null then
      return v_card_id;
    end if;
  end loop;

  raise exception 'Per aprire una bustina serve almeno una carta Indegna o Non Dignitosa con immagine caricata.'
    using errcode = 'P0001';
end;
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate()
  from public, anon, authenticated;
