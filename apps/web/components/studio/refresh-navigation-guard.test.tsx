import { render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  pathname: "/library",
  refreshStudioData: vi.fn<() => Promise<void>>(),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => mock.pathname,
}));
vi.mock("@/app/actions/refresh-studio", () => ({
  refreshStudioData: mock.refreshStudioData,
}));
vi.mock("./ambient-backdrop", () => ({ AmbientBackdrop: () => null }));
vi.mock("./details-panel", () => ({ DetailsPanel: () => null }));
vi.mock("./import/import-dialog", () => ({ ImportDialog: () => null }));
vi.mock("./player-bar", () => ({ PlayerBar: () => null }));
vi.mock("./sidebar", () => ({
  MobileTopBar: () => null,
  StudioSidebar: () => null,
}));
vi.mock("./video/video-studio", () => ({ VideoStudio: () => null }));
vi.mock("./video/visualizer-watcher", () => ({
  VisualizerWatcher: () => null,
}));
vi.mock("./worker-state", () => ({
  WorkerProvider: ({ children }: { children: React.ReactNode }) => children,
}));

import { refreshStudio } from "@/lib/studio/refresh";
import { onRouterTransitionStart } from "../../instrumentation-client";
import { RefreshNavigationGuard } from "./refresh-navigation-guard";
import { StudioShell } from "./studio-shell";

function MountRefreshPage() {
  useEffect(() => {
    refreshStudio();
  }, []);
  return <div>videos</div>;
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mock.pathname = "/library";
  window.history.pushState({}, "", "/library");
  mock.refreshStudioData.mockReset();
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
});

it("releases an in-flight studio refresh only when the pathname changes and runs a pending refresh once", () => {
  const first = deferred();
  const second = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);

  const { rerender } = render(<RefreshNavigationGuard />);
  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  rerender(<RefreshNavigationGuard />);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  onRouterTransitionStart("/videos");
  mock.pathname = "/videos";
  window.history.pushState({}, "", "/videos");
  rerender(<RefreshNavigationGuard />);
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);
});

it("mounts RefreshNavigationGuard in StudioShell without cancelling the new page's mount refresh", () => {
  const first = deferred();
  const second = deferred();
  const third = deferred();
  mock.refreshStudioData
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(third.promise);

  const shellProps = {
    email: "owner@example.com",
    worker: {
      id: null,
      lastSeen: null,
      balance: null,
      engines: {},
      providerKeys: {
        openrouter: false,
        kie: false,
      },
      customEngineFolder: false,
      isDesktop: false,
      renderedAt: 0,
    },
    isAdmin: true,
    playlists: { playlists: [], likedCount: 0 },
  };

  const { rerender } = render(
    <StudioShell {...shellProps}>
      <div>library</div>
    </StudioShell>,
  );

  // Start a refresh on /library, then navigate to /videos with no mount refresh yet:
  // StudioShell's mounted guard must free the slot and run a queued pending refresh.
  refreshStudio();
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  onRouterTransitionStart("/videos");
  mock.pathname = "/videos";
  window.history.pushState({}, "", "/videos");
  rerender(
    <StudioShell {...shellProps}>
      <div>videos idle</div>
    </StudioShell>,
  );
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(2);

  // Clear the slot, then navigate to /library where the new page calls refreshStudio() on mount:
  // the guard must NOT cancel the new page's mount refresh.
  window.dispatchEvent(new Event("pagehide"));
  onRouterTransitionStart("/library");
  mock.pathname = "/library";
  window.history.pushState({}, "", "/library");
  rerender(
    <StudioShell {...shellProps}>
      <MountRefreshPage />
    </StudioShell>,
  );
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);

  // If the mount refresh survived, another call must coalesce instead of starting a 4th action.
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(3);
});

it("does not cancel a new page's mount refresh even when the guard effect runs after the page effect", () => {
  const mountFlight = deferred();
  mock.refreshStudioData.mockReturnValueOnce(mountFlight.promise);

  const { rerender } = render(
    <>
      <div>library</div>
      <RefreshNavigationGuard />
    </>,
  );

  onRouterTransitionStart("/videos");
  mock.pathname = "/videos";
  window.history.pushState({}, "", "/videos");
  rerender(
    <>
      <MountRefreshPage />
      <RefreshNavigationGuard />
    </>,
  );
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);

  // Mount refresh is still active, so a follow-up coalesces rather than running immediately.
  refreshStudio();
  expect(mock.refreshStudioData).toHaveBeenCalledTimes(1);
});
