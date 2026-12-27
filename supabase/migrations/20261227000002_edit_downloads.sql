alter table public.renders add column edit_warnings text[] not null default '{}';

-- Older completed jobs already have the full file in the edit workspace.
update public.jobs set result = jsonb_set(result, '{edit,download_path}',
  to_jsonb('edit-files/' || (result#>>'{edit,render_id}')))
where stage='video_edit' and result#>>'{edit,render_id}' is not null;

create or replace function ops.edit_get(p_ctx jsonb, p_job uuid) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare response jsonb;
begin
  response := ops.job_status(p_ctx, p_job, null);
  if response->>'ok' <> 'true' then return response; end if;
  if response#>>'{data,job,stage}' <> 'video_edit' then
    return jsonb_build_object('ok',false,'code','not_found','message','Edit not found');
  end if;
  select jsonb_build_object('render_id',r.id,'preview_path',r.preview_path,
    'download_path','edit-files/'||r.id,'warnings',to_jsonb(r.edit_warnings),
    'subtitle_path',r.subtitle_path,'interchange_path',r.interchange_path) into response
  from public.jobs j join public.renders r on r.id=(j.payload->>'edit_render_id')::uuid
    and r.version_id=j.version_id and r.owner_id=j.owner_id and r.kind='edit'
  where j.id=p_job and j.status='done' and r.preview_path is not null;
  return jsonb_build_object('ok',true,'data',jsonb_build_object('edit',response));
end;
$$;
