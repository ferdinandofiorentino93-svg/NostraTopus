BEGIN;

DO $$
DECLARE
  affected integer;
BEGIN
  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 5,
      omega = NULL,
      omega_variable = false,
      effect_id = 'lesbian_love_destroy_enemy_troops_if_exactly_two',
      goat_effect_description = 'Costo Aura 5. Se controlli esattamente 2 Truppe donna: distruggi tutte le Truppe controllate dall'avversario. Per questa carta sono donne le Truppe delle famiglie Giorgia, Mary e Furiosa, più Gabray Punk Rocker (#19) e Criminal Bombshell (#71). Le altre Truppe non contano per il requisito.'
  WHERE public_number = 56
    AND lower(btrim(name)) = 'lesbian love';

  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Lesbian Love (#56), aggiornate: %', affected;
  END IF;

  UPDATE public.collectible_cards
  SET goat_effect_description = 'Carta Magia · Costo Aura 5. Quando una tua Truppa combatte una Truppa avversaria, sia come attaccante sia come difensore, rivela un Personaggio dalla tua mano: la tua Truppa guadagna Omega pari al valore Omega del Personaggio rivelato. Se la tua Truppa vince il combattimento, ottiene un attacco aggiuntivo; se ha difeso, può usarlo nel suo prossimo turno.'
  WHERE lower(btrim(name)) = 'ti presto 5 euro'
    AND game_type = 'spell'
    AND effect_id = 'ti_presto_5_euro_reveal_omega_and_extra_attack';

  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Ti presto 5 euro, aggiornate: %', affected;
  END IF;
END $;

COMMIT;
