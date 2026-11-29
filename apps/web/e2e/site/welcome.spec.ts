import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signInLink } from "../../../../ops/sign-in-link";
import { serviceClient } from "../support";

async function checkAccessibility(page: Page) {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations
      .filter((v) => v.impact === "serious" || v.impact === "critical")
      .map((v) => v.id),
  ).toEqual([]);
}

for (const width of [390, 1024, 1440]) {
  test(`welcome saves a keyboard choice and opens the studio at ${width}px`, async ({
    page,
    baseURL,
  }) => {
    const db = serviceClient();
    const email = `welcome-${randomUUID()}@mellodifai.test`;
    let id: string | undefined;
    try {
      const allowed = await db
        .from("admin_allowlist")
        .insert({ email, role: "customer" });
      if (allowed.error) throw new Error("Cannot prepare welcome account");
      const created = await db.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { first_name: "Ada" },
      });
      id = created.data.user?.id;
      if (!id) throw new Error("Cannot create welcome account");

      const origin = new URL(baseURL ?? "").origin;
      const lang = width === 1024 ? "it" : "en";
      await page
        .context()
        .addCookies([{ name: "mellodifai_lang", value: lang, url: origin }]);
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/welcome");
      await expect(page).toHaveURL(/\/login\?next=%2Fwelcome/u);
      const link = new URL(await signInLink(db.auth.admin, email, origin));
      link.searchParams.set("next", "/welcome/ready");
      await page.goto(link.href);
      await expect(page).toHaveURL(/\/welcome$/u);
      const next = page.getByRole("button", { name: /Continue|Continua/u });
      await expect(next).toBeDisabled();
      await expect(page.getByRole("radio")).toHaveCount(8);
      await expect(
        page.getByRole("heading", {
          name: /Example song edits|Esempi di modifiche musicali/u,
        }),
      ).toBeVisible();
      await expect(page.getByRole("listitem")).toHaveCount(6);
      await expect(
        page.getByRole("link", { name: /Back|Indietro/u }),
      ).toHaveAttribute("href", "/settings");
      if (width !== 1024) await checkAccessibility(page);
      // Engines differ on whether links participate in default Tab navigation.
      const firstChoice = page.getByRole("radio").first();
      for (let tab = 0; tab < 12; tab++) {
        await page.keyboard.press("Tab");
        if (
          await firstChoice.evaluate(
            (input) => input === document.activeElement,
          )
        )
          break;
      }
      await expect(page.getByRole("radio").first()).toBeFocused();
      await page.keyboard.press("Space");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("radio").nth(1)).toBeChecked();
      await expect(next).toBeEnabled();
      if (width !== 1024) await checkAccessibility(page);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/welcome\/ready$/u);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        "Ada",
      );
      const meta = (await db.auth.admin.getUserById(id)).data.user
        ?.user_metadata;
      expect(meta?.welcome_answer).toBe("lyrics");
      await expect(
        page.getByRole("link", { name: /desktop/i }),
      ).toHaveAttribute("href", "/desktop");
      if (width !== 1024) await checkAccessibility(page);
      await page
        .getByRole("link", {
          name: lang === "it" ? "Apri lo studio" : "Open the studio",
        })
        .click();
      await expect(page).toHaveURL(/\/create$/u);
      await page.goto("/settings");
      await page
        .getByRole("link", {
          name: lang === "it" ? "Lavorare sul testo" : "Shape lyrics",
        })
        .click();
      await expect(page.getByRole("radio").nth(1)).toBeChecked();
      const returning = await page.request.get("/welcome?first=1", {
        maxRedirects: 0,
      });
      expect(returning.status()).toBe(303);
      expect(returning.headers().location).toBe("/create");
      if (width === 1440) {
        const plain = await page
          .context()
          .browser()
          ?.newContext({
            baseURL: origin,
            storageState: await page.context().storageState(),
            javaScriptEnabled: false,
          });
        if (!plain) throw new Error("Missing browser context");
        try {
          const fallback = await plain.newPage();
          await fallback.goto("/welcome");
          await fallback.getByRole("radio").last().check();
          await fallback
            .getByRole("button", { name: "Continue", exact: true })
            .click();
          await expect(fallback).toHaveURL(/\/welcome\/ready$/u);
          await expect(
            fallback.getByRole("link", { name: "Open the studio" }),
          ).toBeVisible();
          const updated = await db.auth.admin.getUserById(id);
          expect(updated.data.user?.user_metadata.welcome_answer).toBe(
            "explore",
          );
        } finally {
          await plain.close();
        }
      }
    } finally {
      if (id) expect((await db.auth.admin.deleteUser(id)).error).toBeNull();
      expect(
        (await db.from("admin_allowlist").delete().eq("email", email)).error,
      ).toBeNull();
    }
  });
}
