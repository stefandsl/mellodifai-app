"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import {
  commitStudioPath,
  getStudioNavigationSequence,
  observeStudioTransitions,
  studioLocation,
} from "@/lib/studio/refresh";

export function RefreshNavigationGuard() {
  const location = studioLocation(usePathname(), useSearchParams());
  const [sequence, setSequence] = useState(getStudioNavigationSequence);
  useLayoutEffect(() => observeStudioTransitions(setSequence), []);
  useEffect(() => {
    commitStudioPath(location, sequence);
  }, [location, sequence]);
  return null;
}
