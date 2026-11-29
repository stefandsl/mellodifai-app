type State = "on" | "off" | "unknown";

async function sample(
  url: URL,
  enabled: (response: Response) => boolean,
): Promise<State> {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    if (enabled(response)) return "on";
    return response.status === 404 ? "off" : "unknown";
  } catch {
    return "unknown";
  }
}

export async function probeSiteSwitch(webOrigin: string, edgeOrigin: string) {
  const [web, edge] = await Promise.all([
    sample(new URL("/robots.txt", webOrigin), (res) => res.status === 200),
    sample(
      new URL("/create", edgeOrigin),
      (res) => res.status === 307 && res.headers.get("location") === "/login",
    ),
  ]);
  return { web, edge, ok: web !== "unknown" && web === edge };
}
