create table public.timeline_drafts (
 version_id uuid primary key references public.versions on delete cascade,
 source_id uuid not null references public.renders on delete cascade,
 revision integer not null,
 history jsonb not null
);
alter table public.timeline_drafts enable row level security;
revoke all on public.timeline_drafts from public, anon, authenticated, service_role, mdf_web, mdf_auth;

-- Serialize updates with the same version lock used to allocate edit renders.
create function ops.timeline_draft(p_ctx jsonb, p_version uuid, p_revision integer,
 p_source uuid, p_history jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a record; v public.versions%rowtype; d public.timeline_drafts%rowtype; source uuid; timing jsonb;
begin
 perform ops._enter();
 select * into a from ops._actor(p_ctx);
 if a.actor_kind <> 'session' or a.remote or not ('create'=any(a.scopes)) then
   return jsonb_build_object('ok',false,'code','forbidden_scope','message','Unavailable');
 end if;
 select * into v from public.versions where id=p_version and owner_id=a.user_id for update;
 if not found then return jsonb_build_object('ok',false,'code','not_found','message','Unavailable'); end if;
 select * into d from public.timeline_drafts where version_id=v.id;
 select r.id into source from public.renders r where r.owner_id=v.owner_id and r.version_id=v.id and r.path is not null
   and (case when d.source_id is not null then r.id=d.source_id else
   (r.kind='master' and r.render_attempt=v.render_attempt) or r.kind='visualizer' end)
   order by (r.kind='master') desc,r.created_at desc,r.id limit 1;
 if p_history is not null then
   if source is null or source is distinct from p_source or p_revision is distinct from coalesce(d.revision,0) then
     return jsonb_build_object('ok',false,'code','validation','message','Draft changed');
   end if;
   insert into public.timeline_drafts values(v.id,source,p_revision+1,p_history)
    on conflict(version_id) do update set revision=excluded.revision,history=excluded.history returning * into d;
 end if;
 select lyric_timing into timing from public.takes where id=v.chosen_take_id and version_id=v.id and owner_id=v.owner_id;
 return jsonb_build_object('ok',true,'data',jsonb_build_object('source',source,'revision',coalesce(d.revision,0),'history',d.history,'timing',timing));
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
language sql security definer set search_path='' as $$
 select ops._video_edit(p_ctx,p_version,'video_timeline',params)
$$;
revoke all on function ops.video_timeline(jsonb,uuid,jsonb) from public, anon, authenticated, service_role, mdf_auth;
grant execute on function ops.video_timeline(jsonb,uuid,jsonb) to mdf_web;
