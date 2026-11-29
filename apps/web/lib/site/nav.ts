import {
  ROUTES,
  type RouteName,
  type SiteRoute,
} from "../../../../ops/lib/site-routes";

export {
  ROUTES,
  type RouteName,
  type SiteRoute,
} from "../../../../ops/lib/site-routes";

export function href(name: RouteName): string {
  const r: SiteRoute = ROUTES[name];
  return r.built ? r.route : r.fallback;
}

export const AGENTS = [
  "claude",
  "chatgpt",
  "gemini",
  "codex",
  "cursor",
] as const;
export type AgentName = (typeof AGENTS)[number];

export const DEFAULT_AGENT: AgentName = "claude";

export function parseAgentParam(raw: string | null | undefined): AgentName {
  if (!raw) return DEFAULT_AGENT;
  const normalized = raw.trim().toLowerCase();
  return (AGENTS as readonly string[]).includes(normalized)
    ? (normalized as AgentName)
    : DEFAULT_AGENT;
}

export function agentHref(agent: AgentName): string {
  return ROUTES.agents.built
    ? `${ROUTES.agents.route}?agent=${agent}`
    : ROUTES.agents.fallback;
}

// Recipe detail page (C06) is built and prerendered per published recipe slug.
const RECIPE_DETAIL_BUILT = true;

export function recipeHref(slug: string): string {
  const safe = encodeURIComponent(slug);
  return RECIPE_DETAIL_BUILT ? `/recipes/${safe}` : `/create?recipe=${safe}`;
}

export function recipeTryHref(slug: string): string {
  return `/recipes/${encodeURIComponent(slug)}/try`;
}

export function recipeStartHref(slug: string): string {
  return `/create?recipe=${encodeURIComponent(slug)}`;
}

export function guideHref(slug: string): string {
  return `/learn/${encodeURIComponent(slug)}`;
}

// Header order: songbook, desktop, agents (menu), plans, what's new.
export const HEADER_LINKS = [
  "songbook",
  "desktop",
  "agents",
  "plans",
  "changelog",
] as const;
export const FOOTER_COLUMNS = [
  {
    head: "make",
    links: ["songbook", "desktop", "agents", "plans", "changelog"],
  },
  { head: "learn", links: ["guides", "support"] },
  { head: "legal", links: ["privacy", "terms"] },
] as const;
