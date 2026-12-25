do $$
declare definition text;
begin
  select pg_get_constraintdef(c.oid) into definition from pg_constraint c
  where c.conrelid = 'public.jobs'::regclass and c.conname = 'jobs_stage_check';
  if definition is null then raise exception 'jobs_stage_check missing'; end if;
  execute 'alter table public.jobs drop constraint jobs_stage_check';
  execute format('alter table public.jobs add constraint jobs_stage_check check ((%s) or stage = %L)',
    substring(definition from 8 for length(definition) - 8), 'video_edit');
end; $$;

alter table public.renders drop constraint renders_kind_check;
alter table public.renders add constraint renders_kind_check check (kind in ('master','hook','visualizer','edit'));
alter table public.renders add column subtitle_path text;
create unique index renders_edit_version on public.renders(version_id,render_attempt) where kind='edit';

create function ops._video_edit(p_ctx jsonb, p_version uuid, operation text, params jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare a record; data jsonb; err jsonb; detail text; v_actor_key text; owned_version public.versions%rowtype; idem public.idempotency_keys%rowtype; jid uuid; source_id uuid; output_id uuid;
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
        'video_target','video_short','video_preset','video_export_interchange') then
      raise exception 'invalid video edit';
    end if;
    if owned_version.status not in ('audio_ready','video_review','approved','publishing','published') then
      raise exception 'rendered video required';
    end if;
    select id into source_id from public.renders
      where owner_id=a.user_id and version_id=p_version and path is not null
        and ((kind='master' and render_attempt=owned_version.render_attempt) or kind='visualizer')
      order by (kind='master') desc, created_at desc, id limit 1;
    if source_id is null then raise exception 'rendered video required'; end if;
    -- The version row lock serializes the allocation of edit numbers.
    insert into public.renders(owner_id,version_id,kind,render_attempt)
      select a.user_id,p_version,'edit',coalesce(max(render_attempt),0)+1
        from public.renders where version_id=p_version and kind='edit'
      returning id into output_id;
    insert into public.jobs(owner_id,version_id,stage,idempotency_key,payload)
      values(a.user_id,p_version,'video_edit','video_edit:'||output_id,
        jsonb_strip_nulls(jsonb_build_object('operation',operation,'params',params,'render_id',source_id,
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
    return jsonb_build_object('ok',false,'code',err->>'code','message',case when err->>'code'='internal' then 'Internal error' else sqlerrm end,
      'details',jsonb_build_object('reason',err->>'reason') || case when detail like '{%' then detail::jsonb else '{}'::jsonb end);
  end;
  insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,remote)
    values(a.user_id,a.actor_kind,a.token_id,operation,coalesce(p_ctx->>'request_hash',''),'ok',a.remote);
  perform ops._enter();
  return jsonb_build_object('ok',true,'data',data);
end;
$$;
revoke all on function ops._video_edit(jsonb,uuid,text,jsonb) from public, anon, authenticated, service_role, mdf_auth, mdf_web;
grant execute on function ops._video_edit(jsonb,uuid,text,jsonb) to service_role;

create function ops.video_captions(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_captions',params)
$$;
revoke all on function ops.video_captions(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_captions(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_reframe(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_reframe',params)
$$;
revoke all on function ops.video_reframe(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_reframe(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_loudness(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_loudness',params)
$$;
revoke all on function ops.video_loudness(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_loudness(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_target(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_target',params)
$$;
revoke all on function ops.video_target(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_target(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_short(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_short',params)
$$;
revoke all on function ops.video_short(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_short(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_preset(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_preset',params)
$$;
revoke all on function ops.video_preset(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_preset(jsonb,uuid,jsonb) to mdf_web;

create function ops.video_export_interchange(p_ctx jsonb, p_version uuid, params jsonb) returns jsonb
language sql security definer set search_path='' set timezone='UTC' as $$
  select ops._video_edit(p_ctx,p_version,'video_export_interchange',params)
$$;
revoke all on function ops.video_export_interchange(jsonb,uuid,jsonb) from public, anon, authenticated, mdf_auth, service_role;
grant execute on function ops.video_export_interchange(jsonb,uuid,jsonb) to mdf_web;
