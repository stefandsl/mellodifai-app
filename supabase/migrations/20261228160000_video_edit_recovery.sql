alter table public.jobs
  add column edit_host text,
  add column edit_pid integer,
  add column edit_process_start text,
  add column edit_attempt uuid,
  add column edit_save_closed boolean not null default false;

create or replace function public.requeue_stale(p_seconds integer default 120)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  requeued_count integer;
begin
  if p_seconds <= 0 then
    raise exception 'p_seconds must be positive';
  end if;

  update public.jobs
  set status = 'queued',
      worker_id = null,
      heartbeat_at = null,
      started_at = null
  where stage <> 'video_edit' and status = 'running'
    and heartbeat_at < now() - make_interval(secs => p_seconds);

  get diagnostics requeued_count = row_count;
  return requeued_count;
end;
$$;

-- Stamp every transition into running, including claims from older workers
-- which supply no host identity.
create function public.stamp_edit_claim() returns trigger
language plpgsql set search_path='' as $$
begin
  new.edit_host := nullif(current_setting('mdf.edit_host', true), '');
  new.edit_pid := nullif(current_setting('mdf.edit_pid', true), '')::integer;
  new.edit_process_start := nullif(current_setting('mdf.edit_process_start', true), '');
  new.edit_save_closed := false;
  new.edit_attempt := gen_random_uuid();
  return new;
end;
$$;
revoke all on function public.stamp_edit_claim() from public, anon, authenticated, mdf_web, mdf_auth, service_role;
create trigger stamp_edit_claim before update of status on public.jobs
for each row when (new.stage='video_edit' and new.status='running' and old.status <> 'running')
execute function public.stamp_edit_claim();

create function public.claim_worker_job(p_worker text, p_host text, p_pid integer, p_started text)
returns setof public.jobs language plpgsql set search_path='' as $$
begin
  perform set_config('mdf.edit_process_start',p_started,true);
  perform set_config('mdf.edit_host',p_host,true);
  perform set_config('mdf.edit_pid',p_pid::text,true);
  return query select * from public.claim_job(p_worker);
end;
$$;

-- Serialize publication against recovery/reclaim. A request still in transit
-- after its claim ends can no longer publish that attempt's files.
create function public.save_video_edit(p_job uuid, p_attempt uuid, p_render uuid, p_files jsonb)
returns boolean language plpgsql set search_path='' as $$
begin
  perform 1 from public.jobs where id=p_job and edit_attempt=p_attempt
    and not edit_save_closed and status='running' and stage='video_edit' and payload->>'edit_render_id'=p_render::text
    for update;
  if not found then return false; end if;
  if p_files is null then
    -- Only authorize deletion if the save has not won the job lock.
    if exists (select 1 from public.renders where id=p_render and path is not null) then
      return false;
    end if;
    update public.jobs set edit_save_closed=true where id=p_job;
    return true;
  end if;
  update public.renders set path=p_files->>'path', preview_path=p_files->>'preview_path',
    edit_has_history=true, edit_warnings=array(select jsonb_array_elements_text(p_files->'edit_warnings')),
    subtitle_path=p_files->>'subtitle_path', interchange_path=p_files->>'interchange_path'
    where id=p_render and kind='edit' and path is null;
  return found;
end;
$$;
revoke all on function public.claim_worker_job(text,text,integer,text), public.save_video_edit(uuid,uuid,uuid,jsonb) from public, anon, authenticated, mdf_web, mdf_auth, service_role;
grant execute on function public.claim_worker_job(text,text,integer,text), public.save_video_edit(uuid,uuid,uuid,jsonb) to service_role;

