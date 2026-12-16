import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/components/locale-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type Track, usePlayer } from "@/store/player";
import { useReactions } from "@/store/reactions";
import { PlayerBar } from "./player-bar";

const mock = vi.hoisted(() => ({
  pathname: vi.fn(() => "/library"),
  setReaction: vi.fn(async (_input: unknown) => ({ ok: true as boolean })),
  countPlay: vi.fn(async (_input: unknown) => ({ ok: true as boolean })),
  refresh: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/app/actions/library", () => ({
  setReaction: mock.setReaction,
  countPlay: mock.countPlay,
}));
vi.mock("next/navigation", () => ({
  usePathname: mock.pathname,
  useRouter: () => ({ refresh: mock.refresh, push: vi.fn() }),
}));
vi.mock("sonner", () => ({ toast: mock.toast }));

const track = (patch: Partial<Track> = {}): Track => ({
  id: "v1",
  title: "Lunedì",
  subtitle: "IT · v6",
  audioUrl: "https://s/v1.mp3",
  videoUrl: null,
  href: "/projects/p1?lang=it",
  art: "",
  reaction: "none",
  ...patch,
});

function bar() {
  render(
    <LocaleProvider value="it">
      <TooltipProvider>
        <PlayerBar />
      </TooltipProvider>
    </LocaleProvider>,
  );
  return document.querySelector("audio") as HTMLAudioElement;
}
// jsdom does not play media: the element only needs a clock the test can move.
function at(audio: HTMLAudioElement, seconds: number) {
  Object.defineProperty(audio, "currentTime", {
    configurable: true,
    writable: true,
    value: seconds,
  });
  fireEvent.timeUpdate(audio);
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.pathname.mockReturnValue("/library");
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  HTMLMediaElement.prototype.pause = vi.fn();
  useReactions.setState({ server: {}, over: {}, pending: {} });
  usePlayer.setState({
    queue: [track()],
    index: 0,
    playing: true,
    time: 0,
    duration: 200,
    showQueue: false,
    showVideo: false,
    showNow: false,
    repeat: "off",
    speed: 1,
    shuffle: false,
  });
  localStorage.clear();
});

it("hides only the empty global player while the studio has its own deck", () => {
  mock.pathname.mockReturnValue("/studio");
  usePlayer.setState({ queue: [], index: -1, playing: false });
  bar();
  expect(screen.getByLabelText("Player")).toHaveClass("hidden");
});

it("keeps a library song accessible in the studio", () => {
  mock.pathname.mockReturnValue("/studio");
  bar();
  expect(screen.getByLabelText("Player")).not.toHaveClass("hidden");
});

it("likes the playing song from the player bar and clears it again", async () => {
  bar();
  const like = screen.getByRole("button", { name: "Mi piace" });
  const dislike = screen.getByRole("button", { name: "Non mi piace" });
  expect(like).toHaveAttribute("aria-pressed", "false");
  await userEvent.click(like);
  expect(mock.setReaction).toHaveBeenLastCalledWith({
    versionId: "v1",
    reaction: "like",
  });
  expect(like).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(dislike);
  expect(like).toHaveAttribute("aria-pressed", "false");
  expect(dislike).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(dislike);
  expect(mock.setReaction).toHaveBeenLastCalledWith({
    versionId: "v1",
    reaction: "none",
  });
  expect(dislike).toHaveAttribute("aria-pressed", "false");
});

it("stops and says so when the audio cannot load, instead of playing at 0:00", () => {
  const audio = bar();
  act(() => {
    fireEvent.error(audio);
  });
  expect(usePlayer.getState().playing).toBe(false);
  expect(mock.toast.error).toHaveBeenCalledWith(
    "Questo audio non si carica. Ricarica la pagina e riprova.",
    { id: "player-load" },
  );
});

