-- Recurring, conservative database maintenance during the NostraTopus nightly window.
-- pg_cron uses GMT on this project. 01:10 GMT is always inside the 01:00-08:00
-- Europe/Rome maintenance window (02:10 in winter, 03:10 in summer).
-- Only maintenance metadata is pruned; user/game data is never deleted here.

create table if not exists private.nostratopus_nightly_maintenance_runs (
  run_date date primary key,
  started_at timestamptz not null default pg_catalog.clock_timestamp(),
  completed_at timestamptz,
  status text not null default 'running'
    check (status in ('running', 'succeeded', 'partial', 'failed')),
  report jsonb not null default '{}'::jsonb,
  error_detail text
);

comment on table private.nostratopus_nightly_maintenance_runs is
  'Private daily audit log for the recurring NostraTopus database maintenance task.';

alter table private.nostratopus_nightly_maintenance_runs enable row level security;
revoke all on table private.nostratopus_nightly_maintenance_runs from public, anon, authenticated;

create or replace function private.run_nostratopus_nightly_maintenance()
returns jsonb
language plpgsql
security definer
set search_path to ''
set statement_timeout = '5min'
set lock_timeout = '2s'
as $function$
declare
  v_started_at timestamptz := pg_catalog.clock_timestamp();
  v_local_now timestamp without time zone;
  v_run_date date;
  v_claimed integer := 0;
  v_row record;
  v_analyzed_tables jsonb := '[]'::jsonb;
  v_failed_jobs jsonb := '[]'::jsonb;
  v_top_queries jsonb := '[]'::jsonb;
  v_top_tables jsonb := '[]'::jsonb;
  v_db_summary jsonb := '{}'::jsonb;
  v_errors jsonb := '[]'::jsonb;
  v_report jsonb := '{}'::jsonb;
  v_pruned_cron_runs bigint := 0;
  v_pruned_reports bigint := 0;
