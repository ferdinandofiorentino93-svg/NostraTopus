-- Keep the first-opening claim behind a true SECURITY DEFINER boundary.
-- The Supabase managed API wrapper on the previous SQL function called the
-- private implementation through a normal SQL wrapper, so private/profile
-- access checks could run under the API role and produce slow RLS/timeout paths.
-- This wrapper calls the trusted implementation and maintenance gate directly
-- within the SECURITY DEFINER function. The underlying transaction and reward
-- logic remains unchanged.

CREATE OR REPLACE FUNCTION public.claim_collectible_first_opening_intro()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, private
AS $function$
  SELECT private.nt_api_secdef_impl_19279()
  WHERE private.nostratopus_access_allowed();
$function$;

REVOKE ALL ON FUNCTION public.claim_collectible_first_opening_intro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_collectible_first_opening_intro() TO authenticated;
