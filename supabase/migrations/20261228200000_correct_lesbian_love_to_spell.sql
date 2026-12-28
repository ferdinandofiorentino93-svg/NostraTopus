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
      goat_effect_description = 'Carta Magia · Costo Aura 5. Se controlli esattamente 2 Truppe donna (famiglie Giorgia, Mary e Furiosa, oltre a Gabray Punk Rocker #19 e Criminal Bombshell #71), distruggi tutte le Truppe avversarie.'
  WHERE public_number = 56
    AND lower(btrim(name)) = 'lesbian love';

  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Attesa una sola carta Lesbian Love (#56), aggiornate: %', affected;
  END IF;
END $$;

COMMIT;
