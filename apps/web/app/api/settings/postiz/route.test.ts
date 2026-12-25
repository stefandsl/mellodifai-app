// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ ctx: vi.fn(), op: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/ops/context", () => ({ sessionCtx: mocks.ctx }));
vi.mock("@/lib/ops/run", () => ({ runOp: mocks.op }));
vi.mock("@/lib/postiz-settings", () => ({ connectPostiz: mocks.save }));

import { POST } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.ctx.mockResolvedValue({ user_id: "owner", remote: false });
  mocks.op.mockResolvedValue({ ok: true });
});
const submit = (origin = "http://localhost") =>
  POST(
    new Request("http://localhost/api/settings/postiz", {
      method: "POST",
      headers: { origin },
      body: JSON.stringify({
        url: "http://localhost",
        key: crypto.randomUUID(),
      }),
    }),
  );
it("checks session locality and owner authorization before touching credentials", async () => {
  mocks.ctx.mockResolvedValueOnce({ user_id: "owner", remote: true });
  expect((await submit()).status).toBe(403);
  mocks.op.mockResolvedValueOnce({ ok: false });
  expect((await submit()).status).toBe(403);
  expect((await submit("https://elsewhere.test")).status).toBe(403);
  expect(mocks.save.mock.calls.length).toBe(0);
});
