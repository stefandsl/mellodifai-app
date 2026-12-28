import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { expect, it } from "vitest";
import { MUSIC_VIDEO_PLAN_STATUSES } from "../../packages/shared/src/status";
import { actor, call, fixture, hash } from "./helpers/token-fixture";

type Ctx = Record<string, unknown>;

async function song(
  tx: TransactionSql,
  ctx: Ctx,
  status = "video_review",
  settings: object = {},
) {
  const [project] =
    await tx`insert into public.projects(owner_id,topic,song_settings) values(${ctx.user_id as string},'Music video plan fixture',${tx.json(settings as never)}) returning id`;
  const [version] =
    await tx`insert into public.versions(owner_id,project_id,lang,status) values(${ctx.user_id as string},${project.id},'it',${status}) returning id`;
  return { version: version.id as string, project: project.id as string };
}

async function token(tx: TransactionSql, ctx: object, scopes: string[]) {
  const token_hash = hash(randomUUID());
  const result = await call(tx, "mdf_web", "admin_token_create", [
    ctx,
    "Music video plan test",
    token_hash,
    "test",
    scopes,
    false,
    false,
    null,
  ]);
  expect(result.ok).toBe(true);
  return { actor_kind: "pat", token_hash, remote: false };
}
const keyed = (ctx: Ctx) => ({
  ...ctx,
  idempotency_key: randomUUID(),
  request_hash: hash(randomUUID()),
});

it("queues one free music_video_plan job per render for an agent with the create scope", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const pat = await token(tx, a, ["read", "create"]);
    const { version } = await song(tx, a);
    const first = await call(tx, "mdf_web", "music_video_plan_request", [
      keyed(pat),
      version,
    ]);
    expect(first).toMatchObject({ ok: true });
    expect(first.data.jobs).toHaveLength(1);
    expect(first.data.jobs[0]).toMatchObject({
      version_id: version,
      stage: "music_video_plan",
    });
    const [job] =
      await tx`select stage, status, resource_class, payload from public.jobs where id=${first.data.jobs[0].job_id}`;
    expect(job).toMatchObject({
      stage: "music_video_plan",
      status: "queued",
      resource_class: "cpu",
    });
    // Asking again for the same render gives the same job; the owner's session may ask too.
    const again = await call(tx, "mdf_web", "music_video_plan_request", [
      a,
      version,
    ]);
    expect(again.data.jobs[0].job_id).toBe(first.data.jobs[0].job_id);
    // A new render may plan again.
    await tx`update public.versions set render_attempt=render_attempt+1 where id=${version}`;
    const later = await call(tx, "mdf_web", "music_video_plan_request", [
      keyed(pat),
      version,
    ]);
    expect(later.data.jobs[0].job_id).not.toBe(first.data.jobs[0].job_id);
    // The plan costs nothing: no reservation estimates any spend for it.
    const reservations =
      await tx`select estimate, charges from public.reservations where job_id in ${tx([first.data.jobs[0].job_id, later.data.jobs[0].job_id])}`;
    for (const r of reservations) {
      expect(
        (r.estimate as { usd?: number }[]).every((e) => !e.usd),
        JSON.stringify(r.estimate),
      ).toBe(true);
      expect(r.charges).toEqual([]);
    }
  });
});

