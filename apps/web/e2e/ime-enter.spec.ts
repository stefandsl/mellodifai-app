import { expect, test } from "@playwright/test";
import { signIn } from "./support";

test("the tempo field commits only after IME confirmation", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("radio", { name: "Avanzato" }).click();
  await page.getByRole("button", { name: /^Tempo \(BPM\):/u }).click();
  const field = page.getByRole("textbox", { name: "Tempo (BPM)" });
  await field.dispatchEvent("compositionstart", { data: "" });
  await field.fill("128");
  await field.dispatchEvent("compositionupdate", { data: "128" });
  await field.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("128");
  await field.dispatchEvent("compositionend", { data: "128" });
  await field.dispatchEvent("keydown", {
    key: "Enter",
    keyCode: 229,
    isComposing: false,
  });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("128");
  await field.press("Enter");
  await expect(
    page.getByRole("button", { name: "Tempo (BPM): 128" }),
  ).toBeVisible();
});
