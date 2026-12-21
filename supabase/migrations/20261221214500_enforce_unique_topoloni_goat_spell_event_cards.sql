-- Enforce one copy of each Spell and Event in every saved Topoloni Goat deck.
create or replace function private.enforce_topoloni_goat_spell_event_singletons()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_game_type text;
  v_card_name text;
begin
  if new.cards is null or pg_catalog.jsonb_typeof(new.cards) <> 'array' then
    return new;
  end if;

  select c.game_type, c.name
    into v_game_type, v_card_name
  from pg_catalog.jsonb_to_recordset(new.cards) as x(card_id uuid, quantity integer)
  join public.collectible_cards c on c.id = x.card_id
  where c.game_type in ('spell', 'event')
  group by x.card_id, c.game_type, c.name
  having sum(coalesce(x.quantity, 0)) > 1
  limit 1;

  if found then
    raise exception 'Nel mazzo è consentita una sola copia di ogni %: "%".',
      case when v_game_type = 'spell' then 'Spell' else 'Evento' end,
      v_card_name
      using errcode = '23514';
  end if;

  return new;
end;
$function$;

revoke all on function private.enforce_topoloni_goat_spell_event_singletons() from public, anon, authenticated;

drop trigger if exists topoloni_goat_unique_spell_event_cards on public.topoloni_goat_decks;
create trigger topoloni_goat_unique_spell_event_cards
before insert or update of cards on public.topoloni_goat_decks
for each row
execute function private.enforce_topoloni_goat_spell_event_singletons();
