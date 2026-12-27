CREATE OR REPLACE FUNCTION public.can_use_topoloni_goat_testing()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = auth.uid()
      AND (
        lower(btrim(p.username)) IN ('ferdi -topo omega-', 'vullex')
        OR p.id = '364ae128-f579-4f35-a247-8f41942b54db'::uuid
      )
  );
$function$;
