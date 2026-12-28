-- Each owner publishes against one YouTube budget. Keep worker counters as
-- telemetry and carry all of today's reservations across the upgrade.
lock table public.workers in share row exclusive mode;
alter table public.profiles
  add column youtube_quota_day date,
  add column youtube_uploads_today bigint not null default 0;

update public.profiles p
set youtube_quota_day = totals.day, youtube_uploads_today = totals.uploads
from (
  select owner_id, youtube_quota_day as day, sum(youtube_uploads_today) as uploads
  from public.workers
  where youtube_quota_day = (now() at time zone 'America/Los_Angeles')::date
  group by owner_id, youtube_quota_day
) totals
where p.id = totals.owner_id;

create or replace function public.reserve_youtube_upload(p_worker text) returns boolean
language plpgsql security definer set search_path='' as $$
declare quota_day date := (now() at time zone 'America/Los_Angeles')::date;
  quota_owner uuid;
begin
  select owner_id into quota_owner from public.workers where id=p_worker for update;
  if not found then return false; end if;
  update public.profiles
    set youtube_uploads_today=case when youtube_quota_day=quota_day then youtube_uploads_today+1 else 1 end,
        youtube_quota_day=quota_day
    where id=quota_owner and (youtube_quota_day is distinct from quota_day or youtube_uploads_today<4);
  if not found then return false; end if;

  update public.workers
    set youtube_uploads_today=case when youtube_quota_day=quota_day then youtube_uploads_today+1 else 1 end,
        youtube_quota_day=quota_day
    where id=p_worker;
  return true;
end; $$;

create or replace function public.release_youtube_upload(p_publication uuid,p_worker text,p_error text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.publications;
begin
  select * into p from public.publications where id=p_publication for update;
  if not found or p.upload_state <> 'uploading' then raise exception 'upload reservation required'; end if;
  if p.upload_worker_id is distinct from p_worker then raise exception 'reservation worker mismatch'; end if;
  update public.publications set upload_state='pending', metadata=jsonb_set(metadata,'{upload_error}',to_jsonb(coalesce(p_error,'upload failed')),true) where id=p.id;
  update public.workers set youtube_uploads_today=greatest(0,youtube_uploads_today-1) where id=p_worker and owner_id=p.owner_id and youtube_quota_day=p.upload_quota_day;
  update public.profiles set youtube_uploads_today=greatest(0,youtube_uploads_today-1) where id=p.owner_id and youtube_quota_day=p.upload_quota_day;
end; $$;

create or replace function public.resolve_upload(p_publication uuid,p_uploaded boolean,p_video_id text default null) returns void
language plpgsql security definer set search_path='' as $$
declare p public.publications;
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then raise exception 'admin required'; end if;
  select pub.* into p from public.publications pub where pub.id=p_publication and pub.owner_id=auth.uid() for update;
  if not found or p.upload_state <> 'uploading' or p_uploaded is null then raise exception 'uploading publication required'; end if;
  if exists(select 1 from public.jobs j join public.renders r on r.version_id=j.version_id where r.id=p.render_id and j.status in ('queued','running')) then raise exception 'job already active'; end if;
  if p_uploaded then
    if coalesce(length(btrim(p_video_id)),0)=0 or p_video_id !~ '^[A-Za-z0-9_-]+$' then raise exception 'video id required'; end if;
    update public.publications set upload_state='uploaded',youtube_video_id=btrim(p_video_id),privacy='private',privacy_applied='private' where id=p.id;
  else
    update public.publications set upload_state='pending' where id=p.id;
    update public.workers set youtube_uploads_today=greatest(0,youtube_uploads_today-1) where id=p.upload_worker_id and owner_id=p.owner_id and youtube_quota_day=p.upload_quota_day;
    update public.profiles set youtube_uploads_today=greatest(0,youtube_uploads_today-1) where id=p.owner_id and youtube_quota_day=p.upload_quota_day;
  end if;
end; $$;
