import { refreshStudioData } from "@/app/actions/refresh-studio";

// Keep at most one background refresh Server Action in Next.js's FIFO action
// queue so bursts cannot build a backlog that starves user actions.
let inFlight = false;
let pending = false;

function runRefresh() {
  inFlight = true;
  pending = false;
  void refreshStudioData().then(
    () => {
      inFlight = false;
      if (pending) runRefresh();
    },
    () => {
      // Interrupted (for example by document navigation): drop any queued
      // retry; the new route loads fresh data and polls reconcile if still mounted.
      inFlight = false;
      pending = false;
    },
  );
}

export function refreshStudio() {
  if (inFlight) {
    pending = true;
    return;
  }
  runRefresh();
}
