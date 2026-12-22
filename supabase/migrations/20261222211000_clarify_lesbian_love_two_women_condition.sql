-- Clarify that Lesbian Love counts only the 14 specified women cards.
UPDATE public.collectible_cards
SET goat_effect_description =
  'Costo Aura 5. Se controlli esattamente 2 Truppe donna: distruggi tutte le Truppe controllate dall''avversario. Per questa carta sono donne le Truppe delle famiglie Giorgia, Mary e Furiosa, più Gabray Punk Rocker (#19) e Criminal Bombshell (#71). Le altre Truppe non contano per il requisito.',
    updated_at = now()
WHERE id = '7a36f65d-bb31-4eac-ba0e-a02a5a98b4fd'::uuid
  AND public_number = 56
  AND name = 'Lesbian Love';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.collectible_cards
    WHERE id = '7a36f65d-bb31-4eac-ba0e-a02a5a98b4fd'::uuid
      AND public_number = 56
      AND name = 'Lesbian Love'
      AND goat_effect_description ILIKE '%esattamente 2 Truppe donna%'
      AND goat_effect_description ILIKE '%Gabray Punk Rocker (#19)%'
      AND goat_effect_description ILIKE '%Criminal Bombshell (#71)%'
  ) THEN
    RAISE EXCEPTION 'Lesbian Love (#56) ruling update not applied';
  END IF;
END $$;
