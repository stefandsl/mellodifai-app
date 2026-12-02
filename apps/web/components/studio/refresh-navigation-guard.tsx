"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cancelStudioRefresh } from "@/lib/studio/refresh";

// Free an abandoned background refresh slot when moving between studio routes.
export function RefreshNavigationGuard() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    cancelStudioRefresh(pathname);
  }, [pathname]);
  return null;
}
