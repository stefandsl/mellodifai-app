import { randomUUID } from "node:crypto";
import { serviceClient } from "./support";

// The link and draft tests share one disposable account across the three engines.
export default async function setupAuth() {
  const db = serviceClient();
  const email = `c10-${randomUUID()}@mellodifai.test`;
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
    if (error || !id) throw new Error("Could not create the auth test account");
    process.env.E2E_ADMIN_EMAIL = email;
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
