-- Keep the idempotency ledger outside the exposed Data API schema.
alter table public.top_oscar_vote_rewards set schema private;
alter table private.top_oscar_vote_rewards disable row level security;
revoke all on table private.top_oscar_vote_rewards from public, anon, authenticated;

-- The helper remains callable only by the two private trigger functions.
create or replace function private.award_top_oscar_vote_reward(
  p_question_id uuid,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_title text;
  v_question_created_by uuid;
  v_claimed_user_id uuid;
  v_adjustment_id uuid;
begin
  select q.title, q.created_by
  into v_title, v_question_created_by
  from public.questions q
  where q.id = p_question_id
    and q.is_top_oscar is true
    and q.published is true;

  if v_title is null then
    return false;
  end if;

  insert into private.top_oscar_vote_rewards (question_id, user_id, points)
  values (p_question_id, p_user_id, 20)
  on conflict (question_id, user_id) do nothing
  returning user_id into v_claimed_user_id;

  if v_claimed_user_id is null then
    return false;
  end if;

  insert into public.bonus_adjustments (user_id, points, note, created_by)
  values (
    p_user_id,
    20,
    'Bonus partecipazione Top Oscar — ' || v_title,
    coalesce(auth.uid(), v_question_created_by)
  )
  returning id into v_adjustment_id;

  update private.top_oscar_vote_rewards
  set bonus_adjustment_id = v_adjustment_id
  where question_id = p_question_id
    and user_id = p_user_id;

  return true;
end;
$function$;

revoke all on function private.award_top_oscar_vote_reward(uuid, uuid) from public, anon, authenticated;
