-- Archivio consultabile delle previsioni concluse e premio TGA nel portafoglio.
-- Il portafoglio riceve un secondo accredito rispetto ai punti classifica.
create or replace view public.completed_prediction_archive
with (security_barrier = true)
as
select
  q.id as question_id,
  case
    when q.title ~ '^The Game Awards [0-9]{4}' then regexp_replace(q.title, ' —.*$', '')
    when q.title like '% — %' then split_part(q.title, ' — ', 1)
    else 'Altre previsioni concluse'
  end as context,
  q.title as question_title,
  q.question_type,
  p.username,
  coalesce(a.answer_choice, a.answer_text) as user_prediction,
  coalesce(s.correct_answer #>> '{}', s.correct_answer::text) as exact_result,
  coalesce(a.is_correct, false) as is_correct,
  coalesce(a.awarded_points, a.points_awarded, 0) as awarded_points,
  a.submitted_at,
  q.closes_at
from public.questions q
join public.question_solutions s on s.question_id = q.id
join public.answers a on a.question_id = q.id
join public.profiles p on p.id = a.user_id
where q.published = true
  and q.closes_at is not null
  and q.closes_at <= now()
  and s.correct_answer is not null
  and a.graded_at is not null;

grant select on public.completed_prediction_archive to authenticated;

create unique index if not exists bet_transactions_tga_prediction_reward_once
on public.bet_transactions (user_id)
where transaction_type = 'payout'
  and note like 'Premio previsioni The Game Awards 2026%';

-- Accredito una tantum dei premi TGA nel portafoglio scommesse.
with awarded as materialized (
  select a.user_id, count(*)::integer as points
  from public.answers a
  join public.questions q on q.id = a.question_id
  where q.title ilike 'The Game Awards 2026%'
    and a.is_correct is true
    and a.graded_at is not null
  group by a.user_id
),
credited as (
  insert into public.bet_wallets (user_id, balance, updated_at)
  select aw.user_id, aw.points, now()
  from awarded aw
  where aw.points > 0
    and not exists (
      select 1
      from public.bet_transactions t
      where t.user_id = aw.user_id
        and t.transaction_type = 'payout'
        and t.note like 'Premio previsioni The Game Awards 2026%'
    )
  on conflict (user_id) do update
    set balance = public.bet_wallets.balance + excluded.balance,
        updated_at = now()
  returning user_id, balance
)
insert into public.bet_transactions (user_id, amount, transaction_type, note)
select
  c.user_id,
  aw.points,
  'payout',
  'Premio previsioni The Game Awards 2026 (' || aw.points || ' corrette)'
from credited c
join awarded aw on aw.user_id = c.user_id;
