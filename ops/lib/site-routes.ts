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