it("refuses the plan before the video, after a take, to other owners and without the scope", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const b = await actor(tx);
    const reader = await token(tx, a, ["read"]);
    const writer = await token(tx, a, ["read", "create"]);
    const early = await song(tx, a, "takes_review");
    expect(
      await call(tx, "mdf_web", "music_video_plan_request", [
        keyed(writer),
        early.version,
      ]),
    ).toMatchObject({ ok: false, code: "conflict" });
    const { version } = await song(tx, a);
    expect(
      await call(tx, "mdf_web", "music_video_plan_request", [b, version]),
    ).toMatchObject({ ok: false, code: "not_found" });
    expect(
      await call(tx, "mdf_web", "music_video_plan_request", [
        keyed(reader),
        version,
      ]),
    ).toMatchObject({ ok: false, code: "forbidden_scope" });
    expect(
      await call(tx, "mdf_web", "music_video_plan_request", [writer, version]),
    ).toMatchObject({ ok: false, code: "validation" });
    // A storyboard with a take keeps its plan.
    const [project] =
      await tx`insert into public.mv_projects(owner_id,version_id,title,language,genre,fps,frames,cut_plan) values(${a.user_id as string},${version},'t','Italian','pop',30,300,'{}'::jsonb) returning id`;
    const [scene] =
      await tx`insert into public.mv_scenes(owner_id,project_id,position,section,section_kind,start_frame,end_frame) values(${a.user_id as string},${project.id},0,'Verse 1','verse',0,300) returning id`;
    const [shot] =
      await tx`insert into public.mv_shots(owner_id,project_id,scene_id,position,segment,start_frame,end_frame,kind,size,angle,movement,lens) values(${a.user_id as string},${project.id},${scene.id},0,0,0,300,'lipsync-single','close-up','eye-level','static','50mm') returning id`;
    await tx`insert into public.mv_takes(owner_id,shot_id,phase,model,cost_credits) values(${a.user_id as string},${shot.id},'draft','m',0)`;
    expect(
      await call(tx, "mdf_web", "music_video_plan_request", [
        keyed(writer),
        version,
      ]),
    ).toMatchObject({ ok: false, code: "conflict" });
    expect(
      await tx`select 1 from public.jobs where version_id in ${tx([early.version, version])}`,
    ).toHaveLength(0);
  });
});

it("allows the plan in exactly the shared statuses", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const statuses = [
      "drafting",
      "lyrics_review",
      "song_queued",
      "takes_review",
      "audio_ready",
      "producing",
      "video_review",
      "approved",
      "publishing",
      "published",
      "failed",
    ];
    const allowed: string[] = [];
    for (const status of statuses) {
      const { version } = await song(tx, a, status);
      const result = await call(tx, "mdf_web", "music_video_plan_request", [
        a,
        version,
      ]);
      if (result.ok) allowed.push(status);
    }
    expect(allowed).toEqual([...MUSIC_VIDEO_PLAN_STATUSES]);
  });
});

it("reads the storyboard as an object, null before the plan", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const { version } = await song(tx, a);
    expect(
      await call(tx, "mdf_web", "music_video_storyboard", [a, version]),
    ).toEqual({ ok: true, data: { storyboard: null } });
  });
});

it("R31: the owner's session saves the video choice until the take is chosen", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const b = await actor(tx);
    const { version, project } = await song(tx, a, "lyrics_review", {
      model: "V6",
      video: "off",
    });
    const settings = async () =>
      (
        await tx`select song_settings from public.projects where id=${project}`
      )[0]?.song_settings;
    expect(
      await call(tx, "mdf_web", "song_video_set", [a, version, "lyric"]),
    ).toEqual({ ok: true, data: { version_id: version, video: "lyric" } });
    // The other settings stay as they were.
    expect(await settings()).toEqual({ model: "V6", video: "lyric" });
    for (const status of ["drafting", "song_queued", "takes_review"]) {
      await tx`update public.versions set status=${status} where id=${version}`;
      expect(
        await call(tx, "mdf_web", "song_video_set", [a, version, "off"]),
        status,
      ).toMatchObject({ ok: true });
    }
    expect(await settings()).toEqual({ model: "V6", video: "off" });
    expect(
      await call(tx, "mdf_web", "song_video_set", [a, version, "4k"]),
    ).toMatchObject({ ok: false, code: "validation" });
    expect(
      await call(tx, "mdf_web", "song_video_set", [b, version, "lyric"]),
    ).toMatchObject({ ok: false, code: "not_found" });
    const pat = await token(tx, a, ["read", "create", "spend"]);
    expect(
      await call(tx, "mdf_web", "song_video_set", [
        keyed(pat),
        version,
        "lyric",
      ]),
    ).toMatchObject({ ok: false });
    expect(
      await call(tx, "mdf_web", "song_video_set", [
        { ...a, remote: true },
        version,
        "lyric",
      ]),
    ).toMatchObject({ ok: false });
    await tx`update public.versions set status='audio_ready' where id=${version}`;
    expect(
      await call(tx, "mdf_web", "song_video_set", [a, version, "lyric"]),
    ).toMatchObject({ ok: false, code: "conflict" });
    expect(await settings()).toEqual({ model: "V6", video: "off" });
  });
});

