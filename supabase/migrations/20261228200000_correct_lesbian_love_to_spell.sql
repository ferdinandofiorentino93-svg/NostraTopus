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
END $$;

COMMIT;
