alter table public.section_edits
  drop constraint section_edits_engine_check,
  add constraint section_edits_engine_check check (engine in ('kie','ace-step','motion')),
  add column motion_prompt text,
  add column motion_render_id uuid references public.renders(id),
  add column motion_original_preview text;

create or replace function ops.motion_range_regenerate(p_ctx jsonb, p_version uuid, p_range jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare a record; data jsonb; err jsonb; detail text; v_actor_key text; owned_version public.versions%rowtype;
  idem public.idempotency_keys%rowtype; ids jsonb; e uuid; t public.takes; first_frame integer; last_frame integer; frames integer; picture public.renders;
begin
  perform ops._enter();
  select null::uuid user_id,null::text actor_kind,null::uuid token_id,false remote into a;
  begin
    select * into a from ops._actor(p_ctx);
    v_actor_key := a.actor_kind||':'||coalesce(a.token_id,a.user_id)::text;
    if a.actor_kind = 'session' then
      if a.remote then raise exception 'admin required'; end if;
    else
      if not ('create'=any(a.scopes)) then raise exception 'admin required'; end if;
      if coalesce(length(p_ctx->>'idempotency_key'),0)=0 then raise exception 'idempotency key required' using errcode='MDF01'; end if;
    end if;
    select v.* into owned_version from public.versions v where v.id=p_version and v.owner_id=a.user_id for update of v;
    if not found then raise exception 'owned song required'; end if;
    if owned_version.test_run <> a.test_mode then raise exception 'test rule required' using errcode='MDF04'; end if;
    if p_ctx ? 'idempotency_key' then
      if length(p_ctx->>'idempotency_key') not between 8 and 100 or coalesce(p_ctx->>'request_hash','')='' then raise exception 'invalid idempotency input'; end if;
      insert into public.idempotency_keys(actor_key,key,request_hash,state) values(v_actor_key,p_ctx->>'idempotency_key',p_ctx->>'request_hash','in_flight') on conflict do nothing;
      select * into idem from public.idempotency_keys i where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' for update;
      if found then
        if idem.request_hash <> p_ctx->>'request_hash' then
          insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote) values(a.user_id,a.actor_kind,a.token_id,'motion_range_regenerate',coalesce(p_ctx->>'request_hash',''),'error','idempotency_mismatch',a.remote);
          perform ops._enter();
          return jsonb_build_object('ok',false,'code','idempotency_mismatch','message','Idempotency key used for another request');
        end if;
        if idem.state='done' then
          insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote) values(a.user_id,a.actor_kind,a.token_id,'motion_range_regenerate',coalesce(p_ctx->>'request_hash',''),'ok',null,a.remote);
          perform ops._enter(); return idem.response;
        end if;
      end if;
    end if;
    perform set_config('request.jwt.claim.sub',a.user_id::text,true);
    perform set_config('request.jwt.claim.role','authenticated',true);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',a.user_id,'role','authenticated')::text,true);
    if auth.uid() is distinct from a.user_id then raise exception 'claim required' using errcode='MDF03'; end if;
    perform set_config('mdf.job_ctx',jsonb_build_object('token_id',a.token_id,'run_id',p_ctx->>'run_id','fake_providers',a.test_mode)::text,true);
    if not coalesce(jsonb_typeof(p_range->'start_sample')='number' and jsonb_typeof(p_range->'end_sample')='number'
      and (p_range->>'start_sample') ~ '^[0-9]{1,9}$' and (p_range->>'end_sample') ~ '^[0-9]{1,9}$',false)
      then raise exception 'invalid sample range'; end if;
    first_frame := (p_range->>'start_sample')::integer;
    last_frame := (p_range->>'end_sample')::integer;
    select * into t from public.takes where id=(p_range->>'take_id')::uuid and version_id=p_version
      and owner_id=a.user_id and generation=owned_version.generation_count and audio_preview_path is not null;
    if not found or not public.rewrite_allowed_status(owned_version.status) then raise exception 'current take with audio required'; end if;
    frames := t.duration_samples;

    if not coalesce(first_frame >= 0 and first_frame < last_frame and last_frame <= frames and frames <= 172800000, false)
      then raise exception 'invalid sample range'; end if;
    if not coalesce(length(trim(p_range->>'prompt')) between 1 and 2000,false) then raise exception 'motion prompt required'; end if;
    select * into picture from public.renders where version_id=p_version and owner_id=a.user_id and kind='master'
      and render_attempt=owned_version.render_attempt and path is not null and preview_path is not null order by created_at desc limit 1;
    if not found then raise exception 'render the source picture first'; end if;
    if exists(select 1 from public.jobs where version_id=p_version and stage='replace_section' and status in ('queued','running'))
      then raise exception 'wait for the running step'; end if;
    insert into public.section_edits(owner_id,version_id,take_id,engine,motion_prompt,motion_render_id,motion_original_preview,start_sample,end_sample,start_s,end_s,duration_s,
      section_lines,section_lyrics,full_lyrics,old_lyrics)
    values(a.user_id,p_version,t.id,'motion',trim(p_range->>'prompt'),picture.id,coalesce(t.source->>'motion_preview',picture.preview_path),first_frame,last_frame,floor(first_frame/480.0)/100,ceil(last_frame/480.0)/100,
      ceil(frames/480.0)/100,array(select jsonb_array_elements_text(p_range->'lines')::integer),p_range->>'section',
      coalesce(t.lyrics,owned_version.lyric_pack->>'lyrics',''),coalesce(t.lyrics,owned_version.lyric_pack->>'lyrics','')) returning id into e;
    insert into public.jobs(owner_id,version_id,stage,idempotency_key,payload) values(a.user_id,p_version,
      'replace_section','replace_section:'||e,jsonb_build_object('edit_id',e,'take_id',t.id));
    data := jsonb_build_object('edit_id',e);
    ids := coalesce(nullif(current_setting('mdf.job_ids',true),''),'[]')::jsonb;
    select jsonb_build_object('jobs',coalesce(jsonb_agg(jsonb_build_object('job_id',j.id,'version_id',j.version_id,'stage',j.stage) order by j.created_at,j.id),'[]'::jsonb)) || coalesce(data,'{}'::jsonb)
      into data from public.jobs j where j.owner_id=a.user_id and j.id in (select value::uuid from jsonb_array_elements_text(ids));
    update public.idempotency_keys i set state='done',response=jsonb_build_object('ok',true,'data',data)
      where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' and i.request_hash=p_ctx->>'request_hash';
  exception when others then
    get stacked diagnostics detail = pg_exception_detail;

    err := ops.map_error(sqlstate,sqlerrm);
    delete from public.idempotency_keys i where i.actor_key=v_actor_key and i.key=p_ctx->>'idempotency_key' and i.request_hash=p_ctx->>'request_hash' and i.state='in_flight';
    insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,error_code,remote)
      values(a.user_id,coalesce(a.actor_kind,'unknown'),a.token_id,'motion_range_regenerate',coalesce(p_ctx->>'request_hash',''),'error',err->>'code',coalesce(a.remote,false));
    perform ops._enter();
    return jsonb_build_object('ok',false,'code',err->>'code','message',case when err->>'code'='internal' then 'Internal error' else sqlerrm end,
      'details',jsonb_strip_nulls(jsonb_build_object('reason',err->>'reason')) || case when sqlstate='MDF02' and sqlerrm like 'cap_exceeded:%' then jsonb_build_object('scope',split_part(sqlerrm,':',2),'provider',split_part(sqlerrm,':',3),'unit',split_part(sqlerrm,':',4),'period',split_part(sqlerrm,':',5)) else '{}'::jsonb end || case when detail like '{%' then detail::jsonb else '{}'::jsonb end);
  end;
  insert into public.audit_log(owner_id,actor_kind,token_id,operation,args_hash,result,remote)
    values(a.user_id,a.actor_kind,a.token_id,'motion_range_regenerate',coalesce(p_ctx->>'request_hash',''),'ok',a.remote);
  perform ops._enter();
  return jsonb_build_object('ok',true,'data',data);
