import { defineConfig } from "@playwright/test";
import studio from "./playwright.config";
import site from "./playwright.site.config";

if (
  !Array.isArray(studio.webServer) ||
  !site.webServer ||
  Array.isArray(site.webServer)
) {
  throw new Error("Studio checks require the local auth, edge and web servers");
}

export default defineConfig({
  ...studio,
  projects: site.projects,
  webServer: [...studio.webServer.slice(0, -1), site.webServer],
});
