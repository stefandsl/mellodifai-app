import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  type Catalog,
  changeWorkspace,
  type Edition,
  emptyWorkspace,
  type Workspace,
} from "@/lib/production/model";
import { ProductionStudio } from "./studio";

const actions = vi.hoisted(() => ({
  saveReview: vi.fn(),
  renderStudioVideo: vi.fn(),
  cancelStudioVideo: vi.fn(),
}));
vi.mock("@/app/actions/production", () => actions);
vi.mock("@/app/actions/songs-from-songs", () => ({ importSong: vi.fn() }));
vi.mock("../worker-state", () => ({
  useWorkerState: () => ({ online: true }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const edition: Edition = {
  id: "demo",
  title: "Test mix",
  template: "Lyrics",
  fingerprint: "master-1",
  locale: "en-AU",
  lyrics: "",
  questions: [],
  recordings: ["a", "b"].map((id) => ({
    id,
    title: id.toUpperCase(),
    video: `/api/studio/media/${id.repeat(32)}`,
    waveform: [10, 25, 16],
    metrics: {
      width: 1920,
      height: 1080,
      duration: 60,
      lufs: -14,
      peak: id === "a" ? -0.8 : -1.2,
      decoded: true,
      audio: true,
    },
    motion: { id: id.repeat(64), checks: [], frames: [] },
    lines: [
      { id: "verse", section: "Hook", text: "One line", start: 5, end: 9 },
    ],
    scenes: [{ id: "shot", label: "Intro", time: 0 }],
  })),
};
const catalog: Catalog = {
  schema: 1,
  generatedAt: "2026-01-02",
  families: [{ id: "family", title: "Demo", concept: "", editions: [edition] }],
  results: [],
};

const chooseB = (state: Workspace) =>
  changeWorkspace(
    state,
    edition,
    { type: "take", id: "b" },
    () => crypto.randomUUID(),
    () => "2026-01-02",
  );
const approveB = () =>
  changeWorkspace(
    chooseB(emptyWorkspace()),
    edition,
    { type: "approve", id: "b" },
    () => crypto.randomUUID(),
    () => "2026-01-02",
  );

const button = (name: string | RegExp) => screen.getByRole("button", { name });
function studio(initial = emptyWorkspace()) {
  render(
    <LocaleProvider value="it">
      <TooltipProvider>
        <ProductionStudio
          catalog={catalog}
          projects={[]}
          initial={initial}
          isLocal
          hasStorageError={false}
        />
      </TooltipProvider>
    </LocaleProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it("retains the playback position without silently choosing or approving the take", async () => {
  studio();
  expect(screen.getByText("Inglese australiano")).toBeInTheDocument();
  const a = screen.getByLabelText<HTMLVideoElement>(edition.title, {
    selector: "video",
  });
  a.currentTime = 26;
  fireEvent.timeUpdate(a);
  fireEvent.click(button("Ascolta take B"));
  const b = screen.getByLabelText<HTMLVideoElement>(edition.title, {
    selector: "video",
  });
  expect(b).not.toBe(a);
  Object.defineProperty(b, "duration", { value: 60 });
  fireEvent.loadedMetadata(b);
  expect(b.currentTime).toBe(26);
  expect(actions.saveReview).not.toHaveBeenCalled();
  actions.saveReview.mockResolvedValue({
    ok: true,
    state: chooseB(emptyWorkspace()),
  });
  fireEvent.click(button("Scegli la take B"));
  expect(
    await screen.findByRole("button", { name: "Approva montaggio" }),
  ).toBeEnabled();
  expect(actions.saveReview).toHaveBeenCalledExactlyOnceWith({
    revision: 0,
    edition: edition.id,
    fingerprint: edition.fingerprint,
    change: { type: "take", id: "b" },
  });
  fireEvent.click(button("Uscita"));
  expect(
    screen.queryByRole("button", { name: /Renderizza copia 4K/ }),
  ).not.toBeInTheDocument();
  expect(actions.renderStudioVideo).not.toHaveBeenCalled();
});

it("blocks stale writes after another window changes the review", async () => {
  actions.saveReview.mockResolvedValue({ ok: false, reason: "changed" });
  studio();
  fireEvent.click(button("Scegli la take A"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Un’altra finestra",
  );
  fireEvent.click(button("Scegli la take A"));
  expect(actions.saveReview).toHaveBeenCalledTimes(1);
});

it.each([200, 404])(
  "checks a failed local video with an owner-only HEAD request (%i)",
  async (status) => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
    studio();
    fireEvent.error(
      screen.getByLabelText(edition.title, { selector: "video" }),
    );
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      edition.recordings[0].video,
      expect.objectContaining({
        method: "HEAD",
        mode: "same-origin",
        redirect: "error",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        status === 200 ? "Edge o Firefox" : "aggiorna il catalogo",
      ),
    );
  },
);

it.each([false, true])(
  "requires available space and a separate confirmation for 4K (enough %s)",
  async (enough) => {
    const capacity = {
      separate: true,
      dataReady: true,
      estimatedBytes: 2 ** 29,
      availableBytes: enough ? 2 ** 30 : 0,
      enough,
    };
    vi.mocked(fetch).mockImplementation(async () =>
      Response.json({
        busy: false,
        master: null,
        preview: null,
        space: { master: capacity, preview: null },
      }),
    );
    actions.renderStudioVideo.mockResolvedValue("waiting");
    studio(approveB());
    fireEvent.click(button("Uscita"));
    await screen.findByText(/Disco video/);
    const start = button(/Renderizza copia 4K/);
    if (!enough) {
      expect(start).toBeDisabled();
      expect(screen.getByText(/Spazio insufficiente/)).toBeVisible();
      expect(actions.renderStudioVideo).not.toHaveBeenCalled();
      return;
    }
    expect(start).toBeEnabled();
    fireEvent.click(start);
    expect(await screen.findByRole("dialog")).toHaveTextContent("Nessun invio");
    expect(actions.renderStudioVideo).not.toHaveBeenCalled();
    fireEvent.click(button("Avvia rendering"));
    await waitFor(() =>
      expect(actions.renderStudioVideo).toHaveBeenCalledExactlyOnceWith({
        mode: "master",
        recipe: "b".repeat(64),
        from: 0,
      }),
    );
  },
);
