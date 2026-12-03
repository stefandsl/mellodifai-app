// @vitest-environment node
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { TOKEN_OPS } from "@/lib/ops/registry";
import { commands as CLI_COMMANDS } from "../../../../packages/cli/src/commands";
import {
  AGENTS,
  type AgentsLaunchConfig,
  CLI_INSTALL_COMMAND,
  DEFAULT_AGENTS_LAUNCH_CONFIG,
  extractAllUrls,
  extractCliCommands,
  extractMcpUrls,
  getAllAgentProfiles,
  getMcpTools,
  hasForbiddenSecret,
  INITIAL_VISIBLE_TOOLS,
  LAUNCHED_MCP_URL,
  LOCAL_MCP_URL,
  LOCAL_SITE_ORIGIN,
  MCP_TOOL_CATEGORIES,
  PUBLIC_MCP_URL,
  REPO_AGENTS_DOCS_URL,
} from "./agents";
import { SITE_COPY } from "./copy";
import { DEFAULT_AGENT, parseAgentParam } from "./nav";

const WEB_DIR = resolve(import.meta.dirname, "../..");
const REPO_ROOT = resolve(WEB_DIR, "../..");

const LAUNCHED_CONFIG: AgentsLaunchConfig = {
  ...DEFAULT_AGENTS_LAUNCH_CONFIG,
  publicMcpUrl: LAUNCHED_MCP_URL,
};

