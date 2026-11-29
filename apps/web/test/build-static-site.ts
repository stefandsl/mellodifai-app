import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import type { TestProject } from "vitest/node";
import { buildSiteStatic } from "../scripts/build-site-static.mjs";

declare module "vitest" {
  interface ProvidedContext {
    staticSite: Awaited<ReturnType<typeof buildSiteStatic>>;
  }
}

export default async function setup(project: TestProject) {
  // The builder guards against deleting output outside the checkout.
  const outDir = mkdtempSync(
    resolve(import.meta.dirname, "../../../.tmp-site-built-"),
  );
  const cleanup = () => rmSync(outDir, { recursive: true, force: true });
  const build = async () => {
    project.provide("staticSite", await buildSiteStatic(outDir));
  };
  try {
    await build();
    project.onTestsRerun(build);
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}
