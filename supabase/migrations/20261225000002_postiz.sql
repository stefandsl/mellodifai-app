alter table public.publish_destinations add column retry_allowed boolean not null default false;

create or replace function ops._publish_do(p_actor jsonb, p_op text, p_args jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  uid uuid := (p_actor->>'user_id')::uuid;
  v_kind text := p_actor->>'kind';
  test boolean := coalesce((p_actor->>'test_mode')::boolean,false);
  s public.publish_schedules; d public.publish_destinations; v public.versions; r public.renders;
  ap public.approval_requests; rl public.publish_rules; pub public.publications;
  v_platform text; v_slot timestamptz; v_draft jsonb; v_sid uuid; v_hash text; v_missing integer;
  v_blocked_at timestamptz; v_price numeric; v_chapters text;
begin
  -- Owner settings: standing rules and the pending approval cards.
  if p_op = 'publish_rules_list' then
    return jsonb_build_object(
      'rules',coalesce((select jsonb_agg(jsonb_build_object('rule_id',x.id,'platform',x.platform,'max_price_eur',x.max_price_eur,
        'require_veto_hours',x.require_veto_hours,'active',x.active,'created_at',x.created_at) order by x.platform,x.created_at)
        from public.publish_rules x where x.owner_id=uid),'[]'::jsonb),
      'approvals',coalesce((select jsonb_agg(ops._publish_view(a2.schedule_id) order by a2.created_at)
        from public.approval_requests a2 join public.publish_schedules s2 on s2.id=a2.schedule_id
        join public.versions v2 on v2.id=s2.version_id
        where a2.owner_id=uid and a2.state='pending' and a2.expires_at>now() and v2.test_run=test),'[]'::jsonb));
  elsif p_op = 'publish_rule_save' then
    v_platform := p_args#>>'{rule,platform}';
    if v_platform is null or v_platform not in ('youtube','tiktok','instagram','facebook','linkedin','x','threads','pinterest','bluesky') then
      raise exception 'invalid platform';
    end if;
    if jsonb_typeof(p_args#>'{rule,max_price_eur}') is distinct from 'number' or (p_args#>>'{rule,max_price_eur}')::numeric < 0
      or jsonb_typeof(p_args#>'{rule,require_veto_hours}') is distinct from 'number'
      or (p_args#>>'{rule,require_veto_hours}')::numeric not between 1 and 168
      or (p_args#>>'{rule,require_veto_hours}')::numeric <> trunc((p_args#>>'{rule,require_veto_hours}')::numeric)
      or jsonb_typeof(p_args#>'{rule,active}') is distinct from 'boolean' then
      raise exception 'invalid rule';
    end if;
    if p_args#>>'{rule,rule_id}' is not null then
      update public.publish_rules set platform=v_platform,max_price_eur=(p_args#>>'{rule,max_price_eur}')::numeric,
        require_veto_hours=(p_args#>>'{rule,require_veto_hours}')::integer,active=(p_args#>>'{rule,active}')::boolean,updated_at=now()
        where id=(p_args#>>'{rule,rule_id}')::uuid and owner_id=uid returning * into rl;
      if not found then raise exception 'owned rule required'; end if;
    else
      insert into public.publish_rules(owner_id,platform,max_price_eur,require_veto_hours,active)
        values(uid,v_platform,(p_args#>>'{rule,max_price_eur}')::numeric,(p_args#>>'{rule,require_veto_hours}')::integer,
          (p_args#>>'{rule,active}')::boolean) returning * into rl;
    end if;
    return jsonb_build_object('rule_id',rl.id);
  elsif p_op = 'publish_rule_delete' then
    delete from public.publish_rules where id=(p_args->>'rule_id')::uuid and owner_id=uid;
    if not found then raise exception 'owned rule required'; end if;
    return jsonb_build_object('rule_id',p_args->>'rule_id');
  elsif p_op = 'publish_status' then
    select * into v from public.versions where id=(p_args->>'version_id')::uuid and owner_id=uid and test_run=test;
    if not found then raise exception 'owned version required'; end if;
    return jsonb_build_object('version_id',v.id,'schedules',coalesce((select jsonb_agg(ops._publish_view(x.id) order by x.created_at desc,x.id)
      from (select id,created_at from public.publish_schedules where version_id=v.id and owner_id=uid
        order by created_at desc,id desc limit 20) x),'[]'::jsonb),
      -- Read-only: uploads the old flow scheduled with a YouTube publishAt (docs/agents-publishing.md).
      'legacy',coalesce((select jsonb_agg(jsonb_build_object('publication_id',p.id,'video_id',p.youtube_video_id,
          'privacy',p.privacy,'publish_at',p.publish_at,'upload_state',p.upload_state) order by p.created_at desc,p.id)
        from public.publications p join public.renders pr on pr.id=p.render_id
        where pr.version_id=v.id and p.owner_id=uid and (p.privacy='scheduled' or p.publish_at is not null)),'[]'::jsonb));
  elsif p_op in ('publish_plan','publish_postiz') then
    select * into v from public.versions where id=(p_args->>'version_id')::uuid and owner_id=uid and test_run=test for update;
    if not found then raise exception 'owned version required'; end if;
    if v.status not in ('approved','publishing','published') or v.trashed_at is not null then raise exception 'approved video required'; end if;
    select * into r from public.renders where version_id=v.id and owner_id=uid and kind='master'
      and render_attempt=v.render_attempt and approved_at is not null and path is not null
      order by created_at desc,id desc limit 1;
    if not found then raise exception 'approved video required'; end if;
    if p_op='publish_postiz' then
      if test then raise exception 'test token cannot publish to Postiz' using errcode='MDF04'; end if;
      if jsonb_typeof(p_args->'accounts') is distinct from 'array' or jsonb_array_length(p_args->'accounts') not between 1 and 9
        then raise exception 'invalid accounts'; end if;
      if exists (select 1 from jsonb_array_elements(p_args->'accounts') a
        where coalesce(a->>'platform','') not in ('youtube','instagram','facebook','linkedin','tiktok','threads','pinterest','bluesky','x')
        or coalesce(a->>'account_id','') !~ '^[A-Za-z0-9_-]{1,160}$'
        or (a->>'platform'='pinterest' and coalesce(a->>'board','') !~ '^[A-Za-z0-9_-]{1,160}$'))
        then raise exception 'invalid accounts'; end if;
      if exists (select 1 from public.publish_schedules prior join public.publish_destinations dest on dest.schedule_id=prior.id
        join jsonb_array_elements(p_args->'accounts') a on a->>'account_id'=dest.account_id
        where prior.render_id=r.id and dest.provider='postiz' and dest.handoff_at is not null)
        then raise exception 'destination already submitted'; end if;
    else
    if jsonb_typeof(p_args->'platforms') is distinct from 'array' or jsonb_array_length(p_args->'platforms') = 0 then
      raise exception 'invalid platform';
    end if;
    for v_platform in select jsonb_array_elements_text(p_args->'platforms') loop
      if v_platform not in ('youtube','tiktok','instagram','facebook','linkedin','x','threads','pinterest','bluesky') then
        raise exception 'invalid platform';
      end if;
      -- Owner decision 2026-11-19: YouTube only for now; the other platforms come later.
      if v_platform <> 'youtube' then raise exception 'platform must be youtube for now'; end if;
    end loop;
    end if;
    if exists (select 1 from public.publish_schedules where version_id=v.id
      and state in ('draft','awaiting_approval','scheduled','publishing','held')) then
      raise exception 'a publish plan is already open';
    end if;
    -- The old flow (admin_confirm_publication) may have scheduled the video with a YouTube
    -- publishAt or made it public: YouTube's own clock owns it, the app never plans it again.
    -- Only the current render attempt counts: an older video is another upload.
    if (p_op='publish_plan' or exists (select 1 from jsonb_array_elements(p_args->'accounts') a where a->>'platform'='youtube')) and exists (select 1 from public.publications p join public.renders pr on pr.id=p.render_id
      where pr.version_id=v.id and pr.render_attempt=v.render_attempt and (p.privacy in ('scheduled','public') or p.privacy_applied in ('scheduled','public')
        or p.publish_at is not null)) then
      raise exception 'video already scheduled or public on YouTube';
    end if;
    v_draft := ops._publish_draft_clean(coalesce(p_args->'draft','{}'::jsonb));
    if v_draft->>'title' = '' then
      v_draft := jsonb_set(v_draft,'{title}',to_jsonb(left(coalesce(nullif(btrim(v.display_title),''),
        nullif(btrim(v.lyric_pack->>'title'),''),'Senza titolo'),100)));
    end if;
    insert into public.publish_schedules(owner_id,version_id,render_id,created_via,token_id)
      values(uid,v.id,r.id,v_kind,(p_actor->>'token_id')::uuid) returning * into s;
    if p_op='publish_postiz' then
      insert into public.publish_destinations(schedule_id,owner_id,platform,provider,account_id,draft)
        select s.id,uid,a->>'platform','postiz',a->>'account_id',v_draft || jsonb_strip_nulls(jsonb_build_object('board',a->>'board'))
        from jsonb_array_elements(p_args->'accounts') a;
      update public.publish_schedules set slot_at=now()+case when v_kind='session' then interval '1 second' else interval '24 hours' end where id=s.id;
      perform ops._publish_event(s.id,null,'planned',v_kind,'{}');
      return ops._publish_do(p_actor,'publish_request_approval',jsonb_build_object('schedule_id',s.id));
    end if;
    insert into public.publish_destinations(schedule_id,owner_id,platform,provider,draft)
      values(s.id,uid,'youtube','native',v_draft);
    perform ops._publish_event(s.id,null,'planned',v_kind,jsonb_build_object('platforms',p_args->'platforms'));
    return ops._publish_view(s.id);
  elsif p_op = 'publish_legacy_veto' then
    -- An upload the old flow scheduled with a YouTube publishAt: back to private, publishAt
    -- removed (the set_privacy job of that publication runs yt.py privacy <id> private).
    select p.* into pub from public.publications p join public.renders pr on pr.id=p.render_id
      join public.versions vv on vv.id=pr.version_id
      where p.id=(p_args->>'publication_id')::uuid and p.owner_id=uid and vv.test_run=test for update of p;
    if not found then raise exception 'owned publication required'; end if;
    if pub.privacy <> 'scheduled' and pub.publish_at is null then raise exception 'publication already not scheduled'; end if;
    return jsonb_build_object('publication_id',pub.id,'privacy','private',
      'job_id',public.confirm_publication(pub.id,'private',null));
  end if;

  if p_op = 'publish_approval_decide' then
    select a.schedule_id into v_sid from public.approval_requests a where a.id=(p_args->>'approval_id')::uuid and a.owner_id=uid;
  else
    v_sid := (p_args->>'schedule_id')::uuid;
  end if;
  if p_op = 'publish_preview' then
    perform 1 from public.publish_schedules x join public.versions vv on vv.id=x.version_id
      where x.id=v_sid and x.owner_id=uid and vv.test_run=test;
    if not found then raise exception 'owned schedule required'; end if;
    return ops._publish_view(v_sid);
  end if;
  -- Lock order: the schedule row first, then its destinations ordered by id.
  select * into s from public.publish_schedules where id=v_sid and owner_id=uid for update;
  if not found or not exists (select 1 from public.versions where id=s.version_id and test_run=test) then
    raise exception 'owned schedule required';
  end if;
  perform 1 from public.publish_destinations where schedule_id=s.id order by id for update;

  if p_op='publish_postiz_retry' then
    update public.publish_destinations set state='scheduled',error=null,updated_at=now()
      where id=(p_args->>'destination_id')::uuid and schedule_id=s.id and owner_id=uid and provider='postiz'
        and state='failed' and retry_allowed and s.state in ('failed','publishing','held');
    if not found then raise exception 'retryable destination required'; end if;
    update public.publish_destinations set retry_allowed=false where id=(p_args->>'destination_id')::uuid;
    update public.publish_schedules set state='publishing',held_reason=null,updated_at=now() where id=s.id;
    perform ops._publish_event(s.id,(p_args->>'destination_id')::uuid,'retry_requested',v_kind,'{}');
    return ops._publish_view(s.id);
  end if;
  if p_op in ('publish_draft_edit','publish_schedule') then
    if s.state not in ('draft','awaiting_approval','rejected','expired') then
      raise exception 'a draft state is required';
    end if;
    -- A closed plan reopens as a draft only while no other plan of the video is open.
    if s.state in ('rejected','expired') and exists (select 1 from public.publish_schedules x where x.version_id=s.version_id
      and x.id<>s.id and x.state in ('draft','awaiting_approval','scheduled','publishing','held')) then
      raise exception 'a publish plan is already open';
    end if;
    if p_op = 'publish_draft_edit' then
      v_platform := coalesce(p_args->>'platform','youtube');
      select * into d from public.publish_destinations where schedule_id=s.id and platform=v_platform order by id limit 1;
      if not found then raise exception 'owned destination required'; end if;
      -- A partial edit: only the given fields change, each validated.
      v_draft := coalesce(p_args->'draft','{}'::jsonb);
      v_draft := ops._publish_draft_clean(d.draft || coalesce((select jsonb_object_agg(e.key,e.value)
        from jsonb_each(ops._publish_draft_clean(v_draft)) e where v_draft ? e.key),'{}'::jsonb));
      update public.publish_destinations set draft=v_draft,updated_at=now() where id=d.id;
      perform ops._publish_event(s.id,d.id,'draft_edited',v_kind,'{}'::jsonb);
    else
      v_slot := (p_args->>'slot_at')::timestamptz;
      if v_slot is null or v_slot <= now() + interval '1 minute' then raise exception 'invalid slot'; end if;
      update public.publish_schedules set slot_at=v_slot where id=s.id;
      perform ops._publish_event(s.id,null,'slot_set',v_kind,jsonb_build_object('slot_at',v_slot));
    end if;
    -- Any change invalidates a pending approval: the card froze the old payload.
    update public.approval_requests set state='expired',decided_at=now(),decided_via='system'
      where schedule_id=s.id and state='pending';
    if found then perform ops._publish_event(s.id,null,'approval_invalidated','system','{}'::jsonb); end if;
    update public.publish_schedules set state='draft',revision=revision+1,updated_at=now() where id=s.id;
  elsif p_op = 'publish_request_approval' then
    if s.state in ('awaiting_approval','scheduled','publishing') then return ops._publish_view(s.id); end if;
    if s.state <> 'draft' then raise exception 'a draft is required'; end if;
    if s.slot_at is null or s.slot_at <= now() then raise exception 'invalid slot'; end if;
    -- The chapter list joins the description before the card freezes the payload, so the public
    -- description is the one the owner approves.
    v_chapters := ops._publish_chapters(s.id);
    if v_chapters is not null then
      update public.publish_destinations x set draft=jsonb_set(x.draft,'{description}',
          to_jsonb(ops._publish_with_chapters(coalesce(x.draft->>'description',''),v_chapters))),updated_at=now()
        where x.schedule_id=s.id and x.platform='youtube'
          and ops._publish_with_chapters(coalesce(x.draft->>'description',''),v_chapters) is distinct from coalesce(x.draft->>'description','');
      if found then perform ops._publish_event(s.id,null,'chapters_added','system','{}'::jsonb); end if;
    end if;
    if exists (select 1 from public.publish_destinations x where x.schedule_id=s.id
      and jsonb_array_length(ops._publish_problems(x.platform,x.draft) || ops._publish_thumbnail_problems(s.id,x.draft)) > 0) then
      raise exception 'invalid draft';
    end if;
    v_hash := ops._publish_hash(s.id);
    v_price := ops._publish_price(s.id);
    if v_price is null then raise exception 'price unknown' using errcode='MDF05'; end if;
    if v_kind = 'session' then
      -- The owner himself in the app (local admin session): his request is his yes.
      insert into public.approval_requests(owner_id,schedule_id,op,payload_hash,summary,price_eur,platforms,requested_via,expires_at,state,decided_at,decided_via)
        values(uid,s.id,'publish_schedule',v_hash,ops._publish_summary(s.id),v_price,
          array(select platform from public.publish_destinations where schedule_id=s.id order by platform),
          v_kind,s.slot_at,'approved',now(),'owner');
      perform ops._publish_event(s.id,null,'approved','owner','{}'::jsonb);
      perform ops._publish_activate(s.id,'owner');
    else
      -- A video with a vetoed or rejected plan always needs the owner's card until the owner says
      -- yes again (an 'approved' event by the owner after the last veto or rejection).
      select max(e.at) into v_blocked_at from public.publish_events e join public.publish_schedules x on x.id=e.schedule_id
        where x.version_id=s.version_id and e.kind in ('vetoed','rejected');
      -- A standing rule must cover every destination: platform, the plan's price within the cap and
      -- a slot that leaves at least the rule's veto window.
      select count(*) into v_missing from public.publish_destinations x where x.schedule_id=s.id
        and not exists (select 1 from public.publish_rules y where y.owner_id=uid and y.active and y.platform=x.platform
          and y.max_price_eur >= v_price and s.slot_at >= now() + make_interval(hours => y.require_veto_hours));
      if v_blocked_at is not null and not exists (select 1 from public.publish_events e join public.publish_schedules x on x.id=e.schedule_id
        where x.version_id=s.version_id and e.kind='approved' and e.actor='owner' and e.at > v_blocked_at) then
        v_missing := v_missing + 1;
      else
        v_blocked_at := null;
      end if;
      if v_missing = 0 then
        select y.* into rl from public.publish_rules y join public.publish_destinations x on x.platform=y.platform
          where x.schedule_id=s.id and y.owner_id=uid and y.active and y.max_price_eur >= v_price
            and s.slot_at >= now() + make_interval(hours => y.require_veto_hours)
          order by y.require_veto_hours desc,y.id limit 1;
        insert into public.approval_requests(owner_id,schedule_id,op,payload_hash,summary,price_eur,platforms,requested_via,token_id,expires_at,state,decided_at,decided_via,rule_id)
          values(uid,s.id,'publish_schedule',v_hash,ops._publish_summary(s.id),v_price,
            array(select platform from public.publish_destinations where schedule_id=s.id order by platform),
            v_kind,(p_actor->>'token_id')::uuid,s.slot_at,'approved',now(),'rule',rl.id);
        perform ops._publish_event(s.id,null,'approved_by_rule','rule',jsonb_build_object('rule_id',rl.id));
        perform ops._publish_activate(s.id,'rule');
      else
        insert into public.approval_requests(owner_id,schedule_id,op,payload_hash,summary,price_eur,platforms,requested_via,token_id,expires_at)
          values(uid,s.id,'publish_schedule',v_hash,ops._publish_summary(s.id),v_price,
            array(select platform from public.publish_destinations where schedule_id=s.id order by platform),
            v_kind,(p_actor->>'token_id')::uuid,s.slot_at);
        update public.publish_schedules set state='awaiting_approval',updated_at=now() where id=s.id;
        perform ops._publish_event(s.id,null,'approval_requested',v_kind,
          case when v_blocked_at is not null then jsonb_build_object('reason','after_veto_or_rejection') else '{}'::jsonb end);
      end if;
    end if;
  elsif p_op = 'publish_approval_decide' then
    select * into ap from public.approval_requests where id=(p_args->>'approval_id')::uuid and owner_id=uid for update;
    if ap.state <> 'pending' then raise exception 'approval already decided'; end if;
    if p_args->>'decision' not in ('approve','reject') then raise exception 'invalid decision'; end if;
    if ap.expires_at <= now() or s.slot_at is null or s.slot_at <= now() or ap.payload_hash <> ops._publish_hash(s.id) then
      -- Too late or the payload changed: the card dies with zero external calls.
      update public.approval_requests set state='expired',decided_at=now(),decided_via='system' where id=ap.id;
      update public.publish_schedules set state='expired',updated_at=now() where id=s.id;
      perform ops._publish_event(s.id,null,'approval_expired','system','{}'::jsonb);
    elsif p_args->>'decision' = 'approve' then
      -- This card requested immediate delivery once the owner approves.
      if not exists (select 1 from public.publish_destinations where schedule_id=s.id and provider<>'postiz') then
        update public.publish_schedules set slot_at=now() where id=s.id;
        update public.approval_requests set payload_hash=ops._publish_hash(s.id) where id=ap.id;
      end if;
      update public.approval_requests set state='approved',decided_at=now(),decided_via='owner' where id=ap.id;
      perform ops._publish_event(s.id,null,'approved','owner','{}'::jsonb);
      perform ops._publish_activate(s.id,'owner');
    else
      update public.approval_requests set state='rejected',decided_at=now(),decided_via='owner' where id=ap.id;
      update public.publish_schedules set state='rejected',updated_at=now() where id=s.id;
      perform ops._publish_event(s.id,null,'rejected','owner','{}'::jsonb);
    end if;
  elsif p_op = 'publish_veto' then
    if s.state = 'vetoed' then return ops._publish_view(s.id); end if;
    -- The veto wins in every state before the handoff (claimed and intent_recorded included).
    if exists (select 1 from public.publish_destinations x where x.schedule_id=s.id
      and x.state in ('handoff_started','published','unknown','failed')) then
      raise exception 'publish already handed off';
    end if;
    if s.state not in ('draft','awaiting_approval','scheduled','publishing','held') then
      raise exception 'schedule already closed';
    end if;
    update public.publish_destinations set state='vetoed',claim_token=null,claim_expires_at=null,updated_at=now()
      where schedule_id=s.id and state not in ('cancelled');
    update public.approval_requests set state='expired',decided_at=now(),decided_via='system' where schedule_id=s.id and state='pending';
    update public.publish_schedules set state='vetoed',vetoed_at=now(),vetoed_via=v_kind,updated_at=now() where id=s.id;
    perform ops._publish_event(s.id,null,'vetoed',v_kind,'{}'::jsonb);
  elsif p_op = 'publish_reopen' then
    -- The owner sends a held plan back to draft: the old card expires, a new yes is needed.
    if s.state <> 'held' then raise exception 'a held plan is required'; end if;
    if exists (select 1 from public.publish_destinations x where x.schedule_id=s.id
      and x.state in ('handoff_started','published','unknown','failed')) then
      raise exception 'publish already handed off';
    end if;
    update public.publish_destinations set state='draft',claim_token=null,claimed_by=null,claim_expires_at=null,error=null,updated_at=now()
      where schedule_id=s.id and state in ('scheduled','claimed','intent_recorded');
    update public.approval_requests set state='expired',decided_at=now(),decided_via='system'
      where schedule_id=s.id and state in ('pending','approved');
    update public.publish_schedules set state='draft',held_reason=null,revision=revision+1,updated_at=now() where id=s.id;
    perform ops._publish_event(s.id,null,'reopened',v_kind,'{}'::jsonb);
  elsif p_op = 'publish_cancel' then
    if s.state = 'cancelled' then return ops._publish_view(s.id); end if;
    if s.state in ('scheduled','publishing') then raise exception 'a veto is required'; end if;
    if s.state in ('published','failed') then raise exception 'schedule already closed'; end if;
    update public.publish_destinations set state='cancelled',claim_token=null,claim_expires_at=null,updated_at=now()
      where schedule_id=s.id and state in ('draft','scheduled','vetoed');
    update public.approval_requests set state='expired',decided_at=now(),decided_via='system' where schedule_id=s.id and state='pending';
    update public.publish_schedules set state='cancelled',updated_at=now() where id=s.id;
    perform ops._publish_event(s.id,null,'cancelled',v_kind,'{}'::jsonb);
  else
    raise exception 'invalid operation';
  end if;
  return ops._publish_view(s.id);
end;
$$;

create or replace function ops._publish_problems(p_platform text, p_draft jsonb) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
  found jsonb := '[]'::jsonb;
  v_title text := coalesce(p_draft->>'title','');
  v_description text := coalesce(p_draft->>'description','');
  v_tags jsonb := coalesce(p_draft->'tags','[]'::jsonb);
  v_tag_chars integer;
begin
  if p_platform <> 'youtube' then
    return found;
  end if;
  if length(btrim(v_title)) = 0 then
    found := found || jsonb_build_object('field','title','code','required');
  elsif length(v_title) > 100 then
    found := found || jsonb_build_object('field','title','code','too_long','limit',100);
  end if;
  if v_title ~ '[<>]' then found := found || jsonb_build_object('field','title','code','angle_brackets'); end if;
  if length(v_description) > 5000 then
    found := found || jsonb_build_object('field','description','code','too_long','limit',5000);
  end if;
  if v_description ~ '[<>]' then found := found || jsonb_build_object('field','description','code','angle_brackets'); end if;
  if jsonb_typeof(v_tags) <> 'array' or exists (select 1 from jsonb_array_elements(v_tags) t where jsonb_typeof(t) <> 'string') then
    found := found || jsonb_build_object('field','tags','code','invalid');
  else
    -- YouTube counts a tag with a space as quoted (+2) and a comma between tags.
    select coalesce(sum(length(t) + case when t ~ ' ' then 2 else 0 end),0) + greatest(count(*)-1,0) into v_tag_chars
      from jsonb_array_elements_text(v_tags) t;
    if v_tag_chars > 500 then found := found || jsonb_build_object('field','tags','code','too_long','limit',500); end if;
  end if;
  if length(coalesce(p_draft->>'thumbnail_text','')) > 60 then
    found := found || jsonb_build_object('field','thumbnail_text','code','too_long','limit',60);
  end if;
  return found;
end;
$$;

create or replace function ops._publish_price(p_schedule uuid) returns numeric
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
begin
  return (select case when count(*) > 0 and bool_and(d.provider in ('native','postiz')) then 0::numeric end
    from public.publish_destinations d where d.schedule_id=p_schedule);
end;
$$;

create or replace function ops._publish_view(p_schedule uuid) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare s public.publish_schedules; v public.versions; ap public.approval_requests; pub public.publications; r public.renders;
begin
  select * into s from public.publish_schedules where id=p_schedule;
  if not found then raise exception 'owned schedule required'; end if;
  select * into v from public.versions where id=s.version_id;
  select * into r from public.renders where id=s.render_id;
  select * into ap from public.approval_requests where schedule_id=s.id order by state='pending' desc,created_at desc,id desc limit 1;
  select p.* into pub from public.publications p join public.renders pr on pr.id=p.render_id
    where pr.version_id=s.version_id and pr.render_attempt=r.render_attempt and p.upload_state in ('uploading','uploaded')
    order by p.created_at desc,p.id desc limit 1;
  return jsonb_build_object(
    'schedule_id',s.id,'version_id',s.version_id,'project_id',v.project_id,'render_id',s.render_id,
    'lang',v.lang,'state',s.state,'revision',s.revision,'slot_at',s.slot_at,
    -- The veto stays valid until a provider handoff starts, also after a delayed slot.
    'veto_deadline_at',s.slot_at,
    'veto_open',s.state in ('draft','awaiting_approval','scheduled','publishing','held')
      and not exists (select 1 from public.publish_destinations d where d.schedule_id=s.id
        and d.state in ('handoff_started','published','unknown','failed')),
    'held_reason',s.held_reason,'price_eur',ops._publish_price(s.id),
    'created_via',s.created_via,'vetoed_at',s.vetoed_at,
    'covers',coalesce((select jsonb_agg(jsonb_build_object('id',c->>'id','path',c->>'path','frame_sec',c->'frame_sec',
        'lyric_free',c->'lyric_free','fonts',coalesce(c->'fonts','[]'::jsonb),'phone',c->'phone','source',c->'source') order by c->>'id')
      from jsonb_array_elements(case when jsonb_typeof(r.qa_results#>'{assets,cover_candidates}')='array'
        then r.qa_results#>'{assets,cover_candidates}' else '[]'::jsonb end) c
      where jsonb_typeof(c)='object' and c->>'id' ~ '^cover-[1-3]$' and jsonb_typeof(c->'path')='string'),'[]'::jsonb),
    'media',case when pub.id is null then null else jsonb_build_object('state',pub.upload_state,
      'video_id',pub.youtube_video_id,'privacy',coalesce(pub.privacy_applied,pub.privacy)) end,
    'approval',case when ap.id is null then null else jsonb_build_object('approval_id',ap.id,'state',ap.state,
      'summary',ap.summary,'price_eur',ap.price_eur,'platforms',to_jsonb(ap.platforms),'requested_via',ap.requested_via,
      'expires_at',ap.expires_at,'decided_at',ap.decided_at,'decided_via',ap.decided_via) end,
    'destinations',coalesce((select jsonb_agg(jsonb_build_object('destination_id',d.id,'platform',d.platform,
        'provider',d.provider,'account_id',d.account_id,'state',d.state,'draft',d.draft,
        'problems',ops._publish_problems(d.platform,d.draft) || ops._publish_thumbnail_problems(s.id,d.draft),'external_url',d.external_url,
        'retry_allowed',d.retry_allowed,'published_at',d.published_at,'error',d.error) order by d.platform,d.account_id)
      from public.publish_destinations d where d.schedule_id=s.id),'[]'::jsonb),
    'events',coalesce((select jsonb_agg(jsonb_build_object('at',e.at,'kind',e.kind,'actor',e.actor,'detail',e.detail) order by e.at,e.id)
      from (select * from public.publish_events where schedule_id=s.id order by at desc,id desc limit 50) e),'[]'::jsonb),
    'created_at',s.created_at,'updated_at',s.updated_at);
end;
$$;



create or replace function ops.publish_dispatch_claim(p_worker text, p_limit integer) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare s public.publish_schedules; d public.publish_destinations; r public.renders; pub public.publications; out jsonb := '[]'::jsonb; v_token uuid;
  v_owner uuid := (select w.owner_id from public.workers w where w.id=p_worker); v_path text;
begin
  if v_owner is null then raise exception 'invalid worker'; end if;
  for s in select * from public.publish_schedules where owner_id=v_owner and state in ('scheduled','publishing') and slot_at<=now()
    order by slot_at,id limit greatest(coalesce(p_limit,5),1) for update skip locked loop
    perform 1 from public.publish_destinations where schedule_id=s.id order by id for update;
    if s.slot_at < now() - interval '6 hours' and s.state='scheduled' and not exists (select 1 from public.publish_destinations
      where schedule_id=s.id and state in ('claimed','intent_recorded','handoff_started','published','unknown')) then
      update public.publish_schedules set state='held',held_reason='missed_slot',updated_at=now() where id=s.id;
      perform ops._publish_event(s.id,null,'held','system',jsonb_build_object('reason','missed_slot'));
      continue;
    end if;
    select * into r from public.renders where id=s.render_id;
    select p.* into pub from public.publications p join public.renders pr on pr.id=p.render_id
      where pr.version_id=s.version_id and pr.render_attempt=r.render_attempt and p.upload_state='uploaded'
        and p.youtube_video_id is not null
      order by p.created_at desc,p.id desc limit 1;
    -- The uploaded render's file: the worker finds the base thumbnail next to it (stages/publish.ts).
    v_path := (select pr.path from public.renders pr where pr.id=pub.render_id);
    for d in select * from public.publish_destinations where schedule_id=s.id and state='scheduled' order by id loop
      if d.platform='youtube' and d.provider='native' and pub.id is null then continue; end if;
      v_token := gen_random_uuid();
      update public.publish_destinations set state='claimed',claim_token=v_token,claimed_by=p_worker,
        claim_expires_at=now()+interval '5 minutes',attempt_id=gen_random_uuid(),attempts=attempts+1,
        external_id=case when d.platform='youtube' and d.provider='native' then pub.youtube_video_id else external_id end,
        error=null,updated_at=now()
        where id=d.id returning * into d;
      perform ops._publish_event(s.id,d.id,'claimed','system',jsonb_build_object('attempt_id',d.attempt_id));
      out := out || jsonb_build_object('destination_id',d.id,'schedule_id',s.id,'claim_token',v_token,'attempt_id',d.attempt_id,
        'platform',d.platform,'provider',d.provider,'draft',d.draft,'external_id',d.external_id,'owner_id',v_owner,'account_id',d.account_id,'render_path',case when d.provider='postiz' then r.path else v_path end);
    end loop;
  end loop;
  return out;
end;
$$;

create or replace function ops.publish_dispatch_recover(p_worker text) returns jsonb
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare v_sid uuid; d public.publish_destinations; out jsonb := '[]'::jsonb; v_token uuid;
  v_owner uuid := (select w.owner_id from public.workers w where w.id=p_worker);
begin
  -- A worker publishes only for its own owner (public.workers.owner_id).
  if v_owner is null then raise exception 'invalid worker'; end if;
  -- A pending card whose slot came: zero external calls, the plan expires. Only this worker's owner.
  for v_sid in select a.schedule_id from public.approval_requests a where a.owner_id=v_owner and a.state='pending'
    and a.expires_at<=now() order by a.schedule_id loop
    perform 1 from public.publish_schedules where id=v_sid for update;
    perform 1 from public.publish_destinations where schedule_id=v_sid order by id for update;
    update public.approval_requests set state='expired',decided_at=now(),decided_via='system' where schedule_id=v_sid and state='pending';
    update public.publish_schedules set state='expired',updated_at=now() where id=v_sid and state='awaiting_approval';
    perform ops._publish_event(v_sid,null,'approval_expired','system','{}'::jsonb);
  end loop;
  for v_sid in select distinct x.schedule_id from public.publish_destinations x where x.owner_id=v_owner
    and x.state in ('claimed','intent_recorded','handoff_started') and x.claim_expires_at<=now() order by x.schedule_id loop
    perform 1 from public.publish_schedules where id=v_sid for update;
    for d in select * from public.publish_destinations where schedule_id=v_sid order by id for update loop
      if d.claim_expires_at is null or d.claim_expires_at > now() then continue; end if;
      if d.state in ('claimed','intent_recorded') then
        -- No provider call happened: back to scheduled; gate, veto and approval are checked again.
        update public.publish_destinations set state='scheduled',claim_token=null,claimed_by=null,claim_expires_at=null,updated_at=now() where id=d.id;
        perform ops._publish_event(v_sid,d.id,'claim_released','system',jsonb_build_object('from',d.state));
      elsif d.state = 'handoff_started' then
        -- The provider call may have happened: only its status decides, never a blind retry.
        v_token := gen_random_uuid();
        update public.publish_destinations set claim_token=v_token,claimed_by=p_worker,claim_expires_at=now()+interval '15 minutes',updated_at=now() where id=d.id;
        perform ops._publish_event(v_sid,d.id,'status_check','system','{}'::jsonb);
        out := out || jsonb_build_object('destination_id',d.id,'schedule_id',v_sid,'claim_token',v_token,'platform',d.platform,
          'owner_id',v_owner,'provider',d.provider,'attempt_id',d.attempt_id,'external_id',d.external_id);
      end if;
    end loop;
  end loop;
  return out;
end;
$$;

create or replace function ops.publish_dispatch_finish(p_destination uuid, p_token uuid, p_outcome text, p_external_url text, p_error text) returns void
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare s public.publish_schedules; d public.publish_destinations; r public.renders;
  v_error text := case when p_error is null then null when p_error ~ '^[a-z][a-z0-9_]{0,63}$' then p_error else 'provider_error' end;
begin
  select * into s from public.publish_schedules where id=(select schedule_id from public.publish_destinations where id=p_destination) for update;
  if not found then raise exception 'owned destination required'; end if;
  perform 1 from public.publish_destinations where schedule_id=s.id order by id for update;
  select * into d from public.publish_destinations where id=p_destination;
  if d.claim_token is distinct from p_token or not (
    (d.state='handoff_started' and p_outcome<>'preflight_refused')
    or (d.provider='postiz' and d.state in ('claimed','intent_recorded') and p_outcome='preflight_refused')
  ) then raise exception 'current claim required'; end if;
  if d.provider='postiz' and d.external_id is not null and p_outcome='definitely_not_accepted' then
    raise exception 'post was already accepted';
  end if;
  if d.provider='postiz' and p_outcome='pending' then
    update public.publish_destinations set external_id=coalesce(external_id,p_external_url),claim_expires_at=now()+interval '5 seconds' where id=d.id;
    return;
  elsif d.provider='postiz' and p_outcome in ('definitely_not_accepted','preflight_refused') then
    update public.publish_destinations set state='failed',retry_allowed=true,error=v_error,claim_token=null,claim_expires_at=null,updated_at=now() where id=d.id;
  elsif p_outcome = 'published' then
    update public.publish_destinations set state='published',published_at=now(),external_url=p_external_url,error=null,
      claim_token=null,claim_expires_at=null,updated_at=now() where id=d.id;
    select * into r from public.renders where id=s.render_id;
    update public.publications p set privacy='public',privacy_applied='public',updated_at=now()
      from public.renders pr where pr.id=p.render_id and pr.version_id=s.version_id and pr.render_attempt=r.render_attempt
        and p.upload_state='uploaded' and d.provider='native' and p.youtube_video_id=d.external_id;
    update public.versions set status='published' where id=s.version_id and status in ('approved','publishing');
  elsif p_outcome = 'definitely_not_accepted' and d.attempts >= 3 then
    -- Refused three times (expired login, removed video...): stop and show the owner.
    update public.publish_destinations set state='failed',error=v_error,claim_token=null,claim_expires_at=null,updated_at=now() where id=d.id;
  elsif p_outcome = 'definitely_not_accepted' then
    update public.publish_destinations set state='scheduled',error=v_error,claim_token=null,claimed_by=null,
      claim_expires_at=null,updated_at=now() where id=d.id;
  elsif p_outcome = 'failed' then
    update public.publish_destinations set state='failed',error=v_error,claim_token=null,claim_expires_at=null,updated_at=now() where id=d.id;
  elsif p_outcome = 'unknown' then
    update public.publish_destinations set state='unknown',error=v_error,claim_token=null,claim_expires_at=null,updated_at=now() where id=d.id;
  else
    raise exception 'invalid outcome';
  end if;
  perform ops._publish_event(s.id,d.id,p_outcome,'system',jsonb_strip_nulls(jsonb_build_object('url',p_external_url,'error',v_error)));
  -- Roll the destinations up into the schedule.
  if not exists (select 1 from public.publish_destinations where schedule_id=s.id and state not in ('published','cancelled')) then
    update public.publish_schedules set state='published',updated_at=now() where id=s.id;
  elsif exists (select 1 from public.publish_destinations where schedule_id=s.id and state='unknown') and not exists (select 1 from public.publish_destinations where schedule_id=s.id and state in ('claimed','scheduled','intent_recorded','handoff_started')) then
    -- Needs the owner's check in YouTube Studio; never retried automatically.
    update public.publish_schedules set state='held',held_reason='status_unknown',updated_at=now() where id=s.id;
  elsif not exists (select 1 from public.publish_destinations where schedule_id=s.id
      and state in ('scheduled','claimed','intent_recorded','handoff_started')) then
    update public.publish_schedules set state='failed',updated_at=now() where id=s.id;
  end if;
end;
$$;

create function ops.publish_postiz(p_ctx jsonb, p_version uuid, p_accounts jsonb, p_draft jsonb) returns jsonb
language sql security definer set search_path = '' set timezone = 'UTC' as $$
  select ops._publish_run(p_ctx,'publish_postiz',jsonb_build_object('version_id',p_version,'accounts',p_accounts,'draft',p_draft),'spend',true);
$$;
revoke all on function ops.publish_postiz(jsonb,uuid,jsonb,jsonb) from public, anon, authenticated, service_role, mdf_auth;
grant execute on function ops.publish_postiz(jsonb,uuid,jsonb,jsonb) to mdf_web;

create function ops.publish_postiz_retry(p_ctx jsonb, p_schedule uuid, p_destination uuid) returns jsonb
language sql security definer set search_path = '' set timezone = 'UTC' as $$
  select ops._publish_run(p_ctx,'publish_postiz_retry',jsonb_build_object('schedule_id',p_schedule,'destination_id',p_destination),'spend',true);
$$;
revoke all on function ops.publish_postiz_retry(jsonb,uuid,uuid) from public, anon, authenticated, service_role, mdf_auth;
grant execute on function ops.publish_postiz_retry(jsonb,uuid,uuid) to mdf_web;
