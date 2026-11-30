import { readFileSync } from "node:fs";
import { join } from "node:path";

// Limit the Astryx reset and default variables to the Studio surfaces using it.
export const dynamic = "force-static";
export function GET() {
  const core = join(process.cwd(), "node_modules", "@astryxdesign", "core");
  const styles = ["src/reset.css", "dist/astryx.css"]
    .map((file) => readFileSync(join(core, file), "utf8"))
    .join("\n");
  return new Response(
    `@scope (.range-editor, .recipe-panel) {\n${styles.replaceAll(":root", ":scope")}\n}`,
    {
      headers: { "Content-Type": "text/css; charset=utf-8" },
    },
  );
}
