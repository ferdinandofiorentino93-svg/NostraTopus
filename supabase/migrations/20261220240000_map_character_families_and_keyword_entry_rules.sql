
do $$
declare v_family_cards integer; v_commander_cards integer; v_excluded_cards integer;
begin
  select count(*) into v_family_cards from public.collectible_cards
  where public_number = any(array[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,40,43,44,45,46,47,55,57,59,60,61,62,63,65,67,68,69,70,71,72,73,74,75,76,77,81,82,83,84,85,86,87,88,90]::smallint[]);
  if v_family_cards <> 72 then raise exception 'Mappatura famiglie non applicata: attese 72 carte, trovate %.', v_family_cards; end if;
  select count(*) into v_commander_cards from public.collectible_cards where rarity_key='profetica' and public_number is null and storage_path like 'profetica/outnumbered-%';
  if v_commander_cards <> 10 then raise exception 'Attesi 10 Commander Profetici Outnumbered, trovati %.',v_commander_cards; end if;
  select count(*) into v_excluded_cards from public.collectible_cards where lower(name)=lower('Reiner che caga');
  if v_excluded_cards <> 1 then raise exception 'La carta esclusa Reiner che caga non è individuata univocamente.'; end if;
end $$;

alter table public.collectible_cards add column if not exists character_family text;

alter table public.collectible_cards drop constraint if exists collectible_cards_game_type_check;
alter table public.collectible_cards
  add constraint collectible_cards_game_type_check
  check (game_type is null or game_type in ('troop','spell','event','commander','excluded'));

update public.collectible_cards set character_family = null;

with family_map(public_number, character_family) as (
  values
    (1::smallint,'Ferdi'), (2,'Bera'), (3,'Ferdi'), (4,'Marchett'),
    (5,'Iaio'), (6,'Furiosa'), (7,'Enry'), (8,'Furiosa'), (9,'Kuma'),
    (10,'Samu'), (11,'Giorgia'), (12,'Josh'), (13,'Samu'), (14,'Josh'),
    (15,'Iaio'), (16,'Kuma'), (17,'Mary'), (18,'Criminal'), (19,'Vullo'),
    (20,'Enry'), (21,'Giorgia'), (22,'Josh'), (23,'Pit'), (24,'Chef'),
    (25,'Bisio'), (26,'Ste'), (27,'Mary'), (28,'Chef'), (29,'Ste'),
    (30,'Ste'), (31,'Ste'), (32,'Ivan'), (33,'Pit'), (34,'Giorgia'),
    (35,'Bisio'), (36,'Ivan'), (37,'Mary'), (38,'Criminal'), (40,'Ivan'),
    (43,'Samu'), (44,'Marchett'), (45,'Bisio'), (46,'Giorgia'), (47,'Josh'),
    (55,'Bisio'), (57,'Kuma'), (59,'Vullo'), (60,'Bera'), (61,'Ferdi'),
    (62,'Enry'), (63,'Samu'), (65,'Iaio'), (67,'Mary'), (68,'Chef'),
    (69,'Vullo'), (70,'Enry'), (71,'Criminal'), (72,'Bera'), (73,'Pit'),
    (74,'Marchett'), (75,'Kuma'), (76,'Chef'), (77,'Ivan'), (81,'Ferdi'),
    (82,'Furiosa'), (83,'Pit'), (84,'Marchett'), (85,'Iaio'), (86,'Bera'),
    (87,'Furiosa'), (88,'Criminal'), (90,'Vullo')
)
update public.collectible_cards c set character_family=m.character_family from family_map m where c.public_number=m.public_number;

update public.collectible_cards
set game_type='commander'
where rarity_key='profetica' and public_number is null and storage_path like 'profetica/outnumbered-%';

update public.collectible_cards set game_type='excluded', character_family=null
where lower(name)=lower('Reiner che caga');

alter table public.collectible_cards drop constraint if exists collectible_cards_character_family_check;
alter table public.collectible_cards add constraint collectible_cards_character_family_check
check (character_family is null or character_family in ('Josh','Iaio','Bisio','Furiosa','Mary','Ferdi','Bera','Kuma','Giorgia','Vullo','Criminal','Chef','Ste','Samu','Pit','Marchett','Enry','Ivan'));

drop function if exists public.get_topoloni_goat_owned_cards();
drop function if exists private.get_topoloni_goat_owned_cards();

create function private.get_topoloni_goat_owned_cards()
returns table(id uuid,name text,public_number smallint,rarity_key text,storage_path text,quantity integer,game_type text,aura_cost integer,omega integer,effect_id text,goat_effect_description text,commander_passive_effect_id text,commander_enter_effect_id text,character_family text)
language plpgsql security definer set search_path to ''
as $function$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Devi accedere per consultare le carte possedute.' using errcode='42501'; end if;
  return query
    select c.id,c.name,c.public_number,c.rarity_key,c.storage_path,u.quantity,c.game_type,c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,c.commander_passive_effect_id,c.commander_enter_effect_id,c.character_family
    from public.user_collectible_cards u join public.collectible_cards c on c.id=u.card_id
    where u.user_id=v_user_id and c.rarity_key<>'forbidden'
    order by c.public_number asc nulls last,c.name asc;
end;
$function$;

