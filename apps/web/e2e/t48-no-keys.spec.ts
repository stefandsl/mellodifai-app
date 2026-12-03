import { expect, test } from "@playwright/test";
import { E2E_ADMIN_EMAIL, getAdminId, serviceClient, signIn } from "./support";

const WORKER_ID = "e2e-t48-no-keys";
const NULL_LAST_SEEN_WORKER_ID = "e2e-t48-null-last-seen";

test("no-keys desktop flow: create blocks before queuing, failed job hides paths, credits asks for kie key, headings exist", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const db = serviceClient();
  const adminId = await getAdminId();
  let projectId: string | null = null;

  // Also insert a worker row with last_seen = null (as DB tests or newly registered workers
  // can leave behind) to verify ORDER BY last_seen DESC NULLS LAST picks the active worker.
  const { error: nullErr } = await db.from("workers").upsert({
    id: NULL_LAST_SEEN_WORKER_ID,
    owner_id: adminId,
    last_seen: null,
    kie_balance: null,
    engines: {},
  });
  if (nullErr) throw nullErr;

  // Insert a worker row reporting no API keys configured and no kie balance.
  const { error: upsertErr } = await db.from("workers").upsert({
    id: WORKER_ID,
    owner_id: adminId,
    last_seen: new Date(Date.now() + 60_000).toISOString(),
    kie_balance: null,
    engines: { keys: { openrouter: false, kie: false } },
  });
  if (upsertErr) throw upsertErr;

  try {
    await signIn(page, E2E_ADMIN_EMAIL, "/create");

    // Bug 5: /create has an accessible h1.
    await expect(page.locator("main h1")).toHaveCount(1);

    // Bug 1 (pre-queue check): /create names missing OpenRouter and kie keys and links to
    // Le tue chiavi only on desktop installs (and to Crediti for server admins).
    await expect(page.getByRole("form", { name: "Crea canzone" })).toHaveCSS(
      "opacity",
      "1",
    );
    const missingNotice = page.locator("[data-missing-keys]");
    await expect(missingNotice).toBeVisible();
    await expect(missingNotice).toContainText("OpenRouter");
    await expect(missingNotice).toContainText("kie");
    if (process.env.MDF_DESKTOP === "1") {
      await expect(
        missingNotice.getByRole("link", { name: "Le tue chiavi" }),
      ).toHaveAttribute("href", "/settings#keys");
    } else {
      await expect(
        missingNotice.getByRole("link", { name: "Crediti" }),
      ).toHaveAttribute("href", "/credits");
      await expect(
        missingNotice.getByRole("link", { name: "Le tue chiavi" }),
      ).toHaveCount(0);
    }

    const { count: beforeCount, error: countErr } = await db
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", adminId);
    if (countErr) throw countErr;

    await page
      .getByLabel("Descrivi la canzone")
      .fill("Una canzone pop allegra sul mare d'estate, 30 secondi");
    const submit = page.getByRole("button", { name: "Crea canzone" });
    await expect(submit).toHaveAttribute("aria-disabled", "true");
    await expect(submit).toHaveJSProperty("disabled", true);
    await submit.evaluate((button: HTMLButtonElement) => button.click());
    await page.waitForTimeout(300);

    const { count: afterCount, error: afterErr } = await db
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("owner_id", adminId);
    if (afterErr) throw afterErr;
    expect(afterCount).toBe(beforeCount);

    // Bug 1 (failed job error mapping): raw ENOENT path maps to plain Italian, no file path shown.
    const { data: project, error: projErr } = await db
      .from("projects")
      .insert({
        owner_id: adminId,
        topic: "T48 failed error check",
        theme: "vbp",
      })
      .select("id")
      .single();
    if (projErr || !project)
      throw projErr ?? new Error("project insert failed");
    projectId = project.id as string;

    const { data: version, error: verErr } = await db
      .from("versions")
      .insert({
        owner_id: adminId,
        project_id: projectId,
        lang: "it",
        status: "failed",
      })
      .select("id")
      .single();
    if (verErr || !version) throw verErr ?? new Error("version insert failed");

    const { error: jobErr } = await db.from("jobs").insert({
      owner_id: adminId,
      version_id: version.id,
      stage: "draft_lyrics",
      status: "failed",
      idempotency_key: `t48-failed-${Date.now()}`,
      error:
        "ENOENT: no such file or directory, open 'E:\\MellodifAI-App\\data\\engine\\versions\\it\\lyrics.txt'",
    });
    if (jobErr) throw jobErr;

    await page.goto(`/projects/${projectId}?lang=it`);
    const alert = page.locator("main [role='alert']").first();
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("motore");
    await expect(alert).not.toContainText("ENOENT");
    await expect(alert).not.toContainText("E:\\");
    await expect(alert).not.toContainText("lyrics.txt");

    // Bug 2: /credits without a kie key guides the admin to add the kie key.
    await page.goto("/credits");
    await expect(page.getByText("Aggiungi la tua chiave kie")).toBeVisible();
    if (process.env.MDF_DESKTOP === "1") {
      await expect(
        page.getByRole("link", { name: "Le tue chiavi" }),
      ).toHaveAttribute("href", "/settings#keys");
    } else {
      await expect(page.getByText(/menu Start di Windows/u)).toHaveCount(0);
    }
    await expect(page.getByText(/canzoni ancora possibili/u)).toHaveCount(0);

    // Bug 5: /library has an accessible h1.
    await page.goto("/library");
    await expect(page.locator("main h1")).toHaveCount(1);
  } finally {
    await db
      .from("workers")
      .delete()
      .in("id", [WORKER_ID, NULL_LAST_SEEN_WORKER_ID]);
    if (projectId) await db.from("projects").delete().eq("id", projectId);
  }
});
