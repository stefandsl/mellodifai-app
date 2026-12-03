import { createRequire } from "node:module";
import type { AppRouterState } from "next/dist/client/components/router-reducer/router-reducer-types";
import { addHookAliases } from "next/dist/server/require-hook";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cancelStudioRefresh,
  REFRESH_TIMEOUT_MS,
  refreshStudio,
} from "./refresh";

const { request } = vi.hoisted(() => ({
  request: vi.fn<(signal: AbortSignal) => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({ refreshStudioData: request }));

// Next creates one queue per browser session. Only the reducer is stubbed.
const requireNext = createRequire(import.meta.url);
addHookAliases([
  [
    "react-server-dom-webpack/client",
    requireNext.resolve(
      "next/dist/compiled/react-server-dom-webpack/client.node",
    ),
  ],
]);
const {
  createMutableActionQueue,
}: typeof import("next/dist/client/components/app-router-instance") =
  requireNext("next/dist/client/components/app-router-instance");
const queue = createMutableActionQueue({
  canonicalUrl: "/library",
} as AppRouterState);
const publish = () => {};

function enqueue(id: string, args: unknown[] = []) {
  return new Promise<void>((resolve, reject) => {
    queue.dispatch(
      {
        type: "server-action",
        actionId: id,
        actionArgs: args,
        resolve,
        reject,
      },
      publish,
    );
  });
}

function setupTransport() {
  const format = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  const sent: string[] = [];
  const refreshed: string[] = [];
  queue.action = async (state, action) => {
    if (action.type === "restore")
      return { ...state, canonicalUrl: action.url.pathname };
    if (action.type === "refresh") refreshed.push(state.canonicalUrl);
    if (action.type !== "server-action") return state;
    if (action.actionId === "formatStyle") {
      await format.promise;
      action.resolve(undefined);
      return state;
    }
    const signal: AbortSignal & { onStudioPostStart?: () => void } =
      action.actionArgs[0];
    signal.onStudioPostStart?.();
    try {
      signal.throwIfAborted();
      sent.push(state.canonicalUrl);
      await Promise.race([
        response.promise,
        new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
      ]);
      Object.assign(action, { didRevalidate: true });
      refreshed.push(state.canonicalUrl);
      action.resolve(undefined);
    } catch (error) {
      action.reject(error);
    }
    return state;
  };
  return { format, response, sent, refreshed };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.pushState({}, "", "/library");
  queue.state = { ...queue.state, canonicalUrl: "/library" };
  request.mockClear();
  request.mockImplementation((signal) => enqueue("studio", [signal]));
});

afterEach(async () => {
  window.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

it("revalidates the destination after client navigation during a one-shot refresh", async () => {
  const { response, refreshed } = setupTransport();
  refreshStudio();
  window.history.pushState({}, "", "/playlists");
  queue.dispatch(
    {
      type: "restore",
      url: new URL(window.location.href),
      historyState: undefined,
    },
    publish,
  );
  cancelStudioRefresh("/playlists");
  response.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(refreshed).toContain("/playlists");
});

it("sends a healthy one-shot refresh after 20 seconds behind formatStyle", async () => {
  const { format, response, sent } = setupTransport();
  void enqueue("formatStyle");
  refreshStudio();
  await vi.advanceTimersByTimeAsync(20_000);
  format.resolve();
  response.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual(["/library"]);
  expect(request).toHaveBeenCalledTimes(1);
});

it("retries a timed-out POST once and frees the queue if the retry hangs too", async () => {
  const { sent } = setupTransport();
  refreshStudio();
  await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS * 3);
  expect(sent).toEqual(["/library", "/library"]);
  expect(queue.pending).toBeNull();
});
