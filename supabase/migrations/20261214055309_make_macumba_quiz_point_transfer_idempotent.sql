
create or replace function private.transfer_macumba_challenge_answer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.challenge_runs%rowtype;
begin
  new.macumba_points_transferred := 0;

  -- Guard retries/ON CONFLICT inserts: a question can transfer its point only once.
  if exists (
    select 1
    from public.challenge_run_answers a
    where a.run_id = new.run_id
      and a.question_id = new.question_id
  ) then
    return new;
  end if;

  select * into v_run
  from public.challenge_runs
  where id = new.run_id
  for update;

  if found
     and v_run.macumba_applied
     and v_run.macumba_source_user_id is not null
     and v_run.macumba_ability_id is not null then
    if private.transfer_macumba_point(
      v_run.macumba_source_user_id,
      v_run.user_id,
      v_run.macumba_ability_id,
      'Sfida a quiz'
    ) then
      new.macumba_points_transferred := 1;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.transfer_macumba_challenge_answer()
  from public, anon, authenticated;
