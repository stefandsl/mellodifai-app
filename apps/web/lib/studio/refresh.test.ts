import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  refreshStudioData: vi.fn<(signal: AbortSignal) => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({
  refreshStudioData: mock.refreshStudioData,
}));

import { onRouterTransitionStart } from "../../instrumentation-client";
import {
  cancelStudioRefresh,
  REFRESH_TIMEOUT_MS,
  refreshStudio,
  refreshStudioConfirmed,
} from "./refresh";

function deferred() {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  mock.refreshStudioData.mockReset();
  window.history.pushState({}, "", "/library");
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  vi.useRealTimers();
});

it("coalesces concurrent refresh calls into one in-flight and at most one trailing action", async () => {
  const first = deferred();
  const second = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);

  for (let i = 0; i < 20; i++) refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  second.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("still runs a queued pending refresh once when the in-flight refresh rejects", async () => {
  const first = deferred();
  const trailing = deferred();
  const later = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(trailing.promise)
    .mockReturnValueOnce(later.promise);

  refreshStudio();
  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  first.reject(new Error("transient failure"));
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  trailing.reject(new Error("still failing"));
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);
  later.resolve();
  await Promise.resolve();
});

it("aborts the timed-out action and waits for rejection before dispatching the pending refresh", async () => {
  vi.useFakeTimers();
  const stuck = deferred();
  const recovered = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(stuck.promise)
    .mockReturnValueOnce(recovered.promise);

  refreshStudio();
  refreshStudio();
  const signal = mock.refreshStudioData.mock.calls[0]?.[0] as AbortSignal & {
    onStudioPostStart(url: string): void;
  };
  signal.onStudioPostStart("/library");
  expect(signal?.aborted).toBe(false);
  vi.advanceTimersByTime(REFRESH_TIMEOUT_MS);
  expect(signal?.aborted).toBe(true);
  for (let i = 0; i < 10; i++) refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  stuck.reject(new DOMException("Aborted", "AbortError"));
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
  recovered.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("frees the slot without a follow-up refresh when the page navigates", async () => {
  const stuck = deferred();
  const afterNav = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(stuck.promise)
    .mockReturnValueOnce(afterNav.promise);

  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  window.dispatchEvent(new Event("pagehide"));
  // Pending refresh is dropped on navigation rather than firing during unload.
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  // A later rejection from the canceled action must not block or trigger work.
  stuck.reject(new Error("aborted"));
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  // Subsequent refreshes after navigation (or bfcache restore) run immediately.
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
  afterNav.resolve();
  await Promise.resolve();
});

it("frees the slot on client route cancellation and cross-path popstate", async () => {
  const first = deferred();
  const second = deferred();
  const third = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);

  refreshStudio();
  cancelStudioRefresh();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  window.history.pushState({}, "", "/videos");
  window.dispatchEvent(new PopStateEvent("popstate"));
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);

  third.resolve();
  await Promise.resolve();
});

it("runs a pending refresh once after client navigation instead of dropping it", async () => {
  window.history.pushState({}, "", "/library");
  const first = deferred();
  const pendingFollowUp = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(pendingFollowUp.promise);

  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  window.history.pushState({}, "", "/videos");
  cancelStudioRefresh();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  // Late settlement of the abandoned refresh does not release the follow-up slot.
  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  pendingFollowUp.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);
});

it("keeps an in-flight refresh and pending follow-up on same-path popstate, and runs pending on cross-path popstate", async () => {
  window.history.pushState({}, "", "/library");
  const first = deferred();
  const second = deferred();
  const third = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);

  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  // Same-path popstate (e.g. hash or query change) must neither abort nor drop pending.
  window.history.pushState({}, "", "/library#top");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  // Slot is still occupied by first.
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  first.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  // Queue another pending refresh, then popstate to another path: runs pending once.
  refreshStudio();
  window.history.pushState({}, "", "/videos");
  window.dispatchEvent(new PopStateEvent("popstate"));
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);

  third.resolve();
  await Promise.resolve();
});

it.each([true, false])(
  "delivers the retry result (%s) to the original observer",
  async (success) => {
    vi.useFakeTimers();
    const first = deferred();
    const second = deferred();
    mock.refreshStudioData
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const observer = vi.fn();
    void refreshStudioConfirmed().then(observer);
    const signal = mock.refreshStudioData.mock.calls[0]?.[0] as AbortSignal & {
      onStudioPostStart(url: string): void;
    };
    signal.onStudioPostStart("/library");
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    first.reject();
    await vi.advanceTimersByTimeAsync(0);
    expect(observer).not.toHaveBeenCalled();
    if (success) second.resolve();
    else second.reject();
    await vi.advanceTimersByTimeAsync(0);
    expect(observer).toHaveBeenCalledExactlyOnceWith(success);
    expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
  },
);

