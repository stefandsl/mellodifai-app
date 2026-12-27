import { createRequire } from "node:module";
import { act, render, screen } from "@testing-library/react";
import type { AppRouterState } from "next/dist/client/components/router-reducer/router-reducer-types";
import { addHookAliases } from "next/dist/server/require-hook";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { refreshStudio } from "@/lib/studio/refresh";
import { onRouterTransitionStart } from "../../instrumentation-client";
import { RefreshNavigationGuard } from "./refresh-navigation-guard";

const { request } = vi.hoisted(() => ({
  request: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/app/actions/refresh-studio", () => ({ refreshStudioData: request }));

const Route = createContext(new URL("/library", window.location.href));
vi.mock("next/navigation", () => ({
  usePathname: () => useContext(Route).pathname,
  useSearchParams: () => useContext(Route).searchParams,
}));

const load = createRequire(import.meta.url);
addHookAliases([
  [
    "react-server-dom-webpack/client",
    load.resolve("next/dist/compiled/react-server-dom-webpack/client.node"),
  ],
]);
const {
  createMutableActionQueue,
  publicAppRouterInstance: router,
}: typeof import("next/dist/client/components/app-router-instance") = load(
  "next/dist/client/components/app-router-instance",
);
const {
  useActionQueue,
  dispatchAppRouterAction,
}: typeof import("next/dist/client/components/use-action-queue") = load(
  "next/dist/client/components/use-action-queue",
);
const {
  initializeRouterTransitionModules,
}: typeof import("next/dist/client/components/router-transition") = load(
  "next/dist/client/components/router-transition",
);
initializeRouterTransitionModules([{ onRouterTransitionStart }]);
const initial: Partial<AppRouterState> = {
  canonicalUrl: "/library",
  tree: ["", {}],
  debugInfo: null,
};
const queue = createMutableActionQueue(initial as AppRouterState);
const destinations = new Map<string, PromiseWithResolvers<string>>();
const posts: string[] = [];

function RouterPage({ target, follow }: { target: string; follow?: string }) {
  const { canonicalUrl } = useActionQueue(queue);
  const url = useMemo(
    () => new URL(canonicalUrl, location.href),
    [canonicalUrl],
  );
  const nextButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    window.history.replaceState({}, "", canonicalUrl);
    // Click C after React renders B, before B's passive guard effect.
    if (follow && canonicalUrl === target) nextButton.current?.click();
  }, [canonicalUrl, follow, target]);
  return (
    <Route.Provider value={url}>
      <RefreshNavigationGuard />
      <button type="button" onClick={() => router.push(target)}>
        Navigate
      </button>
      <button
        type="button"
        ref={nextButton}
        onClick={() => router.push(follow ?? "#top")}
      >
        Next
      </button>
      <output>{canonicalUrl}</output>
    </Route.Provider>
  );
}

beforeEach(() => {
  queue.state = { ...queue.state, ...initial };
  posts.length = 0;
  request.mockClear();
  request.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        dispatchAppRouterAction({
          type: "server-action",
          actionId: "studio",
          actionArgs: [],
          resolve: () => resolve(),
          reject,
        });
      }),
  );
  queue.action = async (state, action) => {
    if (action.type === "navigate") {
      const result = Promise.withResolvers<string>();
      destinations.set(
        action.url.pathname + action.url.search + action.url.hash,
        result,
      );
      return { ...state, canonicalUrl: await result.promise };
    }
    if (action.type === "server-action") {
      posts.push(state.canonicalUrl);
      action.resolve(undefined);
    }
    return state;
  };
});

afterEach(async () => {
  await act(async () => {
    window.dispatchEvent(new Event("pagehide"));
    for (const result of destinations.values()) result.resolve("/library");
  });
  destinations.clear();
});

async function commit(target: string, canonical = target) {
  const result = destinations.get(target);
  expect(result).toBeDefined();
  await act(async () => result?.resolve(canonical));
  expect(screen.getByRole("status").textContent).toBe(canonical);
}

it("holds the trash tab refresh through the query commit and allows a hash click immediately", async () => {
  const tab = "/library?tab=trash";
  render(<RouterPage target={tab} />);
  await act(async () => {
    screen.getByText("Navigate").click();
  });
  await act(async () => refreshStudio());
  expect(request).toHaveBeenCalledTimes(0);
  await commit(tab);
  expect(posts).toEqual([tab]);
  await act(async () => {
    screen.getByText("Next").click();
  });
  await act(async () => refreshStudio());
  expect(request).toHaveBeenCalledTimes(2);
  await commit(`${tab}#top`);
});

it("keeps a second click gated when the first page's passive effect runs late", async () => {
  render(<RouterPage target="/playlists" follow="/videos" />);
  await act(async () => {
    screen.getByText("Navigate").click();
  });
  await commit("/playlists");
  expect(destinations.has("/videos")).toBe(true);
  await act(async () => refreshStudio());
  expect(request).toHaveBeenCalledTimes(0);
  await commit("/videos");
  expect(posts).toEqual(["/videos"]);
});

it("releases a refresh when navigation redirects to the already visible URL", async () => {
  render(<RouterPage target="/redirect" />);
  await act(async () => {
    screen.getByText("Navigate").click();
  });
  await act(async () => refreshStudio());
  expect(request).toHaveBeenCalledTimes(0);
  await commit("/redirect", "/library");
  expect(posts).toEqual(["/library"]);
});
