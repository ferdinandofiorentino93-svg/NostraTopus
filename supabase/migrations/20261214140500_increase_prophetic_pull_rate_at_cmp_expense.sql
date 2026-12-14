CREATE OR REPLACE FUNCTION public.draw_collectible_card_by_pull_rate(p_allow_forbidden boolean, p_allow_indegna boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_roll numeric := pg_catalog.random() * 100.0;
  v_selected_rarity text;
  v_fallback_rarity text;
  v_fallback_rarities text[];
  v_card_id uuid;
begin
  if v_roll < 0.000005 then
    if p_allow_forbidden and auth.uid() is not null then
      perform pg_catalog.pg_advisory_xact_lock(913202612, 91);

      if not exists (
        select 1 from public.collectible_forbidden_claim claim
      ) then
        select c.id
          into v_card_id
        from public.collectible_cards c
        where c.public_number = 91
          and c.rarity_key = 'forbidden'
          and c.storage_path is not null
          and pg_catalog.btrim(c.storage_path) <> ''
        order by pg_catalog.random()
        limit 1;

        if v_card_id is not null then
          insert into public.collectible_forbidden_claim (
            singleton, card_id, claimed_by, claimed_at
          )
          values (true, v_card_id, auth.uid(), pg_catalog.now())
          on conflict (singleton) do nothing;

          if found then
            return v_card_id;
          end if;
        end if;
      end if;
    end if;

    v_selected_rarity := 'non-dignitosa';
  elsif v_roll < 0.050005 then
    v_selected_rarity := 'omega';
  elsif v_roll < 1.550005 then
    v_selected_rarity := 'profetica';
  elsif v_roll < 5.925005 then
    v_selected_rarity := 'cmp';
  elsif v_roll < 22.550005 then
    v_selected_rarity := 'dignitosa';
  elsif v_roll < 52.5 then
    v_selected_rarity := 'non-dignitosa';
  elsif p_allow_indegna then
    v_selected_rarity := 'indegna';
  else
    v_selected_rarity := 'non-dignitosa';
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

  if v_selected_rarity = 'indegna' then
    v_fallback_rarities := array['non-dignitosa']::text[];
  elsif v_selected_rarity = 'non-dignitosa' then
    v_fallback_rarities := array['dignitosa', 'cmp', 'profetica', 'omega']::text[];
  else
    v_fallback_rarities := array['non-dignitosa', 'dignitosa', 'cmp', 'profetica', 'omega']::text[];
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

  raise exception 'Per aprire una bustina serve almeno una carta con illustrazione caricata.'
    using errcode = 'P0001';
end;
$function$