it("settles both active and queued observers immediately on pagehide", async () => {
  mock.refreshStudioData.mockReturnValue(new Promise(() => {}));
  const active = vi.fn();
  const queued = vi.fn();
  void refreshStudioConfirmed().then(active);
  void refreshStudioConfirmed().then(queued);
  window.dispatchEvent(new Event("pagehide"));
  await Promise.resolve();
  expect(active).toHaveBeenCalledExactlyOnceWith(false);
  expect(queued).toHaveBeenCalledExactlyOnceWith(false);
});

function startStreamingRefresh() {
  const post = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(post.promise)
    .mockResolvedValue(undefined);
  const result = refreshStudioConfirmed();
  const signal = mock.refreshStudioData.mock.calls[0]?.[0] as AbortSignal & {
    onStudioPostStart(url: string): void;
  };
  signal.onStudioPostStart(window.location.href);
  return { post, signal, result };
}

it("aborts a started POST and drops its follow-up on pagehide", async () => {
  const { post, signal, result } = startStreamingRefresh();
  refreshStudio();
  window.dispatchEvent(new Event("pagehide"));
  expect(signal.aborted).toBe(true);
  expect(await result).toBe(false);
  post.resolve();
  await post.promise;
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
});

it("refreshes the committed destination as soon as the streaming POST settles", async () => {
  const { post } = startStreamingRefresh();
  onRouterTransitionStart("/playlists");
  window.history.pushState({}, "", "/playlists");
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  post.resolve();
  await post.promise;
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("waits for commit after a second navigation click at the original path", async () => {
  const { post } = startStreamingRefresh();
  onRouterTransitionStart("/playlists");
  post.resolve();
  await post.promise;
  onRouterTransitionStart("/videos");
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  window.history.pushState({}, "", "/videos");
  cancelStudioRefresh("/videos");
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("refreshes immediately after a round trip back to the POST's original path", async () => {
  vi.useFakeTimers();
  const { post } = startStreamingRefresh();
  for (const destination of ["/playlists", "/library"]) {
    onRouterTransitionStart(destination);
    window.history.pushState({}, "", destination);
    cancelStudioRefresh(destination);
  }
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  post.resolve();
  await post.promise;
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("recovers an abandoned refresh once on bfcache restoration", async () => {
  const restored = deferred();
  mock.refreshStudioData.mockReturnValue(restored.promise);
  refreshStudio();
  window.dispatchEvent(
    new PageTransitionEvent("pagehide", { persisted: true }),
  );
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  window.dispatchEvent(
    new PageTransitionEvent("pageshow", { persisted: true }),
  );
  restored.resolve();
  await restored.promise;
  window.dispatchEvent(
    new PageTransitionEvent("pageshow", { persisted: true }),
  );
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("abandons the old request when a new caller observes a changed pathname", async () => {
  const first = deferred();
  const second = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  const old = refreshStudioConfirmed();
  window.history.pushState({}, "", "/playlists");
  const destination = refreshStudioConfirmed();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
  expect(mock.refreshStudioData.mock.calls[0]?.[0]?.aborted).toBe(true);
  expect(await old).toBe(false);
  first.reject();
  second.resolve();
  expect(await destination).toBe(true);
});

it("does not confirm a timed-out recovery whose action resolves late", async () => {
  vi.useFakeTimers();
  const first = deferred();
  const retry = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(retry.promise);
  const observed = refreshStudioConfirmed();
  for (const [index, action] of [first, retry].entries()) {
    const signal = mock.refreshStudioData.mock.calls[
      index
    ]?.[0] as AbortSignal & {
      onStudioPostStart(url: string): void;
    };
    signal.onStudioPostStart("/library");
    await vi.advanceTimersByTimeAsync(15_000);
    action.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(await observed).toBe(false);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it.each(["hook", "popstate"])(
  "preserves a streaming POST across %s and replaces it once on settlement",
  async (event) => {
    const first = deferred();
    mock.refreshStudioData
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(undefined);
    const delivered = refreshStudioConfirmed();
    const signal = mock.refreshStudioData.mock.calls[0]?.[0] as AbortSignal & {
      onStudioPostStart(url: string): void;
    };
    signal.onStudioPostStart("/library");
    window.history.pushState({}, "", "/playlists");
    if (event === "hook") cancelStudioRefresh("/playlists");
    else window.dispatchEvent(new PopStateEvent("popstate"));
    expect(signal.aborted).toBe(false);
    expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
    first.resolve();
    expect(await delivered).toBe(true);
    await Promise.resolve();
    expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
  },
);

it("releases a settled POST when the announced navigation never commits", async () => {
  vi.useFakeTimers();
  const first = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(undefined);
  refreshStudio();
  const signal = mock.refreshStudioData.mock.calls[0]?.[0] as AbortSignal & {
    onStudioPostStart(url: string): void;
  };
  signal.onStudioPostStart("/library");
  cancelStudioRefresh("/playlists");
  first.resolve();
  await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS - 1);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});
