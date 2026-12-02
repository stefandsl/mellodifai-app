import { beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  refreshStudioData: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({
  refreshStudioData: mock.refreshStudioData,
}));

import { refreshStudio } from "./refresh";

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
