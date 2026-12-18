-- Top Oscar: participation reward (+20 Aura) and admin-only live vote totals.
-- The flag keeps this poll-specific behavior separate from standard predictions.

alter table public.questions
  add column if not exists is_top_oscar boolean not null default false;

-- Carry forward existing Top Oscar polls identified by their title or description.
update public.questions
set is_top_oscar = true
where is_top_oscar is false
  and (
    title ilike '%top oscar%'
    or title ilike '%topo oscar%'
    or title ilike '%toposcar%'
    or description ilike '%top oscar%'
    or description ilike '%topo oscar%'
    or description ilike '%toposcar%'
  );

create table if not exists public.top_oscar_vote_rewards (
  question_id uuid not null references public.questions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  points integer not null default 20 check (points = 20),
  bonus_adjustment_id uuid unique references public.bonus_adjustments(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (question_id, user_id)
);

alter table public.top_oscar_vote_rewards enable row level security;
revoke all on table public.top_oscar_vote_rewards from public, anon, authenticated;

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

  insert into public.top_oscar_vote_rewards (question_id, user_id, points)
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

  update public.top_oscar_vote_rewards
  set bonus_adjustment_id = v_adjustment_id
  where question_id = p_question_id
    and user_id = p_user_id;

  return true;
end;
$function$;

revoke all on function private.award_top_oscar_vote_reward(uuid, uuid) from public, anon, authenticated;

create or replace function private.award_top_oscar_vote_after_answer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform private.award_top_oscar_vote_reward(new.question_id, new.user_id);
  return new;
end;
$function$;

revoke all on function private.award_top_oscar_vote_after_answer() from public, anon, authenticated;

drop trigger if exists award_top_oscar_vote_after_answer on public.answers;
create trigger award_top_oscar_vote_after_answer
after insert or update of answer_choice, answer_text
on public.answers
for each row
execute function private.award_top_oscar_vote_after_answer();

-- If an admin marks an already-populated poll as Top Oscar, reward its existing voters once.
create or replace function private.award_existing_top_oscar_votes_after_question_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_answer record;
begin
  if new.is_top_oscar is true
     and new.published is true then
    for v_answer in
      select a.user_id
      from public.answers a
      where a.question_id = new.id
    loop
      perform private.award_top_oscar_vote_reward(new.id, v_answer.user_id);
    end loop;
  end if;

  return new;
end;
$function$;

revoke all on function private.award_existing_top_oscar_votes_after_question_change() from public, anon, authenticated;

drop trigger if exists award_existing_top_oscar_votes_after_question_change on public.questions;
create trigger award_existing_top_oscar_votes_after_question_change
after insert or update of is_top_oscar, published, question_type
on public.questions
for each row
execute function private.award_existing_top_oscar_votes_after_question_change();

-- One-time backfill for all existing votes in Top Oscar polls.
do $backfill$
declare
  v_vote record;
begin
  for v_vote in
    select q.id as question_id, a.user_id
    from public.questions q
    join public.answers a on a.question_id = q.id
    where q.is_top_oscar is true
      and q.published is true
  loop
    perform private.award_top_oscar_vote_reward(v_vote.question_id, v_vote.user_id);
  end loop;
end;
$backfill$;

-- Realtime replication is required for the admin-only live tally panel.
do $publication$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'answers'
  ) then
    alter publication supabase_realtime add table public.answers;
  end if;
end;
$publication$;
