import { createRequire } from "node:module";
import type {
  AppRouterState,
  ReducerState,
} from "next/dist/client/components/router-reducer/router-reducer-types";
import { addHookAliases } from "next/dist/server/require-hook";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cancelStudioRefresh,
  refreshStudio,
  refreshStudioConfirmed,
} from "./refresh";

const { request } = vi.hoisted(() => ({
  request: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({ refreshStudioData: request }));

// Next creates one queue per browser session.
const requireNext = createRequire(import.meta.url);
addHookAliases([
  [
    "react-server-dom-webpack/client",
    requireNext.resolve(
      "next/dist/compiled/react-server-dom-webpack/client.node",
    ),
  ],
]);
const { createMutableActionQueue } = requireNext(
  "next/dist/client/components/app-router-instance",
) as typeof import("next/dist/client/components/app-router-instance");
const initialState: Partial<AppRouterState> = {
  canonicalUrl: "/library",
  debugInfo: null,
  tree: ["", {}],
};
const queue = createMutableActionQueue(initialState as AppRouterState);
const publish = vi.fn<(state: ReducerState) => void>();

function enqueue(id: string) {
  return new Promise<void>((resolve, reject) => {
    queue.dispatch(
      {
        type: "server-action",
        actionId: id,
        actionArgs: [],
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
      return {
        ...state,
        canonicalUrl: action.url.pathname + action.url.search,
      };
    if (action.type === "refresh") refreshed.push(state.canonicalUrl);
    if (action.type !== "server-action") return state;
    if (action.actionId === "formatStyle") {
      await format.promise;
      action.resolve(undefined);
      return state;
    }
    sent.push(state.canonicalUrl);
    await response.promise;
    Object.assign(action, { didRevalidate: true });
    refreshed.push(state.canonicalUrl);
    action.resolve(undefined);
    return { ...state };
  };
  return { format, response, sent, refreshed };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.pushState({}, "", "/library");
  queue.state = { ...queue.state, canonicalUrl: "/library" };
  request.mockClear();
  request.mockImplementation(() => enqueue("studio"));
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
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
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

it("reports a rejected zero-argument POST through the installed server action reducer", async () => {
  const { serverActionReducer } = requireNext(
    "next/dist/client/components/router-reducer/reducers/server-action-reducer",
  ) as typeof import("next/dist/client/components/router-reducer/reducers/server-action-reducer");
  const post = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(null, { status: 503 }),
  );
  vi.stubGlobal("fetch", post);
  request.mockImplementation(
    (...args) =>
      new Promise((resolve, reject) => {
        queue.dispatch(
          {
            type: "server-action",
            actionId: "studio",
            actionArgs: args,
            resolve,
            reject,
          },
          publish,
        );
      }),
  );
  queue.action = (state, action) =>
    action.type === "server-action"
      ? serverActionReducer(state, action)
      : state;
  try {
    const result = refreshStudioConfirmed();
    await vi.advanceTimersByTimeAsync(0);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[1].method).toBe("POST");
    expect(post.mock.calls[0]?.[1].body).toBe("[]");
    expect(queue.pending).toBeNull();
    expect(await result).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
