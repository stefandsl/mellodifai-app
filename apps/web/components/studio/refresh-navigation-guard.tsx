"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { commitStudioPath } from "@/lib/studio/refresh";

export function RefreshNavigationGuard() {
  const pathname = usePathname();
  useEffect(() => {
    commitStudioPath(pathname);
  }, [pathname]);
  return null;
}
