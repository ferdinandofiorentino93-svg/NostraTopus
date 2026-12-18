-- Restore the Indegna rarity at its previous 47.5% per eligible card draw.
-- The same pack can contain at most one Indegna: after the first one is drawn,
-- all remaining Indegna probability is reassigned to Non Dignitosa for that pack.

create or replace function public.draw_collectible_card_by_pull_rate(
  p_allow_forbidden boolean,
  p_allow_indegna boolean
)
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
  elsif v_roll < 0.550005 then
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
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate(boolean, boolean)
  from public, anon, authenticated;

-- Keep the legacy one-draw entry point, but route it through the restored odds.
create or replace function public.draw_collectible_card_by_pull_rate(
  p_allow_forbidden boolean
)
returns uuid
language sql
security definer
set search_path = ''
as $function$
  select public.draw_collectible_card_by_pull_rate(p_allow_forbidden, true);
$function$;

revoke all on function public.draw_collectible_card_by_pull_rate(boolean)
  from public, anon, authenticated;

-- Patch both the official pack and the legacy test-pack RPC without changing
-- their payment, limits, collection writes, or other existing rules.
do $migration$
declare
  v_definition text;
begin
  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_indegna_drawn') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_card_id uuid;',
      '  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;'
    );
    v_definition := pg_catalog.replace(
      v_definition,
      '    v_card_id := public.draw_collectible_card_by_pull_rate(true);',
      '    v_card_id := public.draw_collectible_card_by_pull_rate(true, not v_indegna_drawn);
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = ''indegna'' then
      v_indegna_drawn := true;
    end if;'
    );
    if pg_catalog.strpos(v_definition, 'public.draw_collectible_card_by_pull_rate(true, not v_indegna_drawn)') = 0 then
      raise exception 'Impossibile aggiornare il sorteggio della bustina ufficiale: schema inatteso.';
    end if;
    execute v_definition;
  end if;

  select pg_catalog.pg_get_functiondef(
    'public.open_collectible_pack_preview()'::pg_catalog.regprocedure
  ) into v_definition;

  if pg_catalog.strpos(v_definition, 'v_indegna_drawn') = 0 then
    v_definition := pg_catalog.replace(
      v_definition,
      '  v_card_id uuid;',
      '  v_card_id uuid;
  v_card_rarity text;
  v_indegna_drawn boolean := false;'
    );
    v_definition := pg_catalog.replace(
      v_definition,
      '    v_card_id := public.draw_collectible_card_by_pull_rate(false);',
      '    v_card_id := public.draw_collectible_card_by_pull_rate(false, not v_indegna_drawn);
    select c.rarity_key into v_card_rarity
    from public.collectible_cards c
    where c.id = v_card_id;
    if v_card_rarity = ''indegna'' then
      v_indegna_drawn := true;
    end if;'
    );
    if pg_catalog.strpos(v_definition, 'public.draw_collectible_card_by_pull_rate(false, not v_indegna_drawn)') = 0 then
      raise exception 'Impossibile aggiornare lo sbusto di prova: schema inatteso.';
    end if;
    execute v_definition;
  end if;
end;
$migration$;

comment on function public.draw_collectible_card_by_pull_rate(boolean, boolean) is
  'Draws a card using current rarity odds; p_allow_indegna=false transfers the 47.5% Indegna weight to Non Dignitosa after one Indegna has been drawn in the current pack.';