it("keeps the lockdown: clients reach neither the plan request nor the project settings", async () => {
  await fixture(async (tx) => {
    const a = await actor(tx);
    const { version, project } = await song(tx, a, "video_review");
    for (const write of [
      (sp: TransactionSql) =>
        sp`select public.request_music_video_plan(${version})`,
      (sp: TransactionSql) =>
        sp`update public.projects set song_settings='{"video":"lyric"}'::jsonb where id=${project}`,
      (sp: TransactionSql) =>
        sp`insert into public.jobs(owner_id,version_id,stage,idempotency_key) values(${a.user_id as string},${version},'music_video_plan',${randomUUID()})`,
    ]) {
      try {
        await expect(
          tx.savepoint(async (sp) => {
            await sp`select set_config('request.jwt.claims',${JSON.stringify({ sub: a.user_id, role: "authenticated" })},true)`;
            await sp.unsafe("set local role authenticated");
            return await write(sp as unknown as TransactionSql);
          }),
        ).rejects.toMatchObject({ code: "42501" });
      } finally {
        await tx`reset role`;
      }
    }
    expect(
      await tx`select 1 from public.jobs where version_id=${version}`,
    ).toHaveLength(0);
  });
});

it("allocates separate video edits for the owner and replays the original request", async () => {
  await fixture(async (tx) => {
    const owner = await actor(tx),
      other = await actor(tx);
    const { version } = await song(tx, owner);
    await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path) values(${owner.user_id},${version},'master',1,'fixture.mp4')`;
    const reader = await token(tx, owner, ["read"]),
      writer = await token(tx, owner, ["read", "create"]);
    const edit = (ctx: Ctx) =>
      call(tx, "mdf_web", "video_loudness", [ctx, version, { lufs: -14 }]);
    expect(await edit(keyed(reader))).toMatchObject({
      ok: false,
      code: "forbidden_scope",
    });
    expect(await edit(other)).toMatchObject({ ok: false, code: "not_found" });
    const request = keyed(writer);
    const first = await edit(request);
    expect(first).toMatchObject({
      ok: true,
      data: { jobs: [{ stage: "video_edit" }] },
    });
    expect(await edit(request)).toEqual(first);
    const jobId = first.data.jobs[0].job_id;
    const [queued] =
      await tx`select payload from public.jobs where id=${jobId}`;
    const renderId = queued.payload.edit_render_id;
    const files = {
      render_id: renderId,
      download_path: `edit-files/${renderId}`,
      warnings: ["tiktokDuration"],
      preview_path: "previews/main.mp4",
      subtitle_path: null,
      interchange_path: null,
    };
    await tx`update public.renders set path='main.mp4',edit_has_history=true,preview_path=${files.preview_path},edit_warnings=array['tiktokDuration'] where id=${renderId}`;
    await tx`update public.jobs set status='done',result=${tx.json({ edit: files })} where id=${jobId}`;
    expect(await call(tx, "mdf_web", "edit_get", [reader, jobId])).toEqual({
      ok: true,
      data: { edit: files },
    });
    expect(await call(tx, "mdf_web", "edit_get", [other, jobId])).toMatchObject(
      { ok: false, code: "not_found" },
    );
    const chained = await call(tx, "mdf_web", "video_reframe", [
      keyed(writer),
      version,
      { aspect: "9:16", fit: "fill", source_render_id: renderId },
    ]);
    expect(chained.ok).toBe(true);
    expect(
      await tx`select payload->>'render_id' as source from public.jobs where id=${chained.data.jobs[0].job_id}`,
    ).toEqual([{ source: renderId }]);
    expect(
      await tx`select render_attempt from public.renders where version_id=${version} and kind='edit' order by render_attempt`,
    ).toEqual([{ render_attempt: 1 }, { render_attempt: 2 }]);
    for (const operation of [
      "video_render",
      "video_check",
      "video_undo",
      "video_redo",
    ]) {
      const follow = (ctx: Ctx) =>
        call(tx, "mdf_web", operation, [
          ctx,
          version,
          { source_render_id: renderId },
        ]);
      expect(await follow(other)).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await follow(keyed(reader))).toMatchObject({
        ok: false,
        code: "forbidden_scope",
      });
      expect(await follow(keyed(writer))).toMatchObject({
        ok: true,
        data: { jobs: [{ stage: "video_edit" }] },
      });
    }
    const runningId = chained.data.jobs[0].job_id;
    await tx`update public.jobs set status='running' where id=${runningId}`;
    expect(
      await call(tx, "mdf_web", "job_cancel", [other, runningId]),
    ).toMatchObject({ ok: false, code: "not_found" });
    expect(
      await call(tx, "mdf_web", "job_cancel", [owner, runningId]),
    ).toMatchObject({ ok: true, data: { job: { status: "cancelled" } } });
    expect(
      await call(tx, "mdf_web", "job_cancel", [owner, jobId]),
    ).toMatchObject({ ok: false });
  });
});

it.each([31, 32])(
  "refuses history operations at %i legacy edits before allocating a render or job",
  async (count) => {
    await fixture(async (tx) => {
      const owner = await actor(tx);
      const { version } = await song(tx, owner);
      const renders =
        await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path)
      select ${owner.user_id},${version},'edit',n,'main.mp4' from generate_series(1,${count}::int) n returning id`;
      for (const op of [
        "video_render",
        "video_check",
        "video_undo",
        "video_redo",
      ]) {
        expect(
          await call(tx, "mdf_web", op, [
            owner,
            version,
            { source_render_id: renders[0]!.id },
          ]),
          op,
        ).toMatchObject({
          ok: false,
          code: "conflict",
          message: "This edit has no history.",
        });
      }
      expect(
        (await tx`select id from public.renders where version_id=${version}`)
          .map((row) => row.id)
          .sort(),
      ).toEqual(renders.map((row) => row.id).sort());
      expect(
        await tx`select id from public.jobs where version_id=${version}`,
      ).toHaveLength(0);
    });
  },
);