create function public.get_topoloni_goat_owned_cards()
returns table(id uuid,name text,public_number smallint,rarity_key text,storage_path text,quantity integer,game_type text,aura_cost integer,omega integer,effect_id text,goat_effect_description text,commander_passive_effect_id text,commander_enter_effect_id text,character_family text)
language sql stable set search_path to ''
as $function$ select * from private.get_topoloni_goat_owned_cards(); $function$;

revoke all on function public.get_topoloni_goat_owned_cards() from public,anon;
grant execute on function public.get_topoloni_goat_owned_cards() to authenticated,service_role;
revoke all on function private.get_topoloni_goat_owned_cards() from public,anon;
grant execute on function private.get_topoloni_goat_owned_cards() to authenticated,service_role;

create or replace function private.save_topoloni_goat_deck(p_name text,p_cards jsonb,p_deck_id uuid default null,p_commander_card_id uuid default null)
returns uuid language plpgsql security definer set search_path to ''
as $function$
declare
  v_user_id uuid:=auth.uid(); v_deck_id uuid; v_troops integer:=0; v_spells integer:=0; v_events integer:=0; v_total integer:=0; v_commander_owned integer:=0; v_commander_in_deck integer:=0;
begin
  if v_user_id is null then raise exception 'Devi accedere per salvare un mazzo.' using errcode='42501'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 then raise exception 'Il nome del mazzo deve contenere da 1 a 40 caratteri.'; end if;
  if p_cards is null or jsonb_typeof(p_cards)<>'array' then raise exception 'La composizione del mazzo non è valida.'; end if;
  if p_commander_card_id is null then raise exception 'Devi selezionare un Commander Profetica Outnumbered.'; end if;
  if exists(select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) where x.card_id is null or x.quantity is null or x.quantity<1) then raise exception 'Una carta del mazzo ha ID o quantità non validi.'; end if;
  if exists(select x.card_id from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) group by x.card_id having count(*)>1) then raise exception 'Una carta compare più volte nella composizione: raggruppa le copie in una sola voce.'; end if;
  if exists(
    select 1 from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer)
    left join public.collectible_cards c on c.id=x.card_id
    left join public.user_collectible_cards u on u.card_id=x.card_id and u.user_id=v_user_id
    where c.id is null or c.rarity_key='forbidden' or c.game_type not in ('troop','spell','event') or c.game_type is null or u.quantity is null or x.quantity>u.quantity
  ) then raise exception 'Puoi inserire soltanto Truppe, Spell o Eventi classificati e copie che possiedi nel tuo catalogo.'; end if;
  select
    coalesce(sum(x.quantity) filter(where c.game_type='troop'),0)::integer,
    coalesce(sum(x.quantity) filter(where c.game_type='spell'),0)::integer,
    coalesce(sum(x.quantity) filter(where c.game_type='event'),0)::integer,
    coalesce(sum(x.quantity),0)::integer
  into v_troops,v_spells,v_events,v_total
  from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) join public.collectible_cards c on c.id=x.card_id;
  if v_troops<>12 then raise exception 'Il mazzo deve contenere esattamente 12 Truppe; ne hai selezionate %.',v_troops; end if;
  if v_spells<>5 then raise exception 'Il mazzo deve contenere esattamente 5 Spell; ne hai selezionate %.',v_spells; end if;
  if v_events>3 then raise exception 'Puoi inserire al massimo 3 carte Evento.'; end if;
  if v_total<17 or v_total>20 then raise exception 'Il mazzo deve contenere da 17 a 20 carte.'; end if;
  select u.quantity into v_commander_owned from public.user_collectible_cards u join public.collectible_cards c on c.id=u.card_id where u.user_id=v_user_id and c.id=p_commander_card_id and c.game_type='commander';
  if not found or coalesce(v_commander_owned,0)<1 then raise exception 'Il Commander deve essere una Profetica Outnumbered posseduta.'; end if;
  select coalesce(x.quantity,0) into v_commander_in_deck from pg_catalog.jsonb_to_recordset(p_cards) as x(card_id uuid,quantity integer) where x.card_id=p_commander_card_id;
  v_commander_in_deck:=coalesce(v_commander_in_deck,0);
  if v_commander_in_deck+1>v_commander_owned then raise exception 'Devi riservare una copia per il Commander: non puoi usare nel mazzo l''ultima copia posseduta.'; end if;
  if p_deck_id is not null then
    update public.topoloni_goat_decks set name=btrim(p_name),cards=p_cards,commander_card_id=p_commander_card_id,card_count=v_total,updated_at=pg_catalog.now()
    where id=p_deck_id and owner_user_id=v_user_id returning id into v_deck_id;
    if v_deck_id is null then raise exception 'Mazzo non trovato o non appartenente al tuo account.'; end if;
  else
    insert into public.topoloni_goat_decks(owner_user_id,name,cards,commander_card_id,card_count) values(v_user_id,btrim(p_name),p_cards,p_commander_card_id,v_total) returning id into v_deck_id;
  end if;
  return v_deck_id;
end;
$function$;

revoke all on function private.save_topoloni_goat_deck(text,jsonb,uuid,uuid) from public,anon;
grant execute on function private.save_topoloni_goat_deck(text,jsonb,uuid,uuid) to authenticated,service_role;