create or replace function ops._video_edit(p_ctx jsonb, p_version uuid, operation text, params jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare a record; data jsonb; err jsonb; detail text; v_actor_key text; owned_version public.versions%rowtype; idem public.idempotency_keys%rowtype; jid uuid; source_id uuid; source_has_history boolean; output_id uuid;
begin
  perform ops._enter();
  select null::uuid user_id,null::text actor_kind,null::uuid token_id,false remote into a;
  begin
    select * into a from ops._actor(p_ctx);
    v_actor_key := a.actor_kind||':'||coalesce(a.token_id,a.user_id)::text;
    if not ('create'=any(a.scopes)) then raise exception 'admin required'; end if;
    if a.actor_kind = 'session' then
      if a.remote then raise exception 'admin required'; end if;
    else
      if coalesce(length(p_ctx->>'idempotency_key'),0)=0 then raise exception 'idempotency key required' using errcode='MDF01'; end if;
    end if;
    select * into owned_version from public.versions where id=p_version and owner_id=a.user_id for update;
    if not found then raise exception 'owned version required'; end if;
    if owned_version.test_run <> a.test_mode then raise exception 'test rule required' using errcode='MDF04'; end if;
    if p_ctx ? 'idempotency_key' then
      if length(p_ctx->>'idempotency_key') not between 8 and 100 or coalesce(p_ctx->>'request_hash','')='' then raise exception 'invalid idempotency input'; end if;
      insert into public.idempotency_keys(actor_key,key,request_hash,state) values(v_actor_key,p_ctx->>'idempotency_key',p_ctx->>'request_hash','in_flight') on conflict do nothing;
      select * into idem from public.idempotency_keys i where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' for update;
      if found then
        if idem.request_hash <> p_ctx->>'request_hash' then
          insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote) values(a.user_id,a.actor_kind,a.token_id,operation,coalesce(p_ctx->>'request_hash',''),'error','idempotency_mismatch',a.remote);
          perform ops._enter();
          return jsonb_build_object('ok',false,'code','idempotency_mismatch','message','Idempotency key used for another request');
        end if;
        if idem.state='done' then
          insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote) values(a.user_id,a.actor_kind,a.token_id,operation,coalesce(p_ctx->>'request_hash',''),'ok',null,a.remote);
          perform ops._enter(); return idem.response;
        end if;
      end if;
    end if;
    perform set_config('request.jwt.claim.sub',a.user_id::text,true);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',a.user_id,'role','authenticated')::text,true);
    if auth.uid() is distinct from a.user_id then raise exception 'claim required' using errcode='MDF03'; end if;
    perform set_config('mdf.job_ctx',jsonb_build_object('token_id',a.token_id,'run_id',p_ctx->>'run_id','fake_providers',a.test_mode)::text,true);
    if operation is null or operation not in ('video_captions','video_reframe','video_loudness',
        'video_target','video_short','video_preset','video_export_interchange','video_timeline','video_render','video_check','video_undo','video_redo') then
      raise exception 'invalid video edit';
    end if;
    if owned_version.status not in ('audio_ready','video_review','approved','publishing','published') then
      raise exception 'rendered video required';
    end if;
    select id,edit_has_history into source_id,source_has_history from public.renders
      where owner_id=a.user_id and version_id=p_version and path is not null
        and (case when operation in ('video_render','video_check','video_undo','video_redo') then
          kind='edit' and id=(params->>'source_render_id')::uuid
        when params ? 'source_render_id' then
          id=(params->>'source_render_id')::uuid and
            (kind in ('master','visualizer') or (kind='edit' and right(path,4)='.mp4'))
        else (kind='master' and render_attempt=owned_version.render_attempt) or kind='visualizer' end)
      order by (kind='master') desc, created_at desc, id limit 1;
    if source_id is null then raise exception 'rendered video required'; end if;
    if operation in ('video_render','video_check','video_undo','video_redo') and not source_has_history then
      raise exception 'edit history required';
    end if;
    -- The version row lock serializes the allocation of edit numbers.
    if (select count(*) from public.renders r where r.version_id=p_version and r.kind='edit'
        and (r.path is not null or exists (
          select 1 from public.jobs j where j.version_id=p_version and j.stage='video_edit'
            and j.status in ('queued','running') and j.payload->>'edit_render_id'=r.id::text
        ))) >= 32 then
      raise exception 'too many video edits (32 per version)';
    end if;
    insert into public.renders(owner_id,version_id,kind,render_attempt)
      select a.user_id,p_version,'edit',coalesce(max(render_attempt),0)+1
        from public.renders where version_id=p_version and kind='edit'
      returning id into output_id;
    insert into public.jobs(owner_id,version_id,stage,idempotency_key,payload)
      values(a.user_id,p_version,'video_edit','video_edit:'||output_id,
        jsonb_strip_nulls(jsonb_build_object('operation',operation,'params',params - 'source_render_id','render_id',source_id,
          'take_id',owned_version.chosen_take_id,'edit_render_id',output_id)))
      returning id into jid;
    if exists (select 1 from public.jobs where id=jid and status='queued') then
      perform ops.reserve_job(jid);
    end if;
    select jsonb_build_object('jobs',jsonb_build_array(jsonb_build_object('job_id',j.id,'version_id',j.version_id,'stage',j.stage)))
      into data from public.jobs j where j.owner_id=a.user_id and j.id=jid;
    update public.idempotency_keys i set state='done',response=jsonb_build_object('ok',true,'data',data)
      where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' and i.request_hash=p_ctx->>'request_hash';
  exception when others then
    get stacked diagnostics detail = pg_exception_detail;
    err := ops.map_error(sqlstate,sqlerrm);
    delete from public.idempotency_keys i where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' and i.request_hash=p_ctx->>'request_hash' and i.state='in_flight';
    insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote)
      values(a.user_id,coalesce(a.actor_kind,'unknown'),a.token_id,operation,coalesce(p_ctx->>'request_hash',''),'error',err->>'code',coalesce(a.remote,false));
    perform ops._enter();
    return jsonb_build_object('ok',false,'code',err->>'code','message',case when err->>'code'='internal' then 'Internal error'
        when sqlerrm='edit history required' then 'edit_no_history' else sqlerrm end,
      'details',jsonb_build_object('reason',err->>'reason') || case when detail like '{%' then detail::jsonb else '{}'::jsonb end);
  end;
  insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,remote)
    values(a.user_id,a.actor_kind,a.token_id,operation,coalesce(p_ctx->>'request_hash',''),'ok',a.remote);
  perform ops._enter();
  return jsonb_build_object('ok',true,'data',data);
end;
$$;
