-- A running local video edit observes cancellation through its existing worker lease.
-- Keep the scope, owner lock, idempotency and audit checks of job_cancel.
do $migration$
declare
  original text := pg_get_functiondef('ops.job_cancel(jsonb,uuid)'::regprocedure);
  updated text := replace(original,
    'if owned_job.status <> ''queued'' then',
    'if owned_job.status <> ''queued'' and not (owned_job.stage = ''video_edit'' and owned_job.status = ''running'') then');
begin
  if updated = original then raise exception 'Missing job_cancel status guard'; end if;
  execute updated;
end;
$migration$;