it("caps new edits at 32 while replaying the last allocation", async () => {
  await fixture(async (tx) => {
    const owner = await actor(tx);
    const { version } = await song(tx, owner);
    await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path) values(${owner.user_id},${version},'master',1,'video.mp4')`;
    await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path) select ${owner.user_id},${version},'edit',n,'main.mp4' from generate_series(1,31) n`;
    const writer = await token(tx, owner, ["read", "create"]);
    const edit = (ctx: Ctx) =>
      call(tx, "mdf_web", "video_loudness", [ctx, version, { lufs: -14 }]);
    const request = keyed(writer);
    const last = await edit(request);
    expect(last.ok).toBe(true);
    expect(await edit(keyed(writer))).toMatchObject({
      ok: false,
      message: "too many video edits (32 per version)",
    });
    expect(await edit(request)).toEqual(last);
  });
});

it("counts each finished or active edit once and releases failed and cancelled slots", async () => {
  await fixture(async (tx) => {
    const owner = await actor(tx);
    const { version } = await song(tx, owner);
    await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path)
      values(${owner.user_id},${version},'master',1,'video.mp4')`;
    await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path)
      select ${owner.user_id},${version},'edit',n,'main.mp4' from generate_series(1,30) n`;
    const edit = () =>
      call(tx, "mdf_web", "video_loudness", [owner, version, { lufs: -14 }]);
    const cap = { ok: false, message: "too many video edits (32 per version)" };
    const publishPath = (
      job: string,
    ) => tx`update public.renders set path='main.mp4' where id=(
      select (payload->>'edit_render_id')::uuid from public.jobs where id=${job}
    )`;
    const published = await edit();
    expect(published.ok).toBe(true);
    const publishingJob = published.data.jobs[0].job_id;
    await tx`update public.jobs set status='running' where id=${publishingJob}`;
    await publishPath(publishingJob);
    const queued = await edit();
    expect(queued.ok).toBe(true);
    const activeJob = queued.data.jobs[0].job_id;
    expect(await edit()).toMatchObject(cap);
    await tx`update public.jobs set status='running' where id=${activeJob}`;
    expect(await edit()).toMatchObject(cap);
    await tx`update public.jobs set status='failed' where id=${activeJob}`;
    const replacement = await edit();
    expect(replacement.ok).toBe(true);
    await tx`update public.jobs set status='cancelled' where id=${replacement.data.jobs[0].job_id}`;
    const final = await edit();
    expect(final.ok).toBe(true);
    await publishPath(final.data.jobs[0].job_id);
    await tx`update public.jobs set status='done' where id in (${publishingJob}, ${final.data.jobs[0].job_id})`;
    expect(await edit()).toMatchObject(cap);
  });
});

