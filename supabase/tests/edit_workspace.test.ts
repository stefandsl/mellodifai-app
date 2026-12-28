import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { editWorkspaceProtection } from "../../apps/worker/src/video-edit/sweep";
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