it("reports load failure only for NotSupportedError and press-play for NotAllowedError", async () => {
  const unsupported = new DOMException("unsupported", "NotSupportedError");
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(unsupported));
  const audio = bar();
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast.error).toHaveBeenCalledWith(
    "Questo audio non si carica. Ricarica la pagina e riprova.",
    { id: "player-load" },
  );
  expect(mock.toast).not.toHaveBeenCalled();

  mock.toast.mockClear();
  mock.toast.error.mockClear();
  const blocked = new DOMException("blocked", "NotAllowedError");
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(blocked));
  act(() => usePlayer.setState({ playing: true }));
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast).toHaveBeenCalledWith(
    "Premi Riproduci per avviare l'audio.",
    { id: "player-load" },
  );
  expect(mock.toast.error).not.toHaveBeenCalled();

  mock.toast.mockClear();
  mock.toast.error.mockClear();
  const aborted = new DOMException("interrupted", "AbortError");
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(aborted));
  act(() => usePlayer.setState({ playing: true }));
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast).not.toHaveBeenCalled();
  expect(mock.toast.error).not.toHaveBeenCalled();

  mock.toast.mockClear();
  mock.toast.error.mockClear();
  HTMLMediaElement.prototype.play = vi.fn(() =>
    Promise.reject(new Error("transient")),
  );
  act(() => usePlayer.setState({ playing: true }));
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast).not.toHaveBeenCalled();
  expect(mock.toast.error).not.toHaveBeenCalled();

  // Repeat/seek playback path uses the same rejection classification.
  mock.toast.mockClear();
  mock.toast.error.mockClear();
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  act(() => usePlayer.setState({ playing: true }));
  await waitFor(() =>
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled(),
  );
  Object.defineProperty(audio, "paused", { configurable: true, value: true });
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(blocked));
  act(() => usePlayer.getState().seek(0));
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast).toHaveBeenCalledWith(
    "Premi Riproduci per avviare l'audio.",
    { id: "player-load" },
  );
  expect(mock.toast.error).not.toHaveBeenCalled();

  mock.toast.mockClear();
  mock.toast.error.mockClear();
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  act(() => usePlayer.setState({ playing: true }));
  await waitFor(() =>
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled(),
  );
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.reject(unsupported));
  act(() => usePlayer.getState().seek(0));
  await waitFor(() => expect(usePlayer.getState().playing).toBe(false));
  expect(mock.toast.error).toHaveBeenCalledWith(
    "Questo audio non si carica. Ricarica la pagina e riprova.",
    { id: "player-load" },
  );
  expect(mock.toast).not.toHaveBeenCalled();
});

it("keeps playing after Firefox's OnMediaSinkAudioError when currentTime advances within 1 s", () => {
  vi.useFakeTimers();
  try {
    const audio = bar();
    const sinkError = { code: 3, message: "OnMediaSinkAudioError" };
    Object.defineProperty(audio, "paused", {
      configurable: true,
      value: false,
    });
    Object.defineProperty(audio, "error", {
      configurable: true,
      value: sinkError,
    });
    act(() => {
      at(audio, 0.1);
      fireEvent.error(audio);
    });
    expect(usePlayer.getState().playing).toBe(true);
    expect(mock.toast.error).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(400);
      at(audio, 0.5);
      vi.advanceTimersByTime(1000);
    });
    expect(usePlayer.getState().playing).toBe(true);
    expect(mock.toast.error).not.toHaveBeenCalled();

    // A subsequent error event (for example a later playback failure) is not suppressed.
    act(() => {
      fireEvent.error(audio);
    });
    expect(usePlayer.getState().playing).toBe(false);
    expect(mock.toast.error).toHaveBeenCalledWith(
      "Questo audio non si carica. Ricarica la pagina e riprova.",
      { id: "player-load" },
    );
  } finally {
    vi.useRealTimers();
  }
});

it("falls back to the normal error path if currentTime stalls for 1 s after OnMediaSinkAudioError", () => {
  vi.useFakeTimers();
  try {
    const audio = bar();
    const sinkError = { code: 3, message: "OnMediaSinkAudioError" };
    Object.defineProperty(audio, "paused", {
      configurable: true,
      value: false,
    });
    Object.defineProperty(audio, "error", {
      configurable: true,
      value: sinkError,
    });
    act(() => {
      at(audio, 0.1);
      fireEvent.error(audio);
    });
    expect(usePlayer.getState().playing).toBe(true);
    expect(mock.toast.error).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(usePlayer.getState().playing).toBe(false);
    expect(mock.toast.error).toHaveBeenCalledWith(
      "Questo audio non si carica. Ricarica la pagina e riprova.",
      { id: "player-load" },
    );
  } finally {
    vi.useRealTimers();
  }
});

