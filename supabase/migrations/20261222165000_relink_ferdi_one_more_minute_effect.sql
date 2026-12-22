-- Restore the missing effect mapping for Ferdi One More Minute.
-- The corresponding engine handler already exists and matches the card text.
-- Keep this update narrow so unrelated collectible metadata is untouched.

update public.collectible_cards
set effect_id = 'ferdi_one_more_minute_etb_recycle_graveyards_boost_3'
where name = 'Ferdi One More Minute'
  and game_type = 'troop'
  and effect_id is null
  and goat_effect_description =
    'Quando entra in campo, puoi rimescolare fino a 3 carte da ciascun cimitero nei rispettivi mazzi. Questa carta guadagna +3 Omega.';
