-- Restrict implementation details in the private schema to database owners.
-- Public RPC wrappers remain available to authenticated users as appropriate.

-- Keep the existing player-facing RPCs, but execute their calls to private.*
-- as the function owner. auth.uid() continues to resolve from the request JWT.
CREATE OR REPLACE FUNCTION public.activate_ability(
  p_inventory_id uuid,
  p_target_user_id uuid DEFAULT NULL::uuid,
  p_target_entry_id uuid DEFAULT NULL::uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.activate_ability(p_inventory_id, p_target_user_id, p_target_entry_id);
$function$;

CREATE OR REPLACE FUNCTION public.buy_ability(p_ability_code text)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.buy_ability(p_ability_code);
$function$;

CREATE OR REPLACE FUNCTION public.cancel_bet(p_bet_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.cancel_bet(p_bet_id);
$function$;

CREATE OR REPLACE FUNCTION public.get_ability_store()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.get_ability_store();
$function$;

CREATE OR REPLACE FUNCTION public.get_smarmellata_targets()
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.get_smarmellata_targets();
$function$;

CREATE OR REPLACE FUNCTION public.place_bet(
  p_bet_id uuid,
  p_stake integer,
  p_answer_choice text DEFAULT NULL::text,
  p_answer_text text DEFAULT NULL::text
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT private.place_bet(p_bet_id, p_stake, p_answer_choice, p_answer_text);
$function$;

-- Bet settlement is an administrative action, not a player RPC.
CREATE OR REPLACE FUNCTION public.resolve_closed_bet(
  p_bet_id uuid,
  p_winning_option text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Solo l’amministratore può risolvere una scommessa.'
      USING errcode = '42501';
  END IF;

  PERFORM private.resolve_closed_bet(p_bet_id, p_winning_option);
END;
$function$;

CREATE OR REPLACE FUNCTION public.resolve_open_bet(
  p_bet_id uuid,
  p_winning_entry_ids uuid[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Solo l’amministratore può risolvere una scommessa.'
      USING errcode = '42501';
  END IF;

  PERFORM private.resolve_open_bet(p_bet_id, p_winning_entry_ids);
END;
$function$;

-- These are user-facing only through the authenticated public RPC above.
-- Remove the accidental anonymous/public execute grant on the purchase wrapper.
REVOKE EXECUTE ON FUNCTION public.buy_ability(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buy_ability(text) TO authenticated, service_role;

-- Prevent clients from selecting the private schema in PostgREST/PostgreSQL.
REVOKE USAGE ON SCHEMA private FROM PUBLIC, anon, authenticated;

-- Remove existing direct function/table/sequence grants from client roles.
REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA private FROM PUBLIC, anon, authenticated;

-- Prevent future private implementation functions or objects from being
-- accidentally exposed by default grants.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA private
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
