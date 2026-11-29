// Links of the public site. Each page has its final route (MAPPING.md, section 2). While a page
// is not built yet (later tickets C03-C16), its link goes to the home section that covers the same
// thing, so no link of the site ends on a missing page. Ship a page: set `built: true`.

export type SiteRoute = { route: string; built: boolean; fallback: string };

export const ROUTES = {
  home: { route: "/", built: true, fallback: "/" },
  start: { route: "/create", built: true, fallback: "/create" },
  signUp: { route: "/signup", built: true, fallback: "/login" },
  signIn: { route: "/login", built: true, fallback: "/login" },
  songbook: { route: "/recipes", built: true, fallback: "/#kinds" },
  desktop: { route: "/desktop", built: true, fallback: "/#studio" },
  agents: { route: "/agents", built: true, fallback: "/#agents" },
  plans: { route: "/pricing", built: true, fallback: "/#plans" },
  changelog: { route: "/changelog", built: true, fallback: "/#steps" },
  guides: { route: "/learn", built: true, fallback: "/#features" },
  support: { route: "/support", built: false, fallback: "/#faq" },
  privacy: { route: "/privacy", built: true, fallback: "/#faq" },
  terms: { route: "/terms", built: true, fallback: "/#faq" },
} as const satisfies Record<string, SiteRoute>;

export type RouteName = keyof typeof ROUTES;

export const publicPageRoutes = Object.entries(ROUTES)
  .filter(([name, entry]) => name !== "start" && entry.built)
  .map(([, entry]) => entry.route);

export const siteIslandName =
  /^(home|pricing|desktop|recipes|recipe-detail|changelog|agents|learn|auth|document)\.[0-9a-f]{12}\.js$/u;
export const siteStyleName = /^fonts\.[0-9a-f]{12}\.css$/u;

const siteDocuments = new Set<string>([
  ...publicPageRoutes,
  "/recipes.md",
  "/robots.txt",
  "/llms.txt",
  "/sitemap.xml",
  "/site/not-found",
  "/brand/mellodifai-logo.png",
]);
export function isPublicSitePath(path: string): boolean {
  if (path.startsWith("/site/islands/"))
    return siteIslandName.test(path.slice("/site/islands/".length));
  if (path.startsWith("/site/styles/"))
    return siteStyleName.test(path.slice("/site/styles/".length));
  return (
    siteDocuments.has(path) ||
    /^\/recipes\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/try)?$/u.test(path) ||
    /^\/learn\/[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(path) ||
    /^\/site\/recipes\/[a-z0-9]+(?:-[a-z0-9]+)*\/(?:cover\.jpg|(?:example|preview)\.(?:mp4|wav))$/u.test(
      path,
    ) ||
    /^\/site\/(?:fonts\/[a-z0-9-]+\.woff2|brand-mark\.png)$/u.test(path)
  );
}
