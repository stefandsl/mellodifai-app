import { expect } from "@playwright/test";
import { signInLink } from "../../../ops/sign-in-link";
import { COMPOSER_DRAFT_KEY } from "../lib/site/composer-draft";
import { test } from "./auth-fixture";
import { serviceClient } from "./support";

// The opt-in lab run exercises the same provisioned-account flow through signup.
const emailPage =
  process.env.MELLODIFAI_SIGNUP_OPEN === "1" ? "/signup" : "/login";

test(`sign in with the 6-digit code from the mail catcher on ${emailPage}`, async ({
  page,
  request,
  accountEmail: email,
}) => {
  await page.goto(`${emailPage}?next=%2Flibrary`);
  // Fail before requesting mail if the code UI is missing.
  await expect(page.getByLabel("Codice a 6 cifre")).toBeVisible({
    timeout: 5000,
  });
  const mailpit = process.env.MAILPIT_URL;
  if (!mailpit)
    throw new Error("MAILPIT_URL from stack.ts env-file is required");
  const inbox = async (): Promise<string[]> => {
    const response = await request.get(`${mailpit}/api/v1/search`, {
      params: { query: `to:${email}` },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).messages.map(
      (message: { ID: string }) => message.ID,
    );
  };
  expect(await inbox()).toHaveLength(0);
  await page.getByLabel("Indirizzo email").fill(email);
  await page.getByRole("button", { name: "Invia link di accesso" }).click();
  await expect.poll(inbox).toHaveLength(1);
  const [messageId] = await inbox();
  const message = await (
    await request.get(`${mailpit}/api/v1/message/${messageId}`)
  ).json();
  const code = /\b\d{6}\b/u.exec(message.Text ?? "")?.[0];
  if (!code) throw new Error("Email did not contain a six-digit code");
  if (
    !message.HTML.includes("/auth/confirm?next=%2Flibrary") ||
    !message.HTML.includes("token_hash=")
  )
    throw new Error("Email did not contain the confirmation link");
  await page.getByLabel("Codice a 6 cifre").fill(code);
  await page.getByRole("button", { name: "Accedi con il codice" }).click();
  await expect(page).toHaveURL(/\/library$/u);
  await page.goto("/");
  await expect(page).toHaveURL(/\/create$/u);
  await page.goto("/library");
  await page.reload();
  await expect(page).toHaveURL(/\/library$/u);
});

test("non-allowlisted addresses receive the neutral login response without a session", async ({
  page,
}) => {
  const email = `not-allowed-${Date.now()}@mellodifai.test`;
  await page.goto("/login");
  await page.getByLabel("Indirizzo email").fill(email);
  await page.getByRole("button", { name: "Invia link di accesso" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Se l'indirizzo è abilitato riceverai un link.",
  );
  await page.goto("/library");
  await expect(page).toHaveURL(/\/login$/u);
  const { data, error } = await serviceClient()
    .from("profiles")
    .select("id")
    .eq("email", email);
  if (error) throw error;
  expect(data).toHaveLength(0);
});

test("home hero composer multi-line draft survives magic-link sign-in in a new tab without putting text in any URL", async ({
  page,
  context,
  accountEmail,
}) => {
  const twoLines =
    "Keep the acoustic guitar at 94 BPM\nRewrite the chorus in warm Italian";
  const seenUrls: string[] = [];
  const watchUrls = (p: typeof page) => {
    p.on("framenavigated", (frame) => {
      if (frame === p.mainFrame()) seenUrls.push(frame.url());
    });
  };
  watchUrls(page);

  await page.goto("/");
  const heroInput = page.locator("#hero-composer-input");
  await heroInput.fill(twoLines);
  await page.locator(".site-composer .site-hero__primary").click();
  await page.waitForURL(/\/login\?/u);

  const loginUrl = new URL(page.url());
  expect(loginUrl.pathname).toBe("/login");
  expect(loginUrl.searchParams.get("prompt")).toBeNull();
  const nextParam = loginUrl.searchParams.get("next");
  expect(nextParam).toBe("/create?draft=1");

  // Simulate opening the magic link from email in a brand-new tab.
  const confirmUrl = new URL(
    await signInLink(serviceClient().auth.admin, accountEmail, loginUrl.origin),
  );
  confirmUrl.searchParams.set("next", nextParam ?? "/create?draft=1");

  const magicTab = await context.newPage();
  watchUrls(magicTab);
  await magicTab.goto(confirmUrl.href);
  await expect(magicTab).toHaveURL(/\/create$/u);

  const studioPrompt = magicTab.locator("#simple-prompt");
  await expect(studioPrompt).toHaveValue(twoLines);
  expect(
    await magicTab.evaluate(
      (key) => window.localStorage.getItem(key),
      COMPOSER_DRAFT_KEY,
    ),
  ).toBeNull();

  // No URL in the whole flow ever carried either line of the user's prompt.
  for (const url of seenUrls) {
    expect(url).not.toContain("acoustic");
    expect(url).not.toContain("Italian");
    expect(url).not.toContain("prompt=");
  }
  await magicTab.close();
});
