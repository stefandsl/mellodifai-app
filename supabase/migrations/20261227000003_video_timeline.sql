create table public.timeline_drafts (
 version_id uuid primary key references public.versions on delete cascade,
 source_id uuid references public.renders on delete set null,
 revision integer not null,
 history jsonb not null
);
alter table public.timeline_drafts enable row level security;
revoke all on public.timeline_drafts from public, anon, authenticated, service_role, mdf_web, mdf_auth;

-- Serialize updates with the same version lock used to allocate edit renders.
create function ops.timeline_draft(p_ctx jsonb, p_version uuid, p_revision integer,
 p_source uuid, p_history jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare a record; v public.versions%rowtype; d public.timeline_drafts%rowtype; source uuid; source_path text; latest_job uuid; timing jsonb;
begin
 perform ops._enter();
 select * into a from ops._actor(p_ctx);
 if a.actor_kind <> 'session' or a.remote or not ('create'=any(a.scopes)) then
   return jsonb_build_object('ok',false,'code','forbidden_scope','message','Unavailable');
 end if;
 select * into v from public.versions where id=p_version and owner_id=a.user_id for update;
 if not found then return jsonb_build_object('ok',false,'code','not_found','message','Unavailable'); end if;
 if v.test_run <> a.test_mode then return jsonb_build_object('ok',false,'code','forbidden_scope','details',jsonb_build_object('reason','test_rule'),'message','Unavailable'); end if;
 select * into d from public.timeline_drafts where version_id=v.id;
 select r.id,r.path into source,source_path from public.renders r where r.owner_id=v.owner_id and r.version_id=v.id and r.path is not null
   and ((r.kind='master' and r.render_attempt=v.render_attempt) or r.kind='visualizer')
   order by (r.kind='master') desc,r.created_at desc,r.id limit 1;
 if p_history is not null then
   if source is null or source is distinct from p_source or p_revision is distinct from coalesce(d.revision,0) then
     return jsonb_build_object('ok',false,'code','validation','message','Draft changed');
   end if;
   insert into public.timeline_drafts values(v.id,source,p_revision+1,p_history)
    on conflict(version_id) do update set source_id=excluded.source_id,revision=excluded.revision,history=excluded.history returning * into d;
 end if;
 select id into latest_job from public.jobs where owner_id=v.owner_id and version_id=v.id and stage='video_edit' and payload->>'operation'='video_timeline' order by created_at desc,id desc limit 1;
 select lyric_timing into timing from public.takes where id=v.chosen_take_id and version_id=v.id and owner_id=v.owner_id;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('source',source,'bound_source',d.source_id,'path',source_path,'project',v.project_id,'lang',v.lang,'job',latest_job,'revision',coalesce(d.revision,0),'history',d.history,'timing',timing));
end; $$;
revoke all on function ops.timeline_draft(jsonb,uuid,integer,uuid,jsonb) from public, anon, authenticated, service_role, mdf_auth;
grant execute on function ops.timeline_draft(jsonb,uuid,integer,uuid,jsonb) to mdf_web;

-- Extend the shared job allocator's closed operation list.
do $$
declare original text := pg_get_functiondef('ops._video_edit(jsonb,uuid,text,jsonb)'::regprocedure);
 updated text := replace(original,'''video_preset'',''video_export_interchange'')','''video_preset'',''video_export_interchange'',''video_timeline'')');
begin
 if updated=original then raise exception 'Missing video edit operation list'; end if;
 execute updated;
end; $$;

create function ops.video_timeline(p_ctx jsonb,p_version uuid,params jsonb) returns jsonb
language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare draft jsonb;
begin
 -- Recheck the binding under the allocator's version lock.
 draft := ops.timeline_draft(p_ctx,p_version,null,null,null);
 if not (draft->>'ok')::boolean then return draft; end if;
 if draft#>>'{data,source}' is distinct from params->>'source_render_id'
    or draft#>>'{data,bound_source}' is distinct from params->>'source_render_id'
    or draft#>'{data,history}' is distinct from params->'history' then
   return jsonb_build_object('ok',false,'code','validation','message','Draft changed');
 end if;
 return ops._video_edit(p_ctx,p_version,'video_timeline',params);
end;
$$;
revoke all on function ops.video_timeline(jsonb,uuid,jsonb) from public, anon, authenticated, service_role, mdf_auth;
grant execute on function ops.video_timeline(jsonb,uuid,jsonb) to mdf_web;
