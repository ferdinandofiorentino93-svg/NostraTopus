-- Harden the completed prediction archive and public RPC surface.
-- 1) Make the archive execute with the querying user's privileges so base-table
--    RLS is respected. Completed, published results are intentionally visible
--    to signed-in players; open/ungraded submissions remain private.
alter policy "Players see their own answers and admins see all"
  on public.answers
  using (
    user_id = (select auth.uid())
    or (select public.is_admin())
    or (
      graded_at is not null
      and exists (
        select 1
        from public.questions q
        where q.id = answers.question_id
          and q.published is true
          and q.closes_at is not null
          and q.closes_at <= now()
      )
    )
  );

create policy "Completed published solutions are visible to signed-in players"
  on public.question_solutions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.questions q
      where q.id = question_solutions.question_id
        and q.published is true
        and q.closes_at is not null
        and q.closes_at <= now()
    )
  );

alter view public.completed_prediction_archive
  set (security_invoker = true);

revoke all on table public.completed_prediction_archive from public, anon, authenticated;
grant select on table public.completed_prediction_archive to authenticated;

-- 2) These nine routines contain their own authentication/admin checks, but
--    must never be exposed to unauthenticated callers via PUBLIC/anon grants.
revoke execute on function public.admin_upload_challenge_topic(text,text,text,jsonb) from public, anon;
revoke execute on function public.close_wheel_event(uuid) from public, anon;
revoke execute on function public.complete_wheel_tool_gift(uuid,uuid) from public, anon;
revoke execute on function public.decline_challenge(uuid) from public, anon;
revoke execute on function public.finish_challenge_run(uuid) from public, anon;
revoke execute on function public.get_wheel_daily_status() from public, anon;
revoke execute on function public.gift_wheel_point(uuid) from public, anon;
revoke execute on function public.spin_wheel(uuid) from public, anon;
revoke execute on function public.start_wheel_event(text,text) from public, anon;

-- 3) Poker CPU progression routines are implementation helpers, not public
--    RPC endpoints. Their trusted SECURITY DEFINER callers keep working.
revoke execute on function public.poker_process_cpu_turns(uuid) from public, anon, authenticated;
revoke execute on function public.poker_start_next_hand(uuid,text) from public, anon, authenticated;
