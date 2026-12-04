import { refreshStudioData } from "@/app/actions/refresh-studio";

type InFlight = {
  abandon: (reason: "pagehide" | "client-navigation") => void;
  pathname: string | null;
  cleanup: () => void;
};

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let current: InFlight | null = null;
let pending = false;
// Only listeners that need delivery confirmation register here. Capture them
// when their (possibly coalesced) request actually reaches the queue.
let waiting: Array<(delivered: boolean) => void> = [];

function currentLocationPathname(): string | null {
  return typeof window !== "undefined" ? window.location.pathname : null;
}

function release(flight: InFlight, runPending: boolean) {
  if (current !== flight) return;
  current = null;
  flight.cleanup();
  if (runPending && pending) runRefresh();
  else if (!runPending) pending = false;
}

function runRefresh() {
  pending = false;
  const listeners = waiting;
  waiting = [];
  const confirm = (delivered: boolean) => {
    for (const resolve of listeners) resolve(delivered);
  };
  const startPath = currentLocationPathname();
  const abandon = (reason: "pagehide" | "client-navigation") => {
    if (reason === "client-navigation") pending = true;
    confirm(false);
    if (reason === "pagehide") {
      for (const resolve of waiting) resolve(false);
      waiting = [];
    }
    release(flight, reason !== "pagehide");
  };
  const onPageHide = (event: PageTransitionEvent) => {
    abandon("pagehide");
    if (event.persisted)
      window.addEventListener("pageshow", refreshStudio, { once: true });
  };
  const onPopState = () => {
    if (
      flight.pathname !== null &&
      currentLocationPathname() === flight.pathname
    )
      return;
    abandon("client-navigation");
  };
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onPageHide, { once: true });
    window.addEventListener("popstate", onPopState);
  }
  const flight: InFlight = {
    abandon,
    pathname: startPath,
    cleanup: () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onPageHide);
        window.removeEventListener("popstate", onPopState);
      }
    },
  };
  current = flight;
  // Still run a queued refresh once if the in-flight request fails
  // or is abandoned by a client navigation; only pagehide drops a queued follow-up.
  const settle = (delivered: boolean) => {
    if (current !== flight) return;
    confirm(delivered);
    release(flight, true);
  };
  try {
    void refreshStudioData().then(
      () => settle(true),
      () => settle(false),
    );
  } catch {
    settle(false);
  }
}

export function cancelStudioRefresh(nextPathname?: string) {
  if (
    current &&
    nextPathname !== undefined &&
    current.pathname === nextPathname
  ) {
    return;
  }
  current?.abandon("client-navigation");
}

export function refreshStudio() {
  if (current) {
    const pathname = currentLocationPathname();
    if (
      current.pathname !== null &&
      pathname !== null &&
      current.pathname !== pathname
    ) {
      current.abandon("client-navigation");
      return;
    }
    pending = true;
    return;
  }
  runRefresh();
}

export function refreshStudioConfirmed(): Promise<boolean> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    refreshStudio();
  });
}
