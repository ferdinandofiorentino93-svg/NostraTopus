-- Grant Ferdi additional ready-to-use Strumentopoli abilities.
-- 20 Massimo Boldi, 20 Sbugbata finale, 20 Sono Batman, 25 Prep Time.
-- Deterministic IDs make the grant safe to replay without duplicating copies.

DO $grant$
DECLARE
  v_user_id uuid := 'f4c47a5b-349e-4940-bbcd-46be89a89a27';
  v_catalog_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_user_id
      AND username = 'Ferdi -Topo Omega-'
      AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Target administrator profile was not found; no abilities were granted.';
  END IF;

  SELECT count(*) INTO v_catalog_count
  FROM public.ability_catalog
  WHERE code = ANY (ARRAY[
    'massimo_boldi',
    'sbugbata_finale',
    'sono_batman',
    'prep_time'
  ]::text[]);

  IF v_catalog_count <> 4 THEN
    RAISE EXCEPTION 'Expected all four ability definitions; found %.', v_catalog_count;
  END IF;

  WITH requested(code, copies) AS (
    VALUES
      ('massimo_boldi'::text, 20),
      ('sbugbata_finale'::text, 20),
      ('sono_batman'::text, 20),
      ('prep_time'::text, 25)
  )
  INSERT INTO public.user_abilities (
    id,
    user_id,
    ability_code,
    status,
    remaining_uses
  )
  SELECT
    md5(
      'nostratopus:grant:20261229:ferdi:massimo-sbugbata-batman-preptime:' ||
      requested.code || ':' || copy_no
    )::uuid,
    v_user_id,
    requested.code,
    'purchased',
    1
  FROM requested
  CROSS JOIN LATERAL generate_series(1, requested.copies) AS copy_no
  ON CONFLICT (id) DO NOTHING;
END;
$grant$;
