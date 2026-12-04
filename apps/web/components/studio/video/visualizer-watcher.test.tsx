import { defaultVisualizerParams } from "@mellodifai/shared";
import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/components/locale-provider";
import { isVisualizerSettled, useVideoStudio } from "@/store/video-studio";
import { VisualizerWatcher } from "./visualizer-watcher";

const mock = vi.hoisted(() => ({
  jobsIn: vi.fn(),
  rpc: vi.fn(),
  refreshStudio: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === "jobs") {
        return {
          select: () => ({
            in: mock.jobsIn,
          }),
        };
      }
      if (table === "renders") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: vi.fn(async () => ({ data: null })),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: mock.rpc,
  }),
}));
vi.mock("@/lib/studio/refresh", () => ({
  refreshStudio: mock.refreshStudio,
}));
vi.mock("@/app/actions/visualizer", () => ({
  requestVisualizer: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: mock.toast }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  mock.rpc.mockResolvedValue({ data: [] });
  useVideoStudio.setState({
    open: false,
    clip: null,
    setup: false,
    tab: "preset",
    params: defaultVisualizerParams(),
    watched: [
      {
        jobId: "job-1",
        clipId: "clip-1",
        title: "Solo un caffè",
        aspect: "16:9",
        params: defaultVisualizerParams(),
        status: "queued",
      },
    ],
    settled: {},
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("VisualizerWatcher", () => {
  it("does not start an overlapping poll while the previous poll is still pending", async () => {
    const firstPoll = deferred<{
      data: {
        id: string;
        status: string;
        error: string | null;
        started_at: string | null;
        render_id: string | null;
      }[];
    }>();
    const secondPoll = deferred<{
      data: {
        id: string;
        status: string;
        error: string | null;
        started_at: string | null;
        render_id: string | null;
      }[];
    }>();
    mock.jobsIn
      .mockReturnValueOnce(firstPoll.promise)
      .mockReturnValueOnce(secondPoll.promise);

    const { unmount } = render(
      <LocaleProvider value="it">
        <VisualizerWatcher />
      </LocaleProvider>,
    );

    expect(mock.jobsIn).toHaveBeenCalledTimes(1);

    // Advance across multiple poll intervals while the first poll is still pending.
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(mock.jobsIn).toHaveBeenCalledTimes(1);

    // Once the first poll finishes, the next interval starts a second poll.
    await act(async () => {
      firstPoll.resolve({
        data: [
          {
            id: "job-1",
            status: "queued",
            error: null,
            started_at: null,
            render_id: "r-1",
          },
        ],
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(mock.jobsIn).toHaveBeenCalledTimes(2);

    unmount();
  });

  it("records the finished attempt timestamps when unwatching a terminal job", async () => {
    mock.jobsIn.mockResolvedValueOnce({
      data: [
        {
          id: "job-1",
          status: "failed",
          error: "boom",
          created_at: "2026-12-02T10:00:00Z",
          started_at: "2026-12-02T10:00:05Z",
          render_id: "r-1",
        },
      ],
    });

    const { unmount } = render(
      <LocaleProvider value="it">
        <VisualizerWatcher />
      </LocaleProvider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(useVideoStudio.getState().watched).toEqual([]);
    expect(useVideoStudio.getState().settled["job-1"]).toEqual({
      requestedAt: "2026-12-02T10:00:00Z",
    });
    expect(mock.refreshStudio).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("keeps a retried job settled when stale props have an earlier startedAt", async () => {
    mock.jobsIn.mockResolvedValueOnce({
      data: [
        {
          id: "job-1",
          status: "done",
          error: null,
          created_at: "2026-12-02T10:00:00Z",
          started_at: "2026-12-02T10:02:00Z",
          render_id: null,
        },
      ],
    });

    const { unmount } = render(
      <LocaleProvider value="it">
        <VisualizerWatcher />
      </LocaleProvider>,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      isVisualizerSettled(useVideoStudio.getState().settled, {
        jobId: "job-1",
        requestedAt: "2026-12-02T10:00:00Z",
        startedAt: "2026-12-02T10:00:05Z",
      }),
    ).toBe(true);

    unmount();
  });
});

it.each([
  [
    "Remotion exited 1 C:/private/render.js",
    "Il motore video si è fermato. Consulta il registro del worker per i dettagli.",
  ],
  [
    "python exited 1: codec rejected input",
    "python exited 1: codec rejected input",
  ],
])(
  "shows the worker failure notification for %s",
  async (error, description) => {
    mock.jobsIn.mockResolvedValue({
      data: [
        {
          id: "job-1",
          status: "failed",
          error,
        },
      ],
    });
    await act(async () => {
      render(
        <LocaleProvider value="it">
          <VisualizerWatcher />
        </LocaleProvider>,
      );
    });
    expect(mock.toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        description,
      }),
    );
  },
);
