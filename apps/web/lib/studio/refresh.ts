import { refreshStudioData } from "@/app/actions/refresh-studio";

export const REFRESH_TIMEOUT_MS = 15_000;

type InFlight = {
  controller: AbortController;
  cleanup: () => void;
};

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let current: InFlight | null = null;
let pending = false;

function release(flight: InFlight, runPending: boolean) {
  if (current !== flight) return;
  current = null;
  flight.cleanup();
  if (runPending && pending) runRefresh();
  else if (!runPending) pending = false;
}

function runRefresh() {
  pending = false;
  const controller = new AbortController();
  const onTimeout = () => controller.abort("timeout");
  const onNavigate = () => controller.abort("navigation");
  const timer = setTimeout(onTimeout, REFRESH_TIMEOUT_MS);
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", onNavigate, { once: true });
    window.addEventListener("popstate", onNavigate, { once: true });
  }
  const onAbort = () => {
    release(flight, controller.signal.reason !== "navigation");
  };
  controller.signal.addEventListener("abort", onAbort, { once: true });
  const flight: InFlight = {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      controller.signal.removeEventListener("abort", onAbort);
      if (typeof window !== "undefined") {
        window.removeEventListener("pagehide", onNavigate);
        window.removeEventListener("popstate", onNavigate);
      }
    },
  };
  current = flight;
  // Still run a queued refresh once if the in-flight request fails or times out;
  // navigation cancels the slot and drops any queued follow-up.
  const settle = () => release(flight, true);
  try {
    void refreshStudioData().then(settle, settle);
  } catch {
    settle();
  }
}

export function cancelStudioRefresh() {
  current?.controller.abort("navigation");
  pending = false;
}

export function refreshStudio() {
  if (current) {
    pending = true;
    return;
  }
  runRefresh();
}