end;
$$;
revoke execute on function ops.motion_range_regenerate(jsonb,uuid,jsonb) from public, anon, authenticated;
grant execute on function ops.motion_range_regenerate(jsonb,uuid,jsonb) to mdf_web;

create or replace function public.keep_section_edit(p_edit uuid, p_alternative integer) returns uuid
language plpgsql security definer set search_path='' as $$
declare e public.section_edits; v public.versions; src public.takes; alt jsonb; new_take uuid; next_number integer; sibling record;
begin
  select * into e from public.section_edits where id = p_edit and owner_id = auth.uid() for update;
  if not found then raise exception 'owned rewrite required'; end if;
  v := public.web_version(e.version_id);
  if e.kept_take_id is not null then raise exception 'rewrite already kept'; end if;
  if e.discarded_at is not null then raise exception 'rewrite discarded'; end if;
  if not public.rewrite_allowed_status(v.status) then raise exception 'song not ready for a rewrite'; end if;
  alt := e.alternatives -> p_alternative;
  if p_alternative is null or p_alternative < 0 or alt is null or coalesce(alt->>'path', '') = '' then
    raise exception 'alternative not found';
  end if;
  select * into src from public.takes where id = e.take_id and generation = v.generation_count;
  if not found then raise exception 'the song has new takes since this rewrite'; end if;
  select coalesce(max(take_number), 0) + 1 into next_number from public.takes
  where version_id = v.id and generation = v.generation_count;
  insert into public.takes(owner_id, version_id, generation, take_number, engine, audio_preview_path,
    duration_samples, cover_path, kie_task_id, kie_audio_id, lyrics, lyric_timing, source)
  values (auth.uid(), v.id, v.generation_count, next_number, case when e.engine='motion' then src.engine else e.engine end, alt->>'path', (alt->>'duration_samples')::integer, src.cover_path,
    nullif(alt->>'kie_task_id', ''), nullif(alt->>'kie_audio_id', ''), e.full_lyrics,
    case when jsonb_typeof(alt->'lyric_timing') = 'object' then alt->'lyric_timing' end,
    jsonb_build_object('kind', case when e.engine='motion' then 'motion' else 'replace' end, 'from_take_id', src.id, 'edit_id', e.id,
      'start', e.start_s, 'end', e.end_s, 'alternative', p_alternative) || case when e.engine='motion' then jsonb_build_object('motion_preview',alt->>'motion_preview','base_edit',alt->>'base_edit',
        'audio_take',coalesce(src.source->>'audio_take',src.id::text)) else '{}'::jsonb end)
  returning id into new_take;
  -- Keep the other range candidates in the take picker for later comparisons.
  if e.start_sample is not null and e.engine <> 'motion' then
    for sibling in select value as candidate, ordinality-1 as idx
      from jsonb_array_elements(e.alternatives) with ordinality where ordinality-1 <> p_alternative
    loop
      next_number := next_number + 1;
      insert into public.takes(owner_id,version_id,generation,take_number,engine,audio_preview_path,
        duration_samples,cover_path,lyrics,lyric_timing,source)
      values(auth.uid(),v.id,v.generation_count,next_number,case when e.engine='motion' then src.engine else e.engine end,sibling.candidate->>'path',
        (sibling.candidate->>'duration_samples')::integer,src.cover_path,e.full_lyrics,sibling.candidate->'lyric_timing',
        jsonb_build_object('kind','replace','from_take_id',src.id,'edit_id',e.id,
          'start',e.start_s,'end',e.end_s,'alternative',sibling.idx));
    end loop;
  end if;
  -- The original keeps the lyrics it sings, so choosing it again brings them back.
  update public.takes set lyrics = e.old_lyrics where id = src.id and lyrics is null;
  update public.section_edits set kept_take_id = new_take where id = e.id;
  if v.status <> 'takes_review' then
    update public.versions
    set chosen_take_id = new_take,
        lyric_pack = case when lyric_pack is null then null
          else jsonb_set(lyric_pack, '{lyrics}', to_jsonb(e.full_lyrics)) end
    where id = v.id;
  end if;
  return new_take;
end; $$;
