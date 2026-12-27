import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type {
  AppRouterState,
  ReducerState,
} from "next/dist/client/components/router-reducer/router-reducer-types";
import { addHookAliases } from "next/dist/server/require-hook";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onRouterTransitionStart } from "../../instrumentation-client";
import transform from "../../scripts/abortable-action-loader.cjs";
import {
  commitStudioPath as commit,
  getStudioNavigationSequence,
  REFRESH_TIMEOUT_MS,
  refreshStudio,
  refreshStudioConfirmed,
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

function setupTransport(holdReplacement = false) {
  const replacement = Promise.withResolvers<void>();
  const videos = Promise.withResolvers<void>();
  const navigation = Promise.withResolvers<void>();
  const format = Promise.withResolvers<void>();
  const response = Promise.withResolvers<void>();
  const sent: string[] = [];
  const refreshed: string[] = [];
  queue.action = async (state, action) => {
    if (action.type === "navigate") {
      await (action.url.pathname === "/videos" ? videos : navigation).promise;
      return { ...state, canonicalUrl: action.url.pathname };
    }
    if (action.type === "restore")
      return { ...state, canonicalUrl: action.url.pathname };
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
        sent.length > 1 && holdReplacement
          ? replacement.promise
          : response.promise,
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
  return { navigation, videos, format, response, replacement, sent, refreshed };
}

function commitStudioPath(path: string) {
  commit(path, getStudioNavigationSequence());
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.pushState({}, "", "/library");
  queue.state = { ...queue.state, canonicalUrl: "/library" };
  commitStudioPath("/library");
  request.mockClear();
  request.mockImplementation((signal) => enqueue("studio", [signal]));
});

afterEach(async () => {
  window.dispatchEvent(new Event("pagehide"));
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
});

it("revalidates the destination after client navigation during a one-shot refresh", async () => {
  const { response, refreshed, sent } = setupTransport();
  refreshStudio();
  onRouterTransitionStart("/playlists");
  window.history.pushState({}, "", "/playlists");
  queue.dispatch(
    {
      type: "restore",
      url: new URL(window.location.href),
      historyState: undefined,
    },
    publish,
  );
  commitStudioPath("/playlists");
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["/library"]);
  } finally {
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(request).toHaveBeenCalledTimes(2);
  expect(sent).toEqual(["/library", "/playlists"]);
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
  commitStudioPath("/projects/1");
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
  commitStudioPath(queue.state.canonicalUrl);
  response.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent).toEqual(["/projects/1", "/library"]);
  expect(queue.pending).toBeNull();
});

it("publishes the library navigation while its replacement POST is still held", async () => {
  const { navigation, response, sent } = setupTransport();
  window.history.pushState({}, "", "/projects/1");
  queue.state = { ...queue.state, canonicalUrl: "/projects/1" };
  commitStudioPath("/projects/1");
  refreshStudio();
  refreshStudio();
  // Next invokes this hook synchronously just before ACTION_NAVIGATE.
  onRouterTransitionStart("/library");
  navigate("/library");
  try {
    await vi.advanceTimersByTimeAsync(REFRESH_TIMEOUT_MS);
    navigation.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["/projects/1"]);
    expect(queue.state.canonicalUrl).toBe("/library");
    // useActionQueue reads the most recently published state or thenable.
    let publishedPath: string | undefined;
    void Promise.resolve(publish.mock.lastCall?.[0]).then((state) => {
      publishedPath = state?.canonicalUrl;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(publishedPath).toBe("/library");
    // React commits the pathname and the studio guard observes it.
    window.history.pushState({}, "", publishedPath);
    commitStudioPath("/library");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual(["/projects/1", "/library"]);
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
});

function useInstalledReducer() {
  const filename = requireNext.resolve(
    "next/dist/client/components/router-reducer/reducers/server-action-reducer",
  );
  const compiled = {
    exports:
      {} as typeof import("next/dist/client/components/router-reducer/reducers/server-action-reducer"),
  };
  const load = new Function(
    "require",
    "module",
    "exports",
    transform(readFileSync(filename, "utf8")),
  );
  load(createRequire(filename), compiled, compiled.exports);
  const { serverActionReducer } = compiled.exports;
  queue.action = (state, action) =>
    action.type === "server-action"
      ? serverActionReducer(state, action)
      : state;
}

it("reports a rejected zero-argument POST through the installed server action reducer", async () => {
  // The reference mask retains argument zero if the loader leaks the signal.
  request.mockImplementation((signal) =>
    enqueue("40".padEnd(42, "0"), [signal]),
  );
  useInstalledReducer();
  const post = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(null, { status: 503 }),
  );
  vi.stubGlobal("fetch", post);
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

it("cancels the held POST at 15 seconds, sends the user action and resumes refreshes", async () => {
  useInstalledReducer();
  const sent: string[] = [];
  const held = Promise.withResolvers<Response>();
  let abortedAt: number | undefined;
  const start = Date.now();
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers).get("next-action") ?? "");
    if (sent.length === 1) {
      init.signal?.addEventListener(
        "abort",
        () => {
          abortedAt = Date.now() - start;
          held.reject(new Error("aborted"));
        },
        { once: true },
      );
      return held.promise;
    }
    return Promise.resolve(new Response(null, { status: 503 }));
  });
  try {
    refreshStudio();
    await vi.advanceTimersByTimeAsync(0);
    const user = enqueue("formatStyle").catch(() => {});
    await vi.advanceTimersByTimeAsync(14_999);
    expect(sent).toEqual(["studio"]);
    expect(abortedAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(abortedAt).toBe(15_000);
    expect(sent).toEqual(["studio", "formatStyle", "studio"]);
    await user;
    refreshStudio();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual(["studio", "formatStyle", "studio", "studio"]);
  } finally {
    held.resolve(new Response(null, { status: 503 }));
    await vi.advanceTimersByTimeAsync(0);
    vi.unstubAllGlobals();
  }
});

it("publishes C at zero elapsed time when the POST from A settles between the click and commit of C", async () => {
  const { navigation, videos, response, replacement, sent } =
    setupTransport(true);
  refreshStudio();
  onRouterTransitionStart("/playlists");
  navigate("/playlists");
  navigation.resolve();
  await vi.advanceTimersByTimeAsync(0);
  window.history.pushState({}, "", "/playlists");
  commitStudioPath("/playlists");
  onRouterTransitionStart("/videos");
  navigate("/videos");
  try {
    response.resolve();
    await vi.advanceTimersByTimeAsync(0);
    videos.resolve();
    await vi.advanceTimersByTimeAsync(0);
    let visible: string | undefined;
    void Promise.resolve(publish.mock.lastCall?.[0]).then((state) => {
      visible = state?.canonicalUrl;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(visible).toBe("/videos");
    expect(request).toHaveBeenCalledTimes(1);
    window.history.pushState({}, "", "/videos");
    commitStudioPath("/videos");
    expect(sent).toEqual(["/library", "/videos"]);
  } finally {
    replacement.resolve();
    await vi.advanceTimersByTimeAsync(0);
  }
});
