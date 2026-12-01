import { refresh } from "next/cache";
import { headers } from "next/headers";
import { expect, it, vi } from "vitest";
import { refreshStudioData } from "./refresh-studio";

vi.mock("next/cache", () => ({ refresh: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn() }));

it.each([{}, { "cf-ray": "test-ray" }])(
  "refreshes the current studio session with headers %j",
  async (values) => {
    vi.mocked(refresh).mockClear();
    vi.mocked(headers).mockResolvedValue(new Headers(values as HeadersInit));
    await refreshStudioData();
    expect(refresh).toHaveBeenCalledOnce();
  },
);