begin
  v_local_now := pg_catalog.timezone('Europe/Rome', v_started_at);
  v_run_date := v_local_now::date;

  -- A second guard protects against timezone or scheduling mistakes.
  if v_local_now::time < time '01:00'
     or v_local_now::time >= time '08:00' then
    return pg_catalog.jsonb_build_object(
      'status', 'outside_maintenance_window',
      'local_time', v_local_now
    );
  end if;

  if not pg_catalog.pg_try_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:nightly-database-maintenance', 0)
  ) then
    return pg_catalog.jsonb_build_object('status', 'already_running');
  end if;

  -- One completed run per local calendar day. A partial/failed run can be retried.
  insert into private.nostratopus_nightly_maintenance_runs (
    run_date, started_at, status, report, error_detail
  )
  values (
    v_run_date, v_started_at, 'running', '{}'::jsonb, null
  )
  on conflict (run_date) do update
    set started_at = excluded.started_at,
        completed_at = null,
        status = 'running',
        report = '{}'::jsonb,
        error_detail = null
    where private.nostratopus_nightly_maintenance_runs.status <> 'succeeded';

  get diagnostics v_claimed = row_count;

  if v_claimed = 0 then
    return pg_catalog.jsonb_build_object(
      'status', 'already_completed_today',
      'run_date', v_run_date
    );
  end if;

  begin
    -- Refresh planner statistics only where enough data changed and statistics
    -- have not been refreshed recently. Limit to 10 tables and never wait long
    -- for a lock; PostgreSQL autovacuum remains responsible for routine vacuuming.
    for v_row in
      select
        s.schemaname,
        s.relname,
        s.n_live_tup,
        s.n_mod_since_analyze
      from pg_catalog.pg_stat_user_tables as s
      where s.schemaname in ('public', 'private')
        and s.n_mod_since_analyze >= greatest(
          1000::bigint,
          pg_catalog.ceil(pg_catalog.coalesce(s.n_live_tup, 0)::numeric * 0.10)::bigint
        )
        and (
          pg_catalog.coalesce(s.last_analyze, s.last_autoanalyze) is null
          or pg_catalog.coalesce(s.last_analyze, s.last_autoanalyze)
               < v_started_at - interval '24 hours'
        )
      order by s.n_mod_since_analyze desc, s.n_live_tup desc
      limit 10
    loop
      begin
        execute pg_catalog.format(
          'ANALYZE %I.%I',
          v_row.schemaname,
          v_row.relname
        );

        v_analyzed_tables := v_analyzed_tables || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'schema', v_row.schemaname,
            'table', v_row.relname,
            'estimated_live_rows', v_row.n_live_tup,
            'modifications_since_analyze', v_row.n_mod_since_analyze,
            'status', 'analyzed'
          )
        );
      exception when others then
        v_errors := v_errors || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object(
            'task', 'conditional_analyze',
            'table', v_row.schemaname || '.' || v_row.relname,
            'error', pg_catalog.left(sqlerrm, 500)
          )
        );
      end;
    end loop;

    -- Capture scheduler failures from the previous 24 hours before pruning history.
    select pg_catalog.coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'job_id', f.jobid,
          'job_name', pg_catalog.coalesce(j.jobname, 'removed_job_' || f.jobid::text),
          'failures', f.failures,
          'last_failure', f.last_failure,
          'sample_error', f.sample_error
        )
        order by f.failures desc
      ),
      '[]'::jsonb
    )
    into v_failed_jobs
    from (
      select
        r.jobid,
        pg_catalog.count(*) as failures,
        pg_catalog.max(r.start_time) as last_failure,
        (pg_catalog.array_agg(
          pg_catalog.left(pg_catalog.coalesce(r.return_message, ''), 400)
          order by r.start_time desc
        ))[1] as sample_error
      from cron.job_run_details as r
      where r.status = 'failed'
        and r.start_time >= v_started_at - interval '24 hours'
      group by r.jobid
    ) as f
    left join cron.job as j on j.jobid = f.jobid;

    -- Keep only 14 days of pg_cron execution history. Supabase documents that
    -- this history is not automatically cleaned up.
    begin
      delete from cron.job_run_details
      where start_time < v_started_at - interval '14 days';
      get diagnostics v_pruned_cron_runs = row_count;
    exception when others then
      v_errors := v_errors || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'task', 'cron_history_retention',
          'error', pg_catalog.left(sqlerrm, 500)
        )
      );
    end;

    -- Keep this private audit trail for 180 days.
    begin
      delete from private.nostratopus_nightly_maintenance_runs
      where run_date < (v_run_date - 180);
      get diagnostics v_pruned_reports = row_count;
    exception when others then
      v_errors := v_errors || pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object(
          'task', 'maintenance_log_retention',
          'error', pg_catalog.left(sqlerrm, 500)
        )
      );
    end;

    -- Store query identifiers and timings, never SQL text or user data.
    select pg_catalog.coalesce(
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.total_exec_ms desc),
      '[]'::jsonb
    )
    into v_top_queries
    from (
      select
        s.queryid::text as query_id,
        s.calls,
        pg_catalog.round(s.total_exec_time::numeric, 2) as total_exec_ms,
        pg_catalog.round(s.mean_exec_time::numeric, 2) as mean_exec_ms,
        pg_catalog.round(s.max_exec_time::numeric, 2) as max_exec_ms
      from extensions.pg_stat_statements as s
      where s.calls > 0
      order by s.total_exec_time desc
      limit 10
    ) as q;

    -- Summarize the tables with the largest estimated dead-row counts.
    select pg_catalog.coalesce(
      pg_catalog.jsonb_agg(pg_catalog.to_jsonb(t) order by t.dead_rows desc),
      '[]'::jsonb
    )
    into v_top_tables
    from (
      select
        s.schemaname as schema,
        s.relname as table,
        s.n_live_tup as live_rows,
        s.n_dead_tup as dead_rows,
        pg_catalog.round(
          (100.0 * s.n_dead_tup / nullif(s.n_live_tup + s.n_dead_tup, 0))::numeric,
          2
        ) as estimated_dead_percent,
        s.last_autovacuum,
        s.last_autoanalyze
      from pg_catalog.pg_stat_user_tables as s
      where s.schemaname in ('public', 'private')
      order by s.n_dead_tup desc
      limit 10
    ) as t;

    select pg_catalog.jsonb_build_object(
      'database_size', pg_catalog.pg_size_pretty(
        pg_catalog.pg_database_size(pg_catalog.current_database())
      ),
      'user_table_count', pg_catalog.count(*),
      'estimated_live_rows', pg_catalog.coalesce(pg_catalog.sum(s.n_live_tup), 0),
      'estimated_dead_rows', pg_catalog.coalesce(pg_catalog.sum(s.n_dead_tup), 0)
    )
    into v_db_summary
    from pg_catalog.pg_stat_user_tables as s
    where s.schemaname in ('public', 'private');

    v_report := pg_catalog.jsonb_build_object(
      'run_date', v_run_date,
      'timezone', 'Europe/Rome',
      'started_at', v_started_at,
      'completed_at', pg_catalog.clock_timestamp(),
      'database', v_db_summary,
      'conditionally_analyzed_tables', v_analyzed_tables,
      'cron_failures_last_24h', v_failed_jobs,
      'top_queries_by_cumulative_execution_time', v_top_queries,
      'tables_with_highest_estimated_dead_rows', v_top_tables,
      'cron_history_retention_days', 14,
      'cron_history_rows_pruned', v_pruned_cron_runs,
      'maintenance_log_retention_days', 180,
      'maintenance_log_rows_pruned', v_pruned_reports,
      'errors', v_errors
    );

    update private.nostratopus_nightly_maintenance_runs
    set
      completed_at = pg_catalog.clock_timestamp(),
      status = case
        when pg_catalog.jsonb_array_length(v_errors) = 0 then 'succeeded'
        else 'partial'
      end,
      report = v_report,
      error_detail = case
        when pg_catalog.jsonb_array_length(v_errors) = 0 then null
        else pg_catalog.left(v_errors::text, 4000)
      end
    where run_date = v_run_date;

    return pg_catalog.jsonb_build_object(
      'status', case
        when pg_catalog.jsonb_array_length(v_errors) = 0 then 'succeeded'
        else 'partial'
      end,
      'run_date', v_run_date,
      'report', v_report
    );

  exception when others then
    v_errors := v_errors || pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object(
        'task', 'nightly_maintenance',
        'error', pg_catalog.left(sqlerrm, 1000)
      )
    );

    update private.nostratopus_nightly_maintenance_runs
    set
      completed_at = pg_catalog.clock_timestamp(),
      status = 'failed',
      report = pg_catalog.jsonb_build_object(
        'run_date', v_run_date,
        'timezone', 'Europe/Rome',
        'errors', v_errors
      ),
      error_detail = pg_catalog.left(v_errors::text, 4000)
    where run_date = v_run_date;

    return pg_catalog.jsonb_build_object(
      'status', 'failed',
      'run_date', v_run_date,
      'errors', v_errors
    );
  end;
end;
$function$;

revoke all on function private.run_nostratopus_nightly_maintenance() from public, anon, authenticated;
grant execute on function private.run_nostratopus_nightly_maintenance() to postgres;

-- pg_cron timezone is GMT on this project: 01:10 GMT maps to 02:10/03:10 Europe/Rome.
-- Re-running cron.schedule with the same case-sensitive name updates the existing job.
select cron.schedule(
  'nostratopus-nightly-maintenance',
  '10 1 * * *',
  'select private.run_nostratopus_nightly_maintenance();'
);
