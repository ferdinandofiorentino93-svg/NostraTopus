BEGIN;

DO $$
DECLARE
  affected integer;
BEGIN
  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 3,
      omega = NULL,
      constitution = NULL,
      effect_id = 'mai_fare_arrabbiare_la_sposa_revenge_draw_reveal_destroy',
      goat_effect_description = 'Carta Magia · Costo Aura 3. Attivala quando una Truppa avversaria attacca una tua Truppa. Se la tua Truppa viene distrutta in battaglia, pesca e rivela la prima carta del tuo mazzo: se è un Personaggio, distruggi una Truppa avversaria.'
  WHERE public_number = 66
    AND lower(btrim(name)) = 'mai far arrabbiare la sposa';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Mai far arrabbiare la sposa (#66), aggiornate: %', affected;
  END IF;

  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 3,
      omega = NULL,
      constitution = NULL,
      effect_id = 'my_secret_part_2_recycle_cancel_attack_mill',
      goat_effect_description = 'Carta Magia · Costo Aura 3. Quando una Truppa avversaria dichiara un attacco, puoi rimescolare una carta dal tuo cimitero in fondo al tuo mazzo: annulla l’attacco. Poi il tuo avversario manda la prima carta del proprio mazzo al cimitero.'
  WHERE lower(btrim(name)) = 'my secret parte 2';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta My Secret Parte 2, aggiornate: %', affected;
  END IF;

  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 5,
      omega = NULL,
      constitution = NULL,
      effect_id = 'ti_presto_5_euro_reveal_omega_and_extra_attack',
      goat_effect_description = 'Carta Magia · Costo Aura 5. Quando una tua Truppa attacca una Truppa avversaria, rivela un Personaggio dalla tua mano: la tua Truppa guadagna Omega pari al valore Omega del Personaggio rivelato. Se distrugge la Truppa avversaria, può effettuare un secondo attacco.'
  WHERE public_number = 79
    AND lower(btrim(name)) = 'ti presto 5 euro';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Ti presto 5 euro (#79), aggiornate: %', affected;
  END IF;

  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 4,
      omega = NULL,
      constitution = NULL,
      effect_id = 'giavengers_own_family_plus_three_omega',
      goat_effect_description = 'Carta Magia · Costo Aura 4. Le tue Truppe appartenenti alle famiglie Ste, Chef e Mary guadagnano +3 Omega fino alla fine del turno.'
  WHERE public_number = 80
    AND lower(btrim(name)) = 'giavengers';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Giavengers (#80), aggiornate: %', affected;
  END IF;

  UPDATE public.collectible_cards
  SET game_type = 'commander',
      aura_cost = 6,
      omega = 4,
      goat_effect_description = 'Commander · Aura 6 · Omega 4. Fuori dal campo: puoi pagare 1 Aura per mandare la prima carta del mazzo avversario al cimitero. Quando entra in campo, lancia una moneta: se esce testa, il tuo avversario sceglie se scartare una carta dalla mano oppure distruggere una propria Truppa.'
  WHERE lower(btrim(name)) = 'vullo trumpo';
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Vullo Trumpo, aggiornate: %', affected;
  END IF;
END $$;

COMMIT;
