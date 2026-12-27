import { startStudioNavigation, studioLocation } from "@/lib/studio/refresh";

// Next calls this immediately before dispatching navigate or restore.
export function onRouterTransitionStart(url: string) {
  const target = new URL(url, window.location.href);
  startStudioNavigation(studioLocation(target.pathname, target.searchParams));
}
