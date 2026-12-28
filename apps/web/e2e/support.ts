import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { signInLink } from "../../../ops/sign-in-link";
import { localSupabaseUrl } from "./local-env";

export const E2E_ADMIN_EMAIL =
  process.env.E2E_ADMIN_EMAIL ?? "e2e-admin@mellodifai.test";
const workerId = process.env.E2E_WORKER_ID ?? "e2e-worker";
const workerRoot = fileURLToPath(new URL("../../worker/", import.meta.url));
const workerRequire = createRequire(
  new URL("../../worker/package.json", import.meta.url),
);

export function screenshotDir() {
  const root = process.env.MELLODIFAI_ROOT ?? process.env.RUNNER_TEMP;
  if (!root) throw new Error("E2E requires a runtime root for screenshots");
  return process.env.E2E_SCREENSHOT_DIR ?? join(root, "test-results/screens");
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required for E2E tests`);
  return value;
}

export function serviceClient() {
  return createClient(
    localSupabaseUrl(),
    required("SUPABASE_SERVICE_ROLE_KEY"),
  );
}

export async function signIn(
  page: Page,
  email = E2E_ADMIN_EMAIL,
  next = "/create",
  baseURL?: string,
) {
  localSupabaseUrl();
  if (!baseURL) await page.goto("/login");
  const link = await signInLink(
    serviceClient().auth.admin,
    email,
    new URL(baseURL ?? page.url()).origin,
  );
  const confirm = new URL(link);
  confirm.searchParams.set("next", next);
  await page.goto(confirm.href);
  await expect(page).toHaveURL(new URL(next, confirm.origin).href);
}

export async function createFrenchProject(page: Page, topic: string) {
  localSupabaseUrl();
  if (new URL(page.url()).pathname !== "/create") await page.goto("/create");
  // The form fades in only after hydration and persisted draft restoration.
  await expect(page.getByRole("form", { name: "Crea canzone" })).toHaveCSS(
    "opacity",
    "1",
  );
  await page.getByRole("radio", { name: "Avanzato" }).click();
  await page.getByRole("textbox", { name: "Stili" }).fill("Pop luminoso");
  await page.getByPlaceholder("Titolo della canzone (facoltativo)").fill(topic);
  await page.getByRole("button", { name: /^Lingue:/u }).click();
  const italian = page.getByRole("menuitemcheckbox", { name: /Italiano/u });
  const french = page.getByRole("menuitemcheckbox", { name: /Francese/u });
  if ((await italian.getAttribute("aria-checked")) === "true")
    await italian.click();
  await expect(italian).toHaveAttribute("aria-checked", "false");
  if ((await french.getAttribute("aria-checked")) === "false")
    await french.click();
  await expect(french).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Crea canzone" }).click();
  await page.getByRole("link", { name: topic }).first().click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+\?lang=fr/u);
}

export async function getAdminId() {
  const db = serviceClient();
  const { data, error } = await db
    .from("profiles")
    .select("id")
    .eq("email", E2E_ADMIN_EMAIL)
    .single();
  if (error || !data)
    throw error ?? new Error("E2E admin profile was not found");
  return data.id as string;
}

export async function removeE2EWorker() {
  const { error } = await serviceClient()
    .from("workers")
    .delete()
    .eq("id", workerId);
  if (error) throw error;
}

export async function startFakeWorker(
  ownerId?: string,
  workerId = "e2e-worker",
) {
  const supabaseUrl = localSupabaseUrl();
  const child = spawn(
    process.execPath,
    [
      workerRequire.resolve("tsx/cli"),
      fileURLToPath(new URL("../../worker/src/main.ts", import.meta.url)),
    ],
    {
      cwd: workerRoot,
      windowsHide: true,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        WORKER_FAKE: "1",
        WORKER_ENV_FILES: "",
        SUPABASE_URL: supabaseUrl,
        SUPABASE_SERVICE_ROLE_KEY: required("SUPABASE_SERVICE_ROLE_KEY"),
        WORKER_ID: workerId,
        WORKER_OWNER_ID: ownerId ?? (await getAdminId()),
      },
      stdio: "ignore",
    },
  );
  await expect
    .poll(
      async () => {
        const { data } = await serviceClient()
          .from("workers")
          .select("id")
          .eq("id", workerId)
          .maybeSingle();
        return data?.id;
      },
      { timeout: 30_000 },
    )
    .toBe(workerId);
  return child;
}

export async function stopWorker(child: ChildProcess) {
  if (!child.pid) return;
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = execFile(
        "taskkill.exe",
        ["/PID", String(child.pid), "/T", "/F"],
        { windowsHide: true },
      );
      killer.once("close", () => resolve());
      killer.once("error", () => resolve());
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}
