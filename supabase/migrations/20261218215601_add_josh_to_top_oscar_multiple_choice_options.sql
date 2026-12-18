-- Add Josh as a selectable candidate to all Top Oscar multiple-choice predictions.
update public.questions q
set options = coalesce(q.options, '[]'::jsonb) || '["Josh"]'::jsonb
where q.is_top_oscar is true
  and q.question_type = 'choice'
  and not exists (
    select 1
    from jsonb_array_elements_text(coalesce(q.options, '[]'::jsonb)) as option_value
    where pg_catalog.lower(pg_catalog.btrim(option_value)) = 'josh'
  );
