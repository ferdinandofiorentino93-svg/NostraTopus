UPDATE public.collectible_cards
SET goat_effect_description =
  'Fuori dal campo: Puoi pagare 1 Aura per mandare la prima carta del mazzo avversario al cimitero. In campo · Aura 6 · Omega 4: Quando entra in campo, lancia una moneta: se esce testa, il tuo avversario deve scartare una carta dalla mano oppure distruggere un proprio Personaggio sul campo.'
WHERE lower(btrim(name)) = 'vullo trumpo'
  AND game_type = 'commander'
  AND aura_cost = 6
  AND omega = 4;
