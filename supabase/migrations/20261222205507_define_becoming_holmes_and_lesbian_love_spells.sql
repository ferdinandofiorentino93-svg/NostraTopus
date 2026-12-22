-- Define the two newly specified Topoloni Goat Spells.
-- Lesbian Love is no longer an Event; Becoming Holmes receives its missing effect.

DO $migration$
DECLARE
  v_changed integer;
BEGIN
  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 2,
      omega = NULL,
      omega_variable = false,
      effect_id = 'becoming_holmes_search_same_character_on_troop_destroy',
      goat_effect_description = 'Costo Aura 2. Quando una tua Truppa viene distrutta, aggiungi alla mano una carta Truppa dello stesso personaggio dal tuo mazzo.',
      updated_at = now()
  WHERE id = 'a3c6208a-0129-403d-b9e0-67bf33355280'::uuid
    AND public_number = 89
    AND name = 'Becoming Holmes';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 1 THEN
    RAISE EXCEPTION 'Becoming Holmes (#89) non è stata aggiornata: riga attesa 1, trovate %.', v_changed;
  END IF;

  UPDATE public.collectible_cards
  SET game_type = 'spell',
      aura_cost = 5,
      omega = NULL,
      omega_variable = false,
      effect_id = 'lesbian_love_destroy_enemy_troops_if_exactly_two',
      goat_effect_description = 'Costo Aura 5. Se controlli esattamente 2 Truppe: distruggi tutte le Truppe controllate dall''avversario.',
      updated_at = now()
  WHERE id = '7a36f65d-bb31-4eac-ba0e-a02a5a98b4fd'::uuid
    AND public_number = 56
    AND name = 'Lesbian Love';
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 1 THEN
    RAISE EXCEPTION 'Lesbian Love (#56) non è stata aggiornata: riga attesa 1, trovate %.', v_changed;
  END IF;
END;
$migration$;
