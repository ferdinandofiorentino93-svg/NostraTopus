update public.challenge_questions q
set prompt='Quale schermidore italiano conquistò sei medaglie d’oro olimpiche tra il 1936 e il 1960?',
    options='["Edoardo Mangiarotti","Nedo Nadi","Aldo Montano","Valentina Vezzali"]'::jsonb,
    answer_index=0,
    explanation='Edoardo Mangiarotti conquistò sei medaglie d’oro olimpiche e complessivamente tredici medaglie ai Giochi tra il 1936 e il 1960.'
where q.topic_id=(select id from public.challenge_topics where slug='sport')
  and q.position=95;