-- Exclude placeholder Spell/Event cards that do not have an implemented
-- engine effect. Keep them in the collectible catalog, but not in GOAT decks.
-- Existing saved decks are deliberately left untouched; game startup will
-- request a valid playable catalog entry until their owners replace the card.

update public.collectible_cards
set game_type = 'excluded',
    updated_at = now()
where effect_id is null
  and nullif(btrim(goat_effect_description), '') is null
  and (
    (id = 'a3c6208a-0129-403d-b9e0-67bf33355280'::uuid
      and name = 'Becoming Holmes'
      and game_type = 'spell')
    or
    (id = 'adacb771-b704-403e-a2a2-88d2a7f26ea5'::uuid
      and name = 'Non si molla'
      and game_type = 'event')
  );

do $$
begin
  if exists (
    select 1
    from public.collectible_cards
    where game_type in ('spell', 'event')
      and nullif(btrim(effect_id), '') is null
  ) then
    raise exception 'Esistono ancora Spell o Eventi GOAT senza un effect_id implementato.';
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.collectible_cards'::regclass
      and conname = 'collectible_cards_goat_spell_event_require_effect'
  ) then
    alter table public.collectible_cards
      add constraint collectible_cards_goat_spell_event_require_effect
      check (
        game_type not in ('spell', 'event')
        or nullif(btrim(effect_id), '') is not null
      );
  end if;
end $$;