it("does not skip the play() rejection path on private media when el.error is the ignored sink error", async () => {
  vi.useFakeTimers();
  const path = "/media/previews/sink.wav";
  const signed = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", vi.fn().mockReturnValue(signed.promise));
  try {
    usePlayer.setState({ queue: [track({ audioUrl: path })] });
    const audio = bar();
    await act(async () => {
      signed.resolve({
        ok: true,
        url: "https://storage.test/sink.wav",
      } as Response);
    });
    expect(audio.src).toBe("https://storage.test/sink.wav");

    const sinkError = { code: 3, message: "OnMediaSinkAudioError" };
    Object.defineProperty(audio, "paused", {
      configurable: true,
      value: false,
    });
    Object.defineProperty(audio, "error", {
      configurable: true,
      value: sinkError,
    });
    act(() => {
      at(audio, 0.1);
      fireEvent.error(audio);
      at(audio, 0.5);
      vi.advanceTimersByTime(1000);
    });
    expect(usePlayer.getState().playing).toBe(true);

    // Later play() rejection while the ignored sinkError is still on the element
    // must not be mistaken for an in-flight private media recovery.
    act(() => usePlayer.setState({ playing: false }));
    const blocked = new DOMException("blocked", "NotAllowedError");
    const playback = Promise.withResolvers<void>();
    HTMLMediaElement.prototype.play = vi.fn(() => playback.promise);
    act(() => usePlayer.setState({ playing: true }));
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    await act(async () => playback.reject(blocked));
    expect(usePlayer.getState().playing).toBe(false);
    expect(mock.toast).toHaveBeenCalledWith(
      "Premi Riproduci per avviare l'audio.",
      { id: "player-load" },
    );
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each(["timer", "audio error"])(
  "renews private audio on %s and keeps its playback position",
  async (trigger) => {
    vi.useFakeTimers();
    const path = "/media/previews/long.wav";
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, url: "https://storage.test/first" })
      .mockResolvedValueOnce({ ok: true, url: "https://storage.test/renewed" });
    vi.stubGlobal("fetch", resolve);
    try {
      usePlayer.setState({ queue: [track({ audioUrl: path })] });
      const audio = bar();
      await act(async () => {});
      expect(audio.src).toBe("https://storage.test/first");
      at(audio, 157);
      if (trigger === "timer")
        await act(() => vi.advanceTimersByTimeAsync(50 * 60_000));
      else
        await act(async () => {
          fireEvent.error(audio);
        });
      expect(audio.src).toBe("https://storage.test/renewed");
      audio.currentTime = 0;
      fireEvent.loadedMetadata(audio);
      expect(audio.currentTime).toBe(157);
      expect(usePlayer.getState().playing).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);

it("uses the authenticated redirect target for native playback and ignores stale selections", async () => {
  const first = "/media/previews/first.wav";
  const second = "/media/previews/second.wav";
  const pending = Promise.withResolvers<Response>();
  const fetchMedia = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce({
      ok: true,
      url: "https://storage.test/second.wav",
    });
  vi.stubGlobal("fetch", fetchMedia);
  try {
    usePlayer.setState({ queue: [track({ audioUrl: first })] });
    const audio = bar();
    expect(audio).not.toHaveAttribute("src");
    act(() => usePlayer.setState({ queue: [track({ audioUrl: second })] }));
    await waitFor(() =>
      expect(audio.src).toBe("https://storage.test/second.wav"),
    );
    expect(fetchMedia).toHaveBeenCalledWith(
      second,
      expect.objectContaining({ method: "HEAD" }),
    );
    await act(async () =>
      pending.resolve({
        ok: true,
        url: "https://storage.test/first.wav",
      } as Response),
    );
    expect(audio.src).toBe("https://storage.test/second.wav");
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shows the reaction the feed already knows", () => {
  useReactions.setState({ server: { v1: "dislike" } });
  bar();
  expect(screen.getByRole("button", { name: "Non mi piace" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

it("has no like buttons for a take preview", () => {
  usePlayer.setState({ queue: [track({ id: "v1:take", reaction: null })] });
  bar();
  expect(
    screen.queryByRole("button", { name: "Mi piace" }),
  ).not.toBeInTheDocument();
});

it("counts a play after 30 s of listening, not before and not twice", async () => {
  const audio = bar();
  act(() => {
    for (let t = 0; t <= 29; t += 0.5) at(audio, t);
  });
  expect(mock.countPlay).not.toHaveBeenCalled();
  act(() => {
    for (let t = 29.5; t <= 90; t += 0.5) at(audio, t);
  });
  await waitFor(() => expect(mock.countPlay).toHaveBeenCalledTimes(1));
  expect(mock.countPlay).toHaveBeenCalledWith({ versionId: "v1" });
});

it("does not count previews or a skip to the middle of a song", () => {
  const audio = bar();
  act(() => {
    at(audio, 0);
    at(audio, 100);
    at(audio, 100.5);
  });
  expect(mock.countPlay).not.toHaveBeenCalled();
  act(() =>
    usePlayer.setState({ queue: [track({ id: "v1:take", reaction: null })] }),
  );
  act(() => {
    for (let t = 0; t <= 60; t += 0.5) at(audio, t);
  });
  expect(mock.countPlay).not.toHaveBeenCalled();
});

const two = () => [track({ id: "v1" }), track({ id: "v2", title: "Martedì" })];

describe("repeat", () => {
  it("cycles off, all, one, off and says which one is on", async () => {
    bar();
    const press = async (name: string) => {
      await userEvent.click(screen.getByRole("button", { name }));
    };
    expect(screen.getByRole("button", { name: "Ripeti: no" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await press("Ripeti: no");
    expect(
      screen.getByRole("button", { name: "Ripeti: tutte" }),
    ).toHaveAttribute("aria-pressed", "true");
    await press("Ripeti: tutte");
    expect(screen.getByRole("button", { name: "Ripeti: una" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await press("Ripeti: una");
    expect(screen.getByRole("button", { name: "Ripeti: no" })).toBeVisible();
    expect(usePlayer.getState().repeat).toBe("off");
  });

  it("repeat one plays the song again from the start, and counts it again", async () => {
    usePlayer.setState({ repeat: "one", queue: two(), index: 0 });
    const audio = bar();
    const play = HTMLMediaElement.prototype.play as ReturnType<typeof vi.fn>;
    act(() => {
      for (let t = 0; t <= 31; t += 0.5) at(audio, t);
    });
    await waitFor(() => expect(mock.countPlay).toHaveBeenCalledTimes(1));
    play.mockClear();
    // The element has ended and is paused: a repeat has to start it again.
    Object.defineProperty(audio, "paused", { configurable: true, value: true });
    act(() => {
      fireEvent.ended(audio);
    });
    expect(usePlayer.getState()).toMatchObject({ index: 0, playing: true });
    expect(audio.currentTime).toBe(0);
    await waitFor(() => expect(play).toHaveBeenCalled());
    act(() => {
      for (let t = 0; t <= 31; t += 0.5) at(audio, t);
    });
    await waitFor(() => expect(mock.countPlay).toHaveBeenCalledTimes(2));
  });

  it("repeat all goes from the last song back to the first", () => {
    usePlayer.setState({ repeat: "all", queue: two(), index: 1 });
    const audio = bar();
    act(() => {
      fireEvent.ended(audio);
    });
    expect(usePlayer.getState()).toMatchObject({ index: 0, playing: true });
  });

  it("repeat off stops after the last song", () => {
    usePlayer.setState({ queue: two(), index: 1 });
    const audio = bar();
    act(() => {
      fireEvent.ended(audio);
    });
    expect(usePlayer.getState()).toMatchObject({ index: 1, playing: false });
  });
});

describe("speed", () => {
  it("offers 0.5x to 2x and applies the choice to the audio", async () => {
    const audio = bar();
    expect(audio.playbackRate).toBe(1);
    await userEvent.click(
      screen.getByRole("button", { name: "Velocità di riproduzione: 1x" }),
    );
    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "0.5x",
      "0.75x",
      "Normale",
      "1.25x",
      "1.5x",
      "1.75x",
      "2x",
    ]);
    await userEvent.click(screen.getByRole("menuitemradio", { name: "1.5x" }));
    expect(audio.playbackRate).toBe(1.5);
    expect(audio.defaultPlaybackRate).toBe(1.5);
    expect(
      screen.getByRole("button", { name: "Velocità di riproduzione: 1.5x" }),
    ).toBeVisible();
  });

  it("is remembered: a new visit starts at the saved speed", async () => {
    localStorage.setItem(
      "mellodifai-player",
      JSON.stringify({ state: { speed: 0.75 }, version: 1 }),
    );
    const audio = bar();
    await waitFor(() => expect(audio.playbackRate).toBe(0.75));
    expect(
      screen.getByRole("button", { name: "Velocità di riproduzione: 0.75x" }),
    ).toBeVisible();
  });

  it("keeps the speed for the next song", async () => {
    usePlayer.setState({ queue: two(), index: 0, speed: 1.25 });
    const audio = bar();
    act(() => usePlayer.getState().next());
    await waitFor(() => expect(usePlayer.getState().index).toBe(1));
    expect(audio.playbackRate).toBe(1.25);
  });
});

describe("download", () => {
  it("is a download of the current audio under the song's title", () => {
    bar();
    const link = screen.getByRole("link", { name: "Scarica l'audio" });
    expect(link).toHaveAttribute("download", "Lunedì.mp3");
    const url = new URL(link.getAttribute("href") ?? "");
    expect(url.origin + url.pathname).toBe("https://s/v1.mp3");
    expect(url.searchParams.get("download")).toBe("Lunedì.mp3");
  });
  it("follows the song that plays", () => {
    usePlayer.setState({ queue: two(), index: 1 });
    bar();
    expect(
      screen.getByRole("link", { name: "Scarica l'audio" }),
    ).toHaveAttribute("download", "Martedì.mp3");
  });
  it("is not there with nothing playing", () => {
    usePlayer.setState({ queue: [], index: -1 });
    bar();
    expect(
      screen.queryByRole("link", { name: "Scarica l'audio" }),
    ).not.toBeInTheDocument();
  });
});
