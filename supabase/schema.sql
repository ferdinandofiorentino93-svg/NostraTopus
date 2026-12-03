-- NostraTopus: schema iniziale Supabase
-- Eseguire tutto il file nel SQL Editor del progetto Supabase.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  role text not null default 'player' check (role in ('admin', 'player')),
  created_at timestamptz not null default now()
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  question_type text not null check (question_type in ('choice', 'open')),
  options jsonb not null default '[]'::jsonb,
  correct_option text,
  points_correct integer not null default 1,
  published boolean not null default false,
  closes_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  answer_choice text,
  answer_text text,
  awarded_points integer,
  graded_at timestamptz,
  submitted_at timestamptz not null default now(),
  unique (question_id, user_id),
  constraint answer_has_content check (
    nullif(trim(coalesce(answer_choice, '')), '') is not null
    or nullif(trim(coalesce(answer_text, '')), '') is not null
  )
);

create table if not exists public.bonus_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  points integer not null,
  note text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

-- Crea automaticamente il profilo dopo la registrazione.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  chosen_username text;
begin
  chosen_username := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'username'), ''),
    split_part(coalesce(new.email, 'giocatore'), '@', 1)
  );

  insert into public.profiles (id, username)
  values (new.id, chosen_username)
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- La funzione può essere invocata solo da un amministratore.
create or replace function public.grade_question(p_question_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  q public.questions%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Solo un amministratore può assegnare i punteggi.';
  end if;

  select * into q from public.questions where id = p_question_id;
  if not found then
    raise exception 'Domanda non trovata.';
  end if;
  if q.question_type <> 'choice' or q.correct_option is null then
    raise exception 'La domanda non è una domanda a risposta chiusa con soluzione impostata.';
  end if;

  update public.answers
  set awarded_points = case
        when answer_choice = q.correct_option then q.points_correct
        else 0
      end,
      graded_at = now()
  where question_id = p_question_id;
end;
$$;

-- Classifica consultabile dagli utenti autenticati.
create or replace view public.leaderboard as
select
  p.id as user_id,
  p.username,
  coalesce(a.answer_points, 0) + coalesce(b.bonus_points, 0) as total_points,
  coalesce(a.graded_answers, 0) as graded_answers
from public.profiles p
left join (
  select user_id, sum(awarded_points) as answer_points,
         count(*) filter (where graded_at is not null) as graded_answers
  from public.answers
  group by user_id
) a on a.user_id = p.id
left join (
  select user_id, sum(points) as bonus_points
  from public.bonus_adjustments
  group by user_id
) b on b.user_id = p.id;

alter table public.profiles enable row level security;
alter table public.questions enable row level security;
alter table public.answers enable row level security;
alter table public.bonus_adjustments enable row level security;

drop policy if exists "Authenticated users can read profiles" on public.profiles;
create policy "Authenticated users can read profiles"
on public.profiles for select to authenticated using (true);

drop policy if exists "Admins manage profiles" on public.profiles;
create policy "Admins manage profiles"
on public.profiles for update to authenticated
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Players see published questions" on public.questions;
create policy "Players see published questions"
on public.questions for select to authenticated
using (published = true or public.is_admin());

drop policy if exists "Admins create questions" on public.questions;
create policy "Admins create questions"
on public.questions for insert to authenticated
with check (public.is_admin());

drop policy if exists "Admins update questions" on public.questions;
create policy "Admins update questions"
on public.questions for update to authenticated
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins delete questions" on public.questions;
create policy "Admins delete questions"
on public.questions for delete to authenticated
using (public.is_admin());

drop policy if exists "Players read own answers and admins read all" on public.answers;
create policy "Players read own answers and admins read all"
on public.answers for select to authenticated
using (user_id = auth.uid() or public.is_admin());

drop policy if exists "Players submit own answers while open" on public.answers;
create policy "Players submit own answers while open"
on public.answers for insert to authenticated
with check (
  user_id = auth.uid()
  and exists (
    select 1 from public.questions q
    where q.id = question_id and q.published = true
      and (q.closes_at is null or q.closes_at > now())
  )
);

drop policy if exists "Players update own answers while open" on public.answers;
create policy "Players update own answers while open"
on public.answers for update to authenticated
using (
  user_id = auth.uid()
  and exists (
    select 1 from public.questions q
    where q.id = question_id and q.published = true
      and (q.closes_at is null or q.closes_at > now())
  )
)
with check (user_id = auth.uid());

drop policy if exists "Admins update answers for grading" on public.answers;
create policy "Admins update answers for grading"
on public.answers for update to authenticated
using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Authenticated users read score adjustments" on public.bonus_adjustments;
create policy "Authenticated users read score adjustments"
on public.bonus_adjustments for select to authenticated using (true);

drop policy if exists "Admins manage score adjustments" on public.bonus_adjustments;
create policy "Admins manage score adjustments"
on public.bonus_adjustments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

grant select on public.leaderboard to authenticated;
grant execute on function public.grade_question(uuid) to authenticated;
