import { randomUUID } from "node:crypto";
import { test as base } from "@playwright/test";
import { serviceClient } from "./support";

export const test = base.extend<{ accountEmail: string }>({
  accountEmail: async ({ browserName }, use) => {
    const db = serviceClient();
    const email = `auth-${browserName}-${randomUUID()}@mellodifai.test`;
    const { error: allowError } = await db
      .from("admin_allowlist")
      .insert({ email, role: "customer" });
    if (allowError) throw new Error("Could not allow the auth test account");
    let id: string | undefined;
    const cleanup = async () => {
      const results = await Promise.allSettled([
        id ? db.auth.admin.deleteUser(id) : Promise.resolve({ error: null }),
        db.from("admin_allowlist").delete().eq("email", email),
      ]);
      if (
        results.some(
          (result) => result.status === "rejected" || result.value.error,
        )
      )
        throw new Error(
          "Could not remove the auth test account or allowlist entry",
        );
    };
    try {
      const { data, error } = await db.auth.admin.createUser({
        email,
        email_confirm: true,
      });
      id = data.user?.id;
      if (error || !id)
        throw new Error("Could not create the auth test account");
      await use(email);
    } finally {
      await cleanup();
    }
  },
});
