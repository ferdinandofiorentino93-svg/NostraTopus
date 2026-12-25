-- Lightweight per-user gate for prediction and betting sections.
-- The client calls this small RPC before deciding whether to load either section.

CREATE INDEX IF NOT EXISTS answers_user_question_lookup_idx
  ON public.answers (user_id, question_id);

CREATE INDEX IF NOT EXISTS betting_entries_user_bet_lookup_idx
  ON public.betting_entries (user_id, bet_id);

CREATE INDEX IF NOT EXISTS questions_published_closes_lookup_idx
  ON public.questions (closes_at)
  WHERE published IS TRUE;

CREATE OR REPLACE FUNCTION public.get_my_pending_activities()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
  WITH viewer AS (
    SELECT (SELECT auth.uid()) AS user_id
  ),
  prediction_count AS (
    SELECT count(*)::integer AS total
    FROM public.questions AS q
    CROSS JOIN viewer AS v
    WHERE v.user_id IS NOT NULL
      AND q.published IS TRUE
      AND (q.closes_at IS NULL OR q.closes_at > pg_catalog.now())
      AND NOT EXISTS (
        SELECT 1
        FROM public.answers AS a
        WHERE a.user_id = v.user_id
          AND a.question_id = q.id
      )
  ),
  betting_count AS (
    SELECT count(*)::integer AS total
    FROM public.betting_questions AS b
    CROSS JOIN viewer AS v
    WHERE v.user_id IS NOT NULL
      AND b.status = 'open'
      AND b.closes_at > pg_catalog.now()
      AND NOT EXISTS (
        SELECT 1
        FROM public.betting_entries AS e
        WHERE e.user_id = v.user_id
          AND e.bet_id = b.id
      )
  ),
  review_count AS (
    SELECT count(*)::integer AS total
    FROM public.answers AS a
    JOIN public.questions AS q ON q.id = a.question_id
    CROSS JOIN viewer AS v
    WHERE v.user_id IS NOT NULL
      AND a.user_id = v.user_id
      AND a.graded_at IS NULL
      AND a.awarded_points IS NULL
      AND q.published IS TRUE
  )
  SELECT pg_catalog.jsonb_build_object(
    'pending_predictions_count', prediction_count.total,
    'pending_bets_count', betting_count.total,
    'pending_prediction_reviews_count', review_count.total
  )
  FROM prediction_count
  CROSS JOIN betting_count
  CROSS JOIN review_count;
$function$;

REVOKE ALL ON FUNCTION public.get_my_pending_activities() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_pending_activities() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_pending_activities() TO authenticated;
