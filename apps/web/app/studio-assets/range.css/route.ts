import { readFileSync } from "node:fs";
import { join } from "node:path";

// The range editor is the only Studio surface using Astryx. Keep both its reset
// and its theme variables inside the editor, including after client navigation.
export const dynamic = "force-static";
export function GET() {
  const core = join(process.cwd(), "node_modules", "@astryxdesign", "core");
  const styles = ["src/reset.css", "dist/astryx.css"]
    .map((file) => readFileSync(join(core, file), "utf8"))
    .join("\n");
  return new Response(
    `@scope (.range-editor) {\n${styles.replaceAll(":root", ":scope")}\n}`,
    {
      headers: { "Content-Type": "text/css; charset=utf-8" },
    },
  );
}
