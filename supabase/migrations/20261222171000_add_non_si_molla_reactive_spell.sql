-- Promote Non si molla from the Event pool to a playable Omega Spell.
-- Its battle-response handler is registered in the GOAT engine.
update public.collectible_cards
set game_type = 'spell',
    aura_cost = 2,
    effect_id = 'non_si_molla_battle_revenge_coin',
    goat_effect_description =
      'Costo Aura 2. Giocala nella finestra di risposta quando una tua Truppa combatte una Truppa avversaria, da attaccante o da difensore. Dopo il combattimento, se l’avversario distrugge la tua Truppa, lancia una moneta: se esce testa, distruggi anche la Truppa avversaria che ha combattuto.',
    updated_at = now()
where id = 'adacb771-b704-403e-a2a2-88d2a7f26ea5'::uuid
  and name = 'Non si molla';

do $$
begin
  if not exists (
    select 1
    from public.collectible_cards
    where id = 'adacb771-b704-403e-a2a2-88d2a7f26ea5'::uuid
      and name = 'Non si molla'
      and game_type = 'spell'
      and aura_cost = 2
      and effect_id = 'non_si_molla_battle_revenge_coin'
      and nullif(btrim(goat_effect_description), '') is not null
  ) then
    raise exception 'Non si molla non è stata classificata correttamente come Spell GOAT.';
  end if;
end $$;
