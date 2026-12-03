import { afterEach, expect, it, vi } from "vitest";
import * as supervisor from "../src/comfy/supervisor.js";
import { main } from "../src/main.js";
import * as secretStore from "../src/secrets.js";
import * as balance from "../src/stages/generate-song.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([false, true])(
  "gates the startup balance clock on Kie availability (%s)",
  async (present) => {
    vi.useFakeTimers();
    vi.stubEnv("WORKER_FAKE", undefined);
    vi.stubEnv("MELLODIFAI_LOCAL_ENGINES", "on");
    vi.spyOn(secretStore, "loadSecrets").mockResolvedValue({
      values: {
        SUPABASE_URL: "http://127.0.0.1:55335",
        SUPABASE_SERVICE_ROLE_KEY: "fixture",
        ...(present ? { KIE_API_KEY: "fixture" } : {}),
      },
      redact: (text) => text,
    });
    const refresh = vi
      .spyOn(balance, "refreshBalance")
      .mockImplementation(async () => {});
    vi.spyOn(supervisor, "createComfySupervisor").mockImplementation(() => {
      throw new Error("end of startup fixture");
    });
    await expect(main()).rejects.toThrow("end of startup fixture");
    await vi.advanceTimersByTimeAsync(600000);
    expect(refresh.mock.calls.length).toBe(present ? 2 : 0);
  },
);