it("keeps timeline drafts owner-only and rejects stale revisions", async () => {
  await fixture(async (tx) => {
    const owner = await actor(tx),
      other = await actor(tx);
    const { version } = await song(tx, owner);
    const [render] =
      await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path) values(${owner.user_id},${version},'master',1,'fixture.mp4') returning id`;
    const history = {
      duration: 2000,
      cursor: 0,
      operations: [{ type: "split", index: 0, at: 1000 }],
    };
    const access = (ctx: Ctx, write: boolean) =>
      call(tx, "mdf_web", "timeline_draft", [
        ctx,
        version,
        write ? 0 : null,
        render.id,
        write ? history : null,
      ]);
    expect((await access(owner, true)).data).toMatchObject({
      revision: 1,
      history,
    });
    expect((await access(other, false)).ok).toBe(false);
    expect((await access(other, true)).ok).toBe(false);
    expect((await access(owner, true)).ok).toBe(false);
    expect((await access(owner, false)).data.history).toEqual(history);
    await tx`update public.versions set test_run=true where id=${version}`;
    expect((await access(owner, false)).ok).toBe(false);
    expect((await access(owner, true)).ok).toBe(false);
    await tx`update public.versions set test_run=false,render_attempt=2 where id=${version}`;
    const [replacement] =
      await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path) values(${owner.user_id},${version},'master',2,'replacement.mp4') returning id`;
    expect((await access(owner, false)).data).toMatchObject({
      source: replacement.id,
      bound_source: render.id,
    });
    const submit = (ctx: Ctx, id: string, h: object) =>
      call(tx, "mdf_web", "video_timeline", [
        ctx,
        version,
        { source_render_id: id, history: h },
      ]);
    expect(await submit(owner, render.id, history)).toMatchObject({
      ok: false,
      code: "validation",
    });
    expect(await submit(owner, replacement.id, history)).toMatchObject({
      ok: false,
      code: "validation",
    });
    const pat = await token(tx, owner, ["read", "create"]);
    expect(await submit(keyed(pat), replacement.id, history)).toMatchObject({
      ok: false,
      code: "forbidden_scope",
    });
    const save = await call(tx, "mdf_web", "timeline_draft", [
      owner,
      version,
      1,
      replacement.id,
      history,
    ]);
    expect(save.data).toMatchObject({
      revision: 2,
      bound_source: replacement.id,
    });
    expect(
      await submit(owner, replacement.id, { ...history, cursor: 1 }),
    ).toMatchObject({ ok: false, code: "validation" });
    const result = await submit(owner, replacement.id, history);
    expect((await access(owner, false)).data.job).toEqual(
      result.data.jobs[0].job_id,
    );
    await tx`delete from public.renders where id=${replacement.id}`;
    expect((await access(owner, false)).data).toMatchObject({
      revision: 2,
      history,
      bound_source: null,
    });
  });
});
