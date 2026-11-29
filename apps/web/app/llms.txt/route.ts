import { publicDirectory } from "@/lib/site/public-directory";

export function GET() {
  const links = publicDirectory().map(
    ({ label, url }) => `- [${label}](${url})`,
  );
  return new Response(
    [
      "# MellodifAI",
      "",
      "> Song editing, recipes and studio guides.",
      "",
      ...links,
      "",
    ].join("\n"),
    {
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    },
  );
}
