import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import { act, renderHook } from "@testing-library/react";
import type {
  AppRouterState,
  ReducerState,
} from "next/dist/client/components/router-reducer/router-reducer-types";
import { addHookAliases } from "next/dist/server/require-hook";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onRouterTransitionStart } from "../../instrumentation-client";
import transformAction from "../../scripts/abortable-action-loader.cjs";
import transformQueue from "../../scripts/background-publication-loader.cjs";
import {
  cancelStudioRefresh,
  REFRESH_TIMEOUT_MS,
  refreshStudio,
} from "./refresh";

const { request } = vi.hoisted(() => ({
  request: vi.fn<(signal: AbortSignal) => Promise<void>>(),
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
// Execute the installed CommonJS modules with the production browser transforms.
function loadTransformed(id: string, transform: (source: string) => string) {
  const filename = requireNext.resolve(id);
  const compiled = compileFunction(
    transform(readFileSync(filename, "utf8")),
    ["require", "module", "exports"],
    { filename },
  );
  const mod = new Module(filename);
  requireNext.cache[filename] = mod;
  compiled(createRequire(filename), mod, mod.exports);
  return mod.exports;
}
const { createMutableActionQueue } = loadTransformed(
  "next/dist/client/components/app-router-instance",
  transformQueue,
) as typeof import("next/dist/client/components/app-router-instance");
const { serverActionReducer } = loadTransformed(
  "next/dist/client/components/router-reducer/reducers/server-action-reducer",
  transformAction,
) as typeof import("next/dist/client/components/router-reducer/reducers/server-action-reducer");
const initialState: Partial<AppRouterState> = {
  canonicalUrl: "/library",
  debugInfo: null,
  tree: ["", {}],
};
const queue = createMutableActionQueue(initialState as AppRouterState);
const publish = vi.fn<(state: ReducerState) => void>();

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

function navigate(pathname: string) {
  queue.dispatch(
    {
      type: "navigate",
      url: new URL(pathname, window.location.href),
      isExternalUrl: false,
      locationSearch: "",
      navigateType: "push",
      scrollBehavior: 0,
    },
    publish,
  );
}

function setupTransport() {
  const navigation = Promise.withResolvers<void>();
  const format = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  const sent: string[] = [];
  const refreshed: string[] = [];
  queue.action = async (state, action) => {
    if (action.type === "navigate") {
      await navigation.promise;
      return {
        ...state,
        canonicalUrl: action.url.pathname + action.url.search,
      };
    }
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
    const signal: AbortSignal & { onStudioPostStart?: (url: string) => void } =
      action.actionArgs[0];
    signal.onStudioPostStart?.(state.canonicalUrl);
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
      return { ...state };
    } catch (error) {
      action.reject(error);
    }
    return state;
  };
  return { navigation, format, response, sent, refreshed };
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

it("keeps the retry that starts on the destination when navigation commits", async () => {
  const { navigation, response, sent } = setupTransport();
  window.history.pushState({}, "", "/projects/1");
  queue.state = { ...queue.state, canonicalUrl: "/projects/1" };
  refreshStudio();
  navigate("/library");

  await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
  expect(request).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(["/projects/1"]);
  expect(queue.pending?.payload.type).toBe("navigate");

  navigation.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(queue.state.canonicalUrl).toBe("/library");
  expect(sent).toEqual(["/projects/1", "/library"]);
  window.history.pushState({}, "", queue.state.canonicalUrl);
  cancelStudioRefresh(queue.state.canonicalUrl);
  response.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual(["/projects/1", "/library"]);
  expect(queue.pending).toBeNull();
});

it("publishes the library navigation while its replacement POST is still held", async () => {
  const { navigation, response, sent } = setupTransport();
  window.history.pushState({}, "", "/projects/1");
  queue.state = { ...queue.state, canonicalUrl: "/projects/1" };
  refreshStudio();
  refreshStudio();
  // Next invokes this hook synchronously just before ACTION_NAVIGATE.
  onRouterTransitionStart("/library");
  navigate("/library");
  try {
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    navigation.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["/projects/1", "/library"]);
    expect(queue.state.canonicalUrl).toBe("/library");
    // useActionQueue reads the most recently published state or thenable.
    let publishedPath: string | undefined;
    void Promise.resolve(publish.mock.lastCall?.[0]).then((state) => {
      publishedPath = state?.canonicalUrl;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(publishedPath).toBe("/library");
    // A project poll can still run before React updates window.history.
    refreshStudio();
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
});

it.each(["poll", "query timeout"])(
  "publishes navigation ahead of a %s POST",
  async (scenario) => {
    const { navigation, response, sent } = setupTransport();
    const target = scenario === "poll" ? "/videos" : "/library?sort=new";
    if (scenario === "query timeout") refreshStudio();
    onRouterTransitionStart(target);
    navigate(target);
    try {
      if (scenario === "poll") refreshStudio();
      await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
      navigation.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(sent.at(-1)).toBe(target);
      let shown: string | undefined;
      void Promise.resolve(publish.mock.lastCall?.[0]).then((state) => {
        shown = state?.canonicalUrl;
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(shown).toBe(target);
    } finally {
      response.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(publish.mock.lastCall?.[0]).toBe(queue.state);
  },
);

it("publishes the feed refresh result before a later user action settles", async () => {
  const { navigation, response, format } = setupTransport();
  navigate("/videos");
  refreshStudio();
  void enqueue("formatStyle");
  try {
    navigation.resolve();
    await vi.advanceTimersByTimeAsync(0);
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(queue.pending?.payload).toMatchObject({ actionId: "formatStyle" });
    expect(publish.mock.lastCall?.[0] === queue.state).toBe(true);
  } finally {
    format.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
});

it("times the transformed reducer POST after it leaves the user action queue", async () => {
  const format = Promise.withResolvers<void>();
  const fetchPost = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      }),
  );
  vi.stubGlobal("fetch", fetchPost);
  queue.action = async (state, action) => {
    if (action.type !== "server-action") return state;
    if (action.actionId !== "formatStyle")
      return serverActionReducer(state, action);
    await format.promise;
    action.resolve(undefined);
    return state;
  };
  try {
    void enqueue("formatStyle");
    refreshStudio();
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS + 1);
    expect(fetchPost).not.toHaveBeenCalled();
    format.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchPost).toHaveBeenCalledTimes(1);
    expect(fetchPost.mock.calls[0]?.[1].method).toBe("POST");
    expect(fetchPost.mock.calls[0]?.[1].body).toBe("[]");
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS * 2);
    expect(fetchPost).toHaveBeenCalledTimes(2);
    expect(queue.pending).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("Next router.push invokes studio cancellation before dispatching navigation", async () => {
  const { initializeRouterTransitionModules } = requireNext(
    "next/dist/client/components/router-transition",
  ) as typeof import("next/dist/client/components/router-transition");
  const { publicAppRouterInstance } = requireNext(
    "next/dist/client/components/app-router-instance",
  ) as typeof import("next/dist/client/components/app-router-instance");
  const { useActionQueue } = requireNext(
    "next/dist/client/components/use-action-queue",
  ) as typeof import("next/dist/client/components/use-action-queue");
  initializeRouterTransitionModules([{ onRouterTransitionStart }]);
  const { navigation, response } = setupTransport();
  const view = renderHook(() => useActionQueue(queue));
  try {
    refreshStudio();
    const signal = request.mock.calls[0]?.[0];
    await act(async () => {
      publicAppRouterInstance.push("/videos");
      expect(signal?.reason).toBe("client-navigation");
      expect(queue.pending?.payload.type).toBe("navigate");
      navigation.resolve();
      response.resolve();
    });
  } finally {
    view.unmount();
    initializeRouterTransitionModules([]);
    navigation.resolve();
    response.resolve();
  }
});