describe("lib/site/agents truth and build-time MCP registry", () => {
  it("reads the real MCP tool list directly from TOKEN_OPS with no missing or extra tools", () => {
    const tools = getMcpTools();
    const opsByName = new Map(TOKEN_OPS.map((op) => [op.name, op]));
    expect(tools.length).toBe(TOKEN_OPS.length);
    expect(tools.length).toBeGreaterThanOrEqual(38);
    expect([...tools.map((t) => t.name)].sort()).toEqual(
      [...TOKEN_OPS.map((op) => op.name)].sort(),
    );
    for (const tool of tools) {
      const op = opsByName.get(tool.name);
      expect(op, tool.name).toBeDefined();
      if (!op) continue;
      expect(tool.description).toBe(op.description);
      expect(tool.scope).toBe(op.scope);
      expect(tool.readOnly).toBe(!op.mutating);
      expect(MCP_TOOL_CATEGORIES).toContain(tool.category);
      expect(tool.category).not.toBe("all");
    }
    expect(INITIAL_VISIBLE_TOOLS).toBeGreaterThan(0);
    expect(INITIAL_VISIBLE_TOOLS).toBeLessThan(tools.length);
  });

  it("parses ?agent= values safely and defaults unknown values to claude", () => {
    expect(DEFAULT_AGENT).toBe("claude");
    for (const agent of AGENTS) {
      expect(parseAgentParam(agent)).toBe(agent);
      expect(parseAgentParam(`  ${agent.toUpperCase()} `)).toBe(agent);
    }
    expect(parseAgentParam(null)).toBe("claude");
    expect(parseAgentParam(undefined)).toBe("claude");
    expect(parseAgentParam("")).toBe("claude");
    expect(parseAgentParam("invalid-agent")).toBe("claude");
  });

  it("installs the CLI from a clean clone without packing in the checkout", () => {
    expect(CLI_INSTALL_COMMAND.split("\n")).toEqual([
      "git clone https://github.com/stefandsl/mellodifai-app.git",
      "cd mellodifai-app",
      "pnpm install",
      "pnpm --filter @mellodifai/cli build",
      "npm install --global --install-links ./packages/cli",
    ]);
  });

  it.each(["en", "it"] as const)(
    "gives both local origins and a portable login in %s",
    (lang) => {
      const profiles = getAllAgentProfiles(lang, DEFAULT_AGENTS_LAUNCH_CONFIG);
      expect(profiles.claude.connectSteps[0].line).toContain(
        "http://127.0.0.1:46300 ",
      );
      for (const id of ["gemini", "cursor"] as const) {
        const connect = profiles[id].connectSteps[2].line;
        expect(connect).toContain("http://127.0.0.1:3001/api/mcp");
        expect(connect).toContain("http://127.0.0.1:46300/api/mcp");
      }
      for (const id of ["claude", "codex", "cursor", "gemini"] as const) {
        const login = profiles[id].connectSteps[1];
        expect(login.line).toContain("--url http://127.0.0.1:46300");
        expect(login.copyText).toBe(
          `node -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url http://127.0.0.1:3001`,
        );
      }
    },
  );

  it.each(["en", "it"] as const)(
    "qualifies launched Claude connector labels in %s",
    (lang) => {
      const profiles = getAllAgentProfiles(lang, LAUNCHED_CONFIG);
      expect(profiles.claude.connectSteps[0].line).toMatch(
        lang === "it" ? /può cambiare/u : /can differ/u,
      );
      const ownerRoute =
        lang === "en"
          ? "Team and Enterprise owners use Organization settings > Connectors"
          : "i proprietari dei piani Team ed Enterprise usano Impostazioni organizzazione > Connettori";
      for (const text of [
        getAllAgentProfiles(lang).claude.connectSteps[2].line,
        profiles.claude.connectSteps[0].line,
        profiles.claude.faqClientAnswer,
      ]) {
        expect.soft(text).toContain(ownerRoute);
      }
    },
  );

  it.each(["en", "it"] as const)(
    "uses the current ChatGPT setup in %s",
    (lang) => {
      const before = getAllAgentProfiles(lang).chatgpt;
      const after = getAllAgentProfiles(lang, LAUNCHED_CONFIG).chatgpt;
      for (const text of [
        before.connectSteps[0].line,
        after.connectSteps[0].line,
        after.faqClientAnswer,
      ]) {
        expect(text).toContain("Plugins > + > Add custom MCP server");
        expect
          .soft(text)
          .toContain(
            lang === "en"
              ? "Business, Enterprise or Edu with permission to create plugins"
              : "Business, Enterprise o Edu con il permesso di creare plugin",
          );
        expect(text).toMatch(
          /(?:no Developer Mode required|senza attivare Developer Mode)/iu,
        );
      }
    },
  );

  it.each(["en", "it"] as const)(
    "explains how to select the installed ChatGPT plugin in %s",
    (lang) => {
      const { chatgpt } = getAllAgentProfiles(lang, LAUNCHED_CONFIG);
      expect(chatgpt.connectSteps[2].line).toContain(
        lang === "en"
          ? "Install the MellodifAI plugin, then type @ in a new chat and select it"
          : "Installa il plugin MellodifAI, poi digita @ in una nuova chat e selezionalo",
      );
    },
  );

  it.each(["en", "it"] as const)(
    "offers the portable install before public CLI login in %s",
    (lang) => {
      const profiles = getAllAgentProfiles(lang, LAUNCHED_CONFIG);
      for (const id of ["claude", "gemini", "cursor"] as const) {
        expect(profiles[id].connectSteps[1].copyText).toBe(
          `${CLI_INSTALL_COMMAND}\nnode -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url ${new URL(LAUNCHED_MCP_URL).origin}`,
        );
      }
    },
  );

  it("announces public HTTPS access in both Gemini explanations", () => {
    const { gemini } = getAllAgentProfiles("en");
    for (const text of [gemini.connectSteps[2].line, gemini.faqClientAnswer]) {
      expect(text).toContain("Public HTTPS access opens at launch.");
    }
  });

  it("pre-launch state (publicMcpUrl: null) hides dead remote copy buttons, offers real local path + CLI repo install, and pipes PAT to login", () => {
    expect(PUBLIC_MCP_URL).toBeNull();
    const cliSet = new Set<string>(CLI_COMMANDS);

    for (const lang of ["en", "it"] as const) {
      const profiles = getAllAgentProfiles(lang, DEFAULT_AGENTS_LAUNCH_CONFIG);
      expect(Object.keys(profiles).sort()).toEqual([...AGENTS].sort());

      for (const id of AGENTS) {
        const profile = profiles[id];
        expect(profile.connectSteps).toHaveLength(3);

        // No dead parked domain anywhere in pre-launch FAQ or steps.
        expect(profile.faqClientAnswer).not.toContain("app.mellodifai.com");
        expect(profile.faqClientAnswer).toContain(LOCAL_MCP_URL);

        const copySnippets = profile.connectSteps
          .map((s) => s.copyText)
          .filter((t): t is string => Boolean(t));

        // Every copied text must be free of parked domains, fake npm installs, secrets, and em dashes.
        for (const step of profile.connectSteps) {
          expect(step.title.length).toBeGreaterThan(3);
          expect(step.line.length).toBeGreaterThan(10);
          expect(step.title).not.toContain("\u2014");
          expect(step.line).not.toContain("\u2014");
          expect(step.line).not.toContain("app.mellodifai.com");
          expect(step.line).not.toMatch(
            /npm install(?:\s+-g)?\s+@mellodifai\/cli/u,
          );

          if (step.copyText) {
            expect(hasForbiddenSecret(step.copyText), `${id}/${lang}`).toBe(
              false,
            );
            expect(step.copyText).not.toContain("\u2014");
            expect(step.copyText).not.toContain("app.mellodifai.com");
            expect(step.copyText).not.toMatch(
              /npm install(?:\s+-g)?\s+@mellodifai\/cli/u,
            );

            for (const url of extractAllUrls(step.copyText)) {
              if (url === "https://github.com/stefandsl/mellodifai-app.git")
                continue;
              const parsed = new URL(url);
              expect(
                ["127.0.0.1", "localhost"].includes(parsed.hostname),
                `pre-launch copy URL must be loopback: ${url}`,
              ).toBe(true);
            }

            for (const cmd of extractCliCommands(step.copyText)) {
              expect(
                cliSet.has(cmd),
                `CLI command "${cmd}" in ${id}/${lang} must exist in packages/cli/src/commands.ts`,
              ).toBe(true);
            }

            // Every copied `mellodifai login` command must pipe stdin (never bare TTY invocation).
            if (step.copyText.includes("mellodifai login")) {
              expect(step.copyText, `${id}/${lang} login pipe`).toMatch(
                /\|\s*mellodifai login\s+--url\s+/u,
              );
            }
          }
        }

        // Every client links to the real repo docs for local setup.
        expect(
          profile.connectSteps.some((s) => s.docHref === REPO_AGENTS_DOCS_URL),
          `${id}/${lang} links repo docs`,
        ).toBe(true);

        // Every client offers the working repo CLI pack/install command.
        expect(
          copySnippets.includes(CLI_INSTALL_COMMAND),
          `${id}/${lang} includes repo CLI install`,
        ).toBe(true);

        // All 4 stdio-capable clients show piped login against local dev origin.
        if (id !== "chatgpt") {
          expect(
            copySnippets.some(
              (c) =>
                c.includes("| mellodifai login") &&
                c.includes(LOCAL_SITE_ORIGIN),
            ),
            `${id}/${lang} includes piped local login`,
          ).toBe(true);
        }
      }

      // ChatGPT step 1 explicitly shows "available at launch" with NO copyable URL.
      const chatgpt = profiles.chatgpt;
      expect(chatgpt.connectSteps[0].copyText).toBeUndefined();
      expect(chatgpt.connectSteps[0].statusBadge).toBeTruthy();

      expect(profiles.claude.connectSteps[2].line).toMatch(
        /may vary|variabile/u,
      );

      // Clean-room copy has zero em dashes anywhere in agents section.
      expect(JSON.stringify(SITE_COPY[lang].agents)).not.toContain("\u2014");
    }
  });

  it("launched state (publicMcpUrl set) restores remote HTTPS copy steps, uses distinct Gemini server names, and builds FAQ from publicMcpUrl", () => {
    const cliSet = new Set<string>(CLI_COMMANDS);

    for (const lang of ["en", "it"] as const) {
      const profiles = getAllAgentProfiles(lang, LAUNCHED_CONFIG);

      for (const id of ["claude", "chatgpt", "gemini", "cursor"] as const) {
        const urls = profiles[id].connectSteps.flatMap((s) =>
          s.copyText ? extractMcpUrls(s.copyText) : [],
        );
        expect(urls, `${id}/${lang} launched remote MCP URL`).toContain(
          LAUNCHED_MCP_URL,
        );
        expect(
          profiles[id].faqClientAnswer,
          `${id}/${lang} FAQ uses publicMcpUrl`,
        ).toContain(LAUNCHED_MCP_URL);
      }

      // Gemini uses distinct server names: mellodifai-http for HTTP and mellodifai for stdio.
      const geminiHttp = profiles.gemini.connectSteps[0].copyText ?? "";
      const geminiStdio = profiles.gemini.connectSteps[2].copyText ?? "";
      expect(geminiHttp).toContain("--transport http mellodifai-http ");
      expect(geminiStdio).toContain("gemini mcp add -s user mellodifai ");
      expect(geminiStdio).not.toContain("mellodifai-http");

      // Every CLI command across launched profiles still exists and every login uses a stdin pipe.
      for (const id of AGENTS) {
        for (const step of profiles[id].connectSteps) {
          if (!step.copyText) continue;
          expect(hasForbiddenSecret(step.copyText)).toBe(false);
          for (const cmd of extractCliCommands(step.copyText)) {
            expect(cliSet.has(cmd), `${id}/${lang} launched cmd ${cmd}`).toBe(
              true,
            );
          }
          if (step.copyText.includes("mellodifai login")) {
            expect(step.copyText).toMatch(/\|\s*mellodifai login\s+--url\s+/u);
          }
        }
      }
    }
  });

  it("contains zero hardcoded production MCP URLs in agents.ts or copy.ts and documents Claude/ChatGPT web in docs/agents-publishing.md", () => {
    const agentsSrc = readFileSync(join(WEB_DIR, "lib/site/agents.ts"), "utf8");
    const copySrc = readFileSync(join(WEB_DIR, "lib/site/copy.ts"), "utf8");
    expect(agentsSrc).not.toContain("https://app.mellodifai.com/api/mcp");
    expect(copySrc).not.toContain("https://app.mellodifai.com/api/mcp");

    const docs = readFileSync(
      join(REPO_ROOT, "docs/agents-publishing.md"),
      "utf8",
    );
    expect(docs).toContain("### Claude (web and desktop)");
    const claudeGuide = docs
      .split("### Claude (web and desktop)")[1]
      ?.split("###")[0];
    expect(claudeGuide).toMatch(
      /Team and Enterprise owners[^.]*Organization settings > Connectors/u,
    );
    const chatgptGuide = docs.split("### ChatGPT (web)")[1]?.split("###")[0];
    expect(claudeGuide).toContain(
      "Members then connect it in Customize > Connectors.",
    );
    expect(chatgptGuide).toContain("Plugins > + > Add custom MCP server");
    expect(chatgptGuide).toMatch(/no Developer Mode required/iu);
    expect(docs).toMatch(/Reviewed 2026-\d{2}-\d{2}/u);
    for (const port of [3001, 46300]) {
      expect(docs).toContain(
        `node -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url http://127.0.0.1:${port}`,
      );
    }
    const localExamples = docs
      .split("### Claude Code")[1]
      ?.split("## For developers")[0];
    expect(localExamples).toContain("http://127.0.0.1:46300/api/mcp");
    expect(localExamples).not.toContain("https://<origin>");
    expect(localExamples).toContain(
      'http://127.0.0.1:3001/api/mcp --header "Authorization: Bearer $env:MELLODIFAI_PAT"',
    );
    expect(docs.replaceAll("\r\n", "\n")).toContain(CLI_INSTALL_COMMAND);
    expect(
      docs.split("### Claude (web and desktop)")[1]?.split("###")[0],
    ).toContain(
      "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    );
    expect(docs.split("### ChatGPT (web)")[1]?.split("###")[0]).toContain(
      "https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt",
    );
  });

  it("flags secret-like strings in hasForbiddenSecret and extracts CLI commands accurately", () => {
    expect(hasForbiddenSecret("mellodifai login")).toBe(false);
    expect(
      hasForbiddenSecret(
        `printf %s "$MELLODIFAI_PAT" | mellodifai login --url ${LOCAL_SITE_ORIGIN}`,
      ),
    ).toBe(false);
    expect(hasForbiddenSecret(LOCAL_MCP_URL)).toBe(false);
    expect(hasForbiddenSecret("Authorization: Bearer mdf_secret123456")).toBe(
      true,
    );
    expect(hasForbiddenSecret("export MELLODIFAI_TOKEN=abc")).toBe(true);
    expect(hasForbiddenSecret("sk-proj-123456789012345678901234")).toBe(true);

    expect(
      extractCliCommands("claude mcp add mellodifai -- mellodifai mcp"),
    ).toEqual(["mcp"]);
    expect(
      extractCliCommands(
        'printf %s "$MELLODIFAI_PAT" | mellodifai login --url http://127.0.0.1:3001',
      ),
    ).toEqual(["login"]);
    expect(
      extractCliCommands(
        `gemini mcp add -s user --transport http mellodifai-http ${LOCAL_MCP_URL}`,
      ),
    ).toEqual([]);
  });

  it("keeps mcp-chatgpt and mcp-claude layout-ref files valid with explicit repairs", () => {
    for (const [file, route] of [
      ["mcp-chatgpt.json", "/agents?agent=chatgpt"],
      ["mcp-claude.json", "/agents?agent=claude"],
    ] as const) {
      const ref = JSON.parse(
        readFileSync(join(WEB_DIR, "e2e/site/layout-ref", file), "utf8"),
      ) as {
        route: string;
        sections: string[];
        widths: Record<string, unknown>;
        repairs: Array<{ path: string; source: string; reason: string }>;
      };
      expect(ref.route).toBe(route);
      expect(ref.sections).toHaveLength(8);
      expect(Object.keys(ref.widths).sort()).toEqual(["1024", "1440", "390"]);
      expect(Array.isArray(ref.repairs)).toBe(true);
      expect(ref.repairs.length).toBeGreaterThan(0);
      for (const r of ref.repairs) {
        expect(r.source).toMatch(
          /^pages\/mcp-(chatgpt|claude)\/outline-(390|1024|1440)\.json/u,
        );
        expect(r.reason.length).toBeGreaterThan(5);
      }
    }
  });
});
