import path from "node:path";
import react from "@vitejs/plugin-react";
import { configDefaults, defineConfig } from "vitest/config";

const builtSiteTests = ["lib/site/site-{islands,routes,static-build}.test.ts"];

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, ".") } },
  test: {
    environment: "jsdom",
    pool: "threads",
    execArgv: [
      "--require",
      path.resolve(import.meta.dirname, "test/node-polyfills.cjs"),
    ],
    setupFiles: ["./test/setup.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "web",
          include: ["**/*.test.{ts,tsx}"],
          exclude: [
            ...configDefaults.exclude,
            "**/*.integration.test.ts",
            ...builtSiteTests,
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "built-site",
          include: builtSiteTests,
          globalSetup: ["./test/build-static-site.ts"],
        },
      },
    ],
    exclude: [...configDefaults.exclude, "**/*.integration.test.ts"],
  },
});
