alter table public.collectible_cards
  add column if not exists aura_cost integer,
  add column if not exists omega integer,
  add column if not exists effect_id text,
  add column if not exists goat_effect_description text,
  add column if not exists commander_passive_effect_id text,
  add column if not exists commander_enter_effect_id text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='collectible_cards_aura_cost_nonnegative' and conrelid='public.collectible_cards'::regclass) then
    alter table public.collectible_cards add constraint collectible_cards_aura_cost_nonnegative check (aura_cost is null or aura_cost >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname='collectible_cards_omega_nonnegative' and conrelid='public.collectible_cards'::regclass) then
    alter table public.collectible_cards add constraint collectible_cards_omega_nonnegative check (omega is null or omega >= 0);
  end if;
end $$;

create table if not exists public.topoloni_goat_decks (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  cards jsonb not null default '[]'::jsonb check (jsonb_typeof(cards)='array'),
  commander_card_id uuid not null references public.collectible_cards(id),
  card_count integer not null check (card_count between 17 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists topoloni_goat_decks_owner_updated_idx on public.topoloni_goat_decks(owner_user_id,updated_at desc);
alter table public.topoloni_goat_decks enable row level security;
revoke all on public.topoloni_goat_decks from public,anon,authenticated;
grant select on public.topoloni_goat_decks to authenticated;
drop policy if exists "Players can read their own Topoloni Goat decks" on public.topoloni_goat_decks;
create policy "Players can read their own Topoloni Goat decks" on public.topoloni_goat_decks
  for select to authenticated using ((select auth.uid())=owner_user_id);

create or replace function public.get_topoloni_goat_owned_cards()
returns table(id uuid,name text,public_number smallint,rarity_key text,storage_path text,quantity integer,is_alternative boolean,aura_cost integer,omega integer,effect_id text,goat_effect_description text,commander_passive_effect_id text,commander_enter_effect_id text)
language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid();
begin
  if v_user_id is null then raise exception 'Devi accedere per consultare le carte possedute.' using errcode='42501'; end if;
  return query
    select c.id,c.name,c.public_number,c.rarity_key,c.storage_path,u.quantity,c.is_alternative,c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,c.commander_passive_effect_id,c.commander_enter_effect_id
    from public.user_collectible_cards u
    join public.collectible_cards c on c.id=u.card_id
    where u.user_id=v_user_id and c.rarity_key<>'forbidden'
    order by c.public_number asc nulls last,c.name asc;
end;
$function$;
revoke all on function public.get_topoloni_goat_owned_cards() from public,anon,authenticated;
grant execute on function public.get_topoloni_goat_owned_cards() to authenticated;

create or replace function public.save_topoloni_goat_deck(p_name text,p_cards jsonb,p_deck_id uuid default null,p_commander_card_id uuid default null)
returns uuid language plpgsql security definer set search_path=''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_deck_id uuid; v_troops integer:=0; v_spells integer:=0; v_events integer:=0; v_total integer:=0;
  v_commander_owned integer:=0; v_commander_in_deck integer:=0;
begin
  if v_user_id is null then raise exception 'Devi accedere per salvare un mazzo.' using errcode='42501'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 then raise exception 'Il nome del mazzo deve contenere da 1 a 40 caratteri.'; end if;
  if p_cards is null or jsonb_typeof(p_cards)<>'array' then raise exception 'La composizione del mazzo non è valida.'; end if;
  if p_commander_card_id is null then raise exception 'Devi selezionare un Commander Profetica Outnumbered.'; end if;
  if exists(select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) where x.card_id is null or x.quantity is null or x.quantity<1) then
    raise exception 'Una carta del mazzo ha ID o quantità non validi.';
  end if;
  if exists(select x.card_id from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) group by x.card_id having count(*)>1) then
    raise exception 'Una carta compare più volte nella composizione: raggruppa le copie in una sola voce.';
  end if;
  if exists(
    select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
    left join public.collectible_cards c on c.id=x.card_id
    left join public.user_collectible_cards u on u.card_id=x.card_id and u.user_id=v_user_id
    where c.id is null or c.rarity_key='forbidden' or u.quantity is null or x.quantity>u.quantity
  ) then raise exception 'Puoi inserire soltanto carte ammesse e copie che possiedi nel tuo catalogo.'; end if;
  select
    coalesce(sum(x.quantity) filter(where c.is_alternative),0)::integer,
    coalesce(sum(x.quantity) filter(where not c.is_alternative and c.rarity_key ilike '%omega%'),0)::integer,
    coalesce(sum(x.quantity) filter(where not c.is_alternative and c.rarity_key not ilike '%omega%' and c.rarity_key<>'forbidden'),0)::integer,
    coalesce(sum(x.quantity),0)::integer
  into v_events,v_spells,v_troops,v_total
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
  join public.collectible_cards c on c.id=x.card_id;
  if v_troops<>12 then raise exception 'Il mazzo deve contenere esattamente 12 Truppe; ne hai selezionate %.',v_troops; end if;
  if v_spells<>5 then raise exception 'Il mazzo deve contenere esattamente 5 Spell Omega; ne hai selezionate %.',v_spells; end if;
  if v_events>3 then raise exception 'Puoi inserire al massimo 3 carte Evento Alternative.'; end if;
  if v_total<17 or v_total>20 then raise exception 'Il mazzo deve contenere da 17 a 20 carte.'; end if;
  select u.quantity into v_commander_owned
  from public.user_collectible_cards u join public.collectible_cards c on c.id=u.card_id
  where u.user_id=v_user_id and c.id=p_commander_card_id and c.rarity_key='profetica' and c.public_number is null;
  if not found or coalesce(v_commander_owned,0)<1 then raise exception 'Il Commander deve essere una Profetica Outnumbered posseduta.'; end if;
  select coalesce(x.quantity,0) into v_commander_in_deck
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) where x.card_id=p_commander_card_id;
  v_commander_in_deck:=coalesce(v_commander_in_deck,0);
  if v_commander_in_deck+1>v_commander_owned then raise exception 'Devi riservare una copia per il Commander: non puoi usare nel mazzo l''ultima copia posseduta.'; end if;
  if p_deck_id is not null then
    update public.topoloni_goat_decks set name=btrim(p_name),cards=p_cards,commander_card_id=p_commander_card_id,card_count=v_total,updated_at=pg_catalog.now()
    where id=p_deck_id and owner_user_id=v_user_id returning id into v_deck_id;
    if v_deck_id is null then raise exception 'Mazzo non trovato o non appartenente al tuo account.'; end if;
  else
    insert into public.topoloni_goat_decks(owner_user_id,name,cards,commander_card_id,card_count)
    values(v_user_id,btrim(p_name),p_cards,p_commander_card_id,v_total) returning id into v_deck_id;
  end if;
  return v_deck_id;
end;
$function$;
revoke all on function public.save_topoloni_goat_deck(text,jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function public.save_topoloni_goat_deck(text,jsonb,uuid,uuid) to authenticated;

create or replace function public.delete_topoloni_goat_deck(p_deck_id uuid)
returns boolean language plpgsql security definer set search_path=''
as $function$
declare v_user_id uuid:=auth.uid(); v_deleted integer;
begin
  if v_user_id is null then raise exception 'Devi accedere per eliminare un mazzo.' using errcode='42501'; end if;
  delete from public.topoloni_goat_decks where id=p_deck_id and owner_user_id=v_user_id;
  get diagnostics v_deleted=row_count;
  return v_deleted=1;
end;
$function$;
revoke all on function public.delete_topoloni_goat_deck(uuid) from public,anon,authenticated;
grant execute on function public.delete_topoloni_goat_deck(uuid) to authenticated;
