import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  refreshStudioData: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({
  refreshStudioData: mock.refreshStudioData,
}));

import {
  cancelStudioRefresh,
  REFRESH_TIMEOUT_MS,
  refreshStudio,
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
});

afterEach(() => {
  cancelStudioRefresh();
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

it("frees the slot after timeout when a refresh call never settles and ignores late settlement", async () => {
  vi.useFakeTimers();
  const stuck = deferred();
  const recovered = deferred();
  const next = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(stuck.promise)
    .mockReturnValueOnce(recovered.promise)
    .mockReturnValueOnce(next.promise);

  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  // Abandon the never-settling call on timeout and drain the queued trailing call.
  vi.advanceTimersByTime(REFRESH_TIMEOUT_MS);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  // Late settlement of the abandoned call must not release the newer in-flight slot.
  stuck.resolve();
  await Promise.resolve();
  await Promise.resolve();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  // Once the recovered call finishes, the trailing call runs normally.
  recovered.resolve();
  await Promise.resolve();
  await Promise.resolve();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);

  next.resolve();
  await Promise.resolve();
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

it("frees the slot on client route cancellation and popstate", async () => {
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

  window.dispatchEvent(new PopStateEvent("popstate"));
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);

  third.resolve();
  await Promise.resolve();
});
