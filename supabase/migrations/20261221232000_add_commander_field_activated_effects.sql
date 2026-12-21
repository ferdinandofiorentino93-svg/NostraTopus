alter table public.collectible_cards
  add column if not exists commander_field_activated_effect_id text;

update public.collectible_cards
set commander_enter_effect_id = null,
    commander_field_activated_effect_id = 'giorgia_darco_destroy_event_gain_omega'
where lower(name) = lower('Giorgia D''arco') and game_type='commander';

update public.collectible_cards
set commander_enter_effect_id = null,
    commander_field_activated_effect_id = 'lady_furiosa_commander_recover_spell_mill'
where lower(name) = lower('Lady Furiosa Regina Cattiva') and game_type='commander';

drop function if exists public.get_topoloni_goat_owned_cards();
drop function if exists private.get_topoloni_goat_owned_cards();
drop function if exists public.get_topoloni_goat_available_cards();

create function private.get_topoloni_goat_owned_cards()
returns table(
  id uuid, name text, public_number smallint, rarity_key text, storage_path text,
  quantity integer, game_type text, aura_cost integer, omega integer, effect_id text,
  goat_effect_description text, commander_passive_effect_id text,
  commander_enter_effect_id text, character_family text, constitution integer,
  omega_variable boolean, commander_activated_effect_id text,
  commander_field_activated_effect_id text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'Devi accedere per consultare le carte possedute.' using errcode='42501'; end if;
  return query
    select c.id,c.name,c.public_number,c.rarity_key,c.storage_path,u.quantity,
      c.game_type,c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,
      c.commander_passive_effect_id,c.commander_enter_effect_id,c.character_family,
      c.constitution,c.omega_variable,c.commander_activated_effect_id,
      c.commander_field_activated_effect_id
    from public.user_collectible_cards u
    join public.collectible_cards c on c.id=u.card_id
    where u.user_id=v_user_id and c.rarity_key<>'forbidden'
      and c.game_type in ('troop','spell','event','commander')
    order by c.public_number asc nulls last,c.name asc;
end;
$function$;
revoke all on function private.get_topoloni_goat_owned_cards() from public, anon;
grant execute on function private.get_topoloni_goat_owned_cards() to authenticated;

create function public.get_topoloni_goat_owned_cards()
returns table(
  id uuid, name text, public_number smallint, rarity_key text, storage_path text,
  quantity integer, game_type text, aura_cost integer, omega integer, effect_id text,
  goat_effect_description text, commander_passive_effect_id text,
  commander_enter_effect_id text, character_family text, constitution integer,
  omega_variable boolean, commander_activated_effect_id text,
  commander_field_activated_effect_id text
)
language sql stable set search_path = ''
as $function$
  select * from (select * from private.get_topoloni_goat_owned_cards()) as __nt_maintenance_result
  where (select private.nostratopus_access_allowed());
$function$;
revoke all on function public.get_topoloni_goat_owned_cards() from public, anon;
grant execute on function public.get_topoloni_goat_owned_cards() to authenticated;

create function public.get_topoloni_goat_available_cards()
returns table(
  id uuid, name text, public_number smallint, rarity_key text, storage_path text,
  quantity integer, game_type text, aura_cost integer, omega integer, effect_id text,
  goat_effect_description text, commander_passive_effect_id text,
  commander_enter_effect_id text, character_family text, constitution integer,
  omega_variable boolean, commander_activated_effect_id text,
  commander_field_activated_effect_id text
)
language plpgsql stable security definer set search_path = ''
as $function$
declare v_user_id uuid := auth.uid(); v_testing boolean;
begin
  if v_user_id is null then raise exception 'Devi accedere.' using errcode='42501'; end if;
  if not private.nostratopus_access_allowed() then raise exception 'NostraTopus è in manutenzione.' using errcode='42501'; end if;
  v_testing := public.can_use_topoloni_goat_testing();
  return query
    select c.id,c.name,c.public_number,c.rarity_key,c.storage_path,
      case when v_testing then 4 else coalesce(u.quantity,0) end::integer,
      c.game_type,c.aura_cost,c.omega,c.effect_id,c.goat_effect_description,
      c.commander_passive_effect_id,c.commander_enter_effect_id,c.character_family,
      c.constitution,c.omega_variable,c.commander_activated_effect_id,
      c.commander_field_activated_effect_id
    from public.collectible_cards c
    left join public.user_collectible_cards u on u.card_id=c.id and u.user_id=v_user_id
    where c.rarity_key <> 'forbidden'
      and c.game_type in ('troop','spell','event','commander')
      and (v_testing or coalesce(u.quantity,0)>0)
    order by c.public_number asc nulls last,c.name asc;
end;
$function$;
revoke all on function public.get_topoloni_goat_available_cards() from public, anon;
grant execute on function public.get_topoloni_goat_available_cards() to authenticated;
