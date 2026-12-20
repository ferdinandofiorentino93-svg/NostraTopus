do $$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.collectible_cards
  where public_number = any(array[
    39,42,48,49,50,51,52,53,58,64,78,89
  ]::smallint[]);
  if v_count <> 12 then
    raise exception 'Attese 12 carte Evento nel catalogo, trovate %.', v_count;
  end if;
end $$;

alter table public.collectible_cards
  add column if not exists game_type text;

update public.collectible_cards
set game_type = case
  when public_number = any(array[
    39,42,48,49,50,51,52,53,58,64,78,89
  ]::smallint[]) then 'event'
  when rarity_key = 'omega' then 'spell'
  when rarity_key <> 'forbidden' then 'troop'
  else null
end;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.collectible_cards'::regclass
      and conname = 'collectible_cards_game_type_check'
  ) then
    alter table public.collectible_cards
      add constraint collectible_cards_game_type_check
      check (game_type is null or game_type in ('troop','spell','event'));
  end if;
end $$;

drop function if exists public.get_topoloni_goat_owned_cards();
drop function if exists private.get_topoloni_goat_owned_cards();

alter table public.collectible_cards
  drop column if exists is_alternative;

create function private.get_topoloni_goat_owned_cards()
returns table(
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text,
  quantity integer,
  game_type text,
  aura_cost integer,
  omega integer,
  effect_id text,
  goat_effect_description text,
  commander_passive_effect_id text,
  commander_enter_effect_id text
)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Devi accedere per consultare le carte possedute.'
      using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.public_number, c.rarity_key, c.storage_path,
           u.quantity, c.game_type, c.aura_cost, c.omega, c.effect_id,
           c.goat_effect_description, c.commander_passive_effect_id,
           c.commander_enter_effect_id
    from public.user_collectible_cards u
    join public.collectible_cards c on c.id = u.card_id
    where u.user_id = v_user_id and c.rarity_key <> 'forbidden'
    order by c.public_number asc nulls last, c.name asc;
end;
$function$;

create function public.get_topoloni_goat_owned_cards()
returns table(
  id uuid,
  name text,
  public_number smallint,
  rarity_key text,
  storage_path text,
  quantity integer,
  game_type text,
  aura_cost integer,
  omega integer,
  effect_id text,
  goat_effect_description text,
  commander_passive_effect_id text,
  commander_enter_effect_id text
)
language sql
stable
set search_path to ''
as $function$
  select * from private.get_topoloni_goat_owned_cards();
$function$;

revoke all on function public.get_topoloni_goat_owned_cards() from public, anon;
grant execute on function public.get_topoloni_goat_owned_cards() to authenticated, service_role;
revoke all on function private.get_topoloni_goat_owned_cards() from public, anon;
grant execute on function private.get_topoloni_goat_owned_cards() to authenticated, service_role;

create or replace function private.save_topoloni_goat_deck(
  p_name text,
  p_cards jsonb,
  p_deck_id uuid default null,
  p_commander_card_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_deck_id uuid;
  v_troops integer := 0;
  v_spells integer := 0;
  v_events integer := 0;
  v_total integer := 0;
  v_commander_owned integer := 0;
  v_commander_in_deck integer := 0;
begin
  if v_user_id is null then raise exception 'Devi accedere per salvare un mazzo.' using errcode = '42501'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 then raise exception 'Il nome del mazzo deve contenere da 1 a 40 caratteri.'; end if;
  if p_cards is null or jsonb_typeof(p_cards) <> 'array' then raise exception 'La composizione del mazzo non è valida.'; end if;
  if p_commander_card_id is null then raise exception 'Devi selezionare un Commander Profetica Outnumbered.'; end if;
  if exists (
    select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid, quantity integer)
    where x.card_id is null or x.quantity is null or x.quantity < 1
  ) then
    raise exception 'Una carta del mazzo ha ID o quantità non validi.';
  end if;
  if exists (
    select x.card_id from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid, quantity integer)
    group by x.card_id having count(*) > 1
  ) then
    raise exception 'Una carta compare più volte nella composizione: raggruppa le copie in una sola voce.';
  end if;
  if exists (
    select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid, quantity integer)
    left join public.collectible_cards c on c.id = x.card_id
    left join public.user_collectible_cards u on u.card_id = x.card_id and u.user_id = v_user_id
    where c.id is null or c.rarity_key = 'forbidden' or c.game_type is null
       or u.quantity is null or x.quantity > u.quantity
  ) then
    raise exception 'Puoi inserire soltanto carte classificate e copie che possiedi nel tuo catalogo.';
  end if;
  select
    coalesce(sum(x.quantity) filter (where c.game_type = 'troop'), 0)::integer,
    coalesce(sum(x.quantity) filter (where c.game_type = 'spell'), 0)::integer,
    coalesce(sum(x.quantity) filter (where c.game_type = 'event'), 0)::integer,
    coalesce(sum(x.quantity), 0)::integer
  into v_troops, v_spells, v_events, v_total
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid, quantity integer)
  join public.collectible_cards c on c.id = x.card_id;
  if v_troops <> 12 then raise exception 'Il mazzo deve contenere esattamente 12 Truppe; ne hai selezionate %.', v_troops; end if;
  if v_spells <> 5 then raise exception 'Il mazzo deve contenere esattamente 5 Spell; ne hai selezionate %.', v_spells; end if;
  if v_events > 3 then raise exception 'Puoi inserire al massimo 3 carte Evento.'; end if;
  if v_total < 17 or v_total > 20 then raise exception 'Il mazzo deve contenere da 17 a 20 carte.'; end if;

  select u.quantity into v_commander_owned
  from public.user_collectible_cards u
  join public.collectible_cards c on c.id = u.card_id
  where u.user_id = v_user_id and c.id = p_commander_card_id
    and c.rarity_key = 'profetica' and c.public_number is null;
  if not found or coalesce(v_commander_owned, 0) < 1 then
    raise exception 'Il Commander deve essere una Profetica Outnumbered posseduta.';
  end if;

  select coalesce(x.quantity, 0) into v_commander_in_deck
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid, quantity integer)
  where x.card_id = p_commander_card_id;
  v_commander_in_deck := coalesce(v_commander_in_deck, 0);
  if v_commander_in_deck + 1 > v_commander_owned then
    raise exception 'Devi riservare una copia per il Commander: non puoi usare nel mazzo l''ultima copia posseduta.';
  end if;

  if p_deck_id is not null then
    update public.topoloni_goat_decks
    set name = btrim(p_name), cards = p_cards, commander_card_id = p_commander_card_id,
        card_count = v_total, updated_at = pg_catalog.now()
    where id = p_deck_id and owner_user_id = v_user_id
    returning id into v_deck_id;
    if v_deck_id is null then raise exception 'Mazzo non trovato o non appartenente al tuo account.'; end if;
  else
    insert into public.topoloni_goat_decks(owner_user_id, name, cards, commander_card_id, card_count)
    values (v_user_id, btrim(p_name), p_cards, p_commander_card_id, v_total)
    returning id into v_deck_id;
  end if;
  return v_deck_id;
end;
$function$;

revoke all on function private.save_topoloni_goat_deck(text,jsonb,uuid,uuid) from public, anon;
grant execute on function private.save_topoloni_goat_deck(text,jsonb,uuid,uuid) to authenticated, service_role;
