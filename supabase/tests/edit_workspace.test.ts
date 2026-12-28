import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import {
  editWorkspaceProtection,
  recoverEditAttempts,
} from "../../apps/worker/src/video-edit/sweep";
import { processIdentities } from "../../ops/lib/native/host";
import { ownerSql } from "./helpers/pg";

it("protects the exact saved edit path and active edits through PostgREST", async () => {
  const sql = ownerSql();
  const client = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      auth: { persistSession: false },
    },
  );
  const owner = randomUUID(),
    project = randomUUID(),
    version = randomUUID();
  const email = owner + "@example.test";
  // A backslash inside a quoted PostgREST in-list is an escape character.
  const dir = resolve(
    "library[1],take\\\\mix",
    project,
    "en",
    "video-edit-123abc",
  );
  const protects = editWorkspaceProtection(client);
  try {
    await sql.begin(async (tx) => {
      await tx`insert into public.admin_allowlist(email,role) values(${email},'admin')`;
      await tx`insert into auth.users(id,email,email_confirmed_at) values(${owner},${email},now())`;
      await tx`insert into public.projects(id,owner_id,topic) values(${project},${owner},'Sweep fixture')`;
      await tx`insert into public.versions(id,owner_id,project_id,lang) values(${version},${owner},${project},'en')`;
      await tx`insert into public.renders(owner_id,version_id,kind,render_attempt,path)
        values(${owner},${version},'edit',1,${resolve(dir, "edit.fcpxml")})`;
    });
    expect(await protects(project, "en", dir)).toBe(true);
    expect(await protects(project, "en", dir + "x")).toBe(false);
    expect(await protects(project, "it", dir)).toBe(false);
    await sql`insert into public.jobs(owner_id,version_id,stage,status,idempotency_key)
      values(${owner},${version},'video_edit','running',${randomUUID()})`;
    expect(await protects(project, "en", dir + "x")).toBe(true);
    expect(await protects(project, "en", dir, true)).toBe(true);
    expect(await protects(project, "en", dir + "x", true)).toBe(false);
    const dead = randomUUID();
    const live = randomUUID();
    const foreign = randomUUID();
    const unknown = randomUUID();
    const reused = randomUUID();
    const current = (await processIdentities([process.pid])).get(
      process.pid,
    )!.startedAt;
    for (const [attempt, host, pid, started] of [
      [dead, hostname(), 2147483647, null],
      [live, hostname(), process.pid, current],
      [foreign, hostname() + ".other", 2147483647, null],
      [unknown, hostname(), null, null],
      [reused, hostname(), process.pid, "different creation time"],
    ] as const) {
      await sql`insert into public.jobs(owner_id,version_id,stage,status,idempotency_key,worker_id,
        heartbeat_at,edit_pid,edit_host,edit_attempt,edit_process_start) values
        (${owner},${version},'video_edit','running',${randomUUID()},'desktop',now()-interval '1 hour',${pid},${host},${attempt},${started})`;
    }
    await sql`select public.requeue_stale(120)`;
    const recovered = await recoverEditAttempts(client);
    expect(recovered.has("video-edit-" + dead.replaceAll("-", ""))).toBe(true);
    for (const [attempt, status] of [
      [dead, "queued"],
      [live, "running"],
      [foreign, "running"],
      [unknown, "running"],
      [reused, "queued"],
    ]) {
      expect(
        await sql`select status from public.jobs where edit_attempt=${attempt!}`,
      ).toEqual([{ status }]);
    }
  } finally {
    try {
      await sql`delete from public.projects where id=${project}`;
      await sql`delete from auth.users where id=${owner}`;
      await sql`delete from public.admin_allowlist where email=${email}`;
    } finally {
      await sql.end();
    }
  }
});
