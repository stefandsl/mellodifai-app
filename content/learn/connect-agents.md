---
slug: connect-agents
order: 6
group: production
icon: terminal
title: Connect an AI agent via MCP or CLI
title_it: Collega un agente AI tramite MCP o CLI
summary: Create a personal access token, sign in with the local CLI over stdin, and wire Claude Code, Codex CLI, Gemini CLI, or Cursor to the studio MCP server.
summary_it: Crea un token personale, accedi con la CLI locale via stdin e collega Claude Code, Codex CLI, Gemini CLI o Cursor al server MCP dello studio.
readTime: 5 min
heroCover: /site/recipes/indie-duet-take/cover.jpg
heroAlt: Agent MCP transport diagram connecting CLI stdio and local studio tools
heroAlt_it: Schema di connessione MCP tra bridge stdio della CLI e strumenti dello studio locale
---

## Create a token and sign in with the CLI

MellodifAI exposes its studio tools through both the local `mellodifai mcp` stdio bridge and the Streamable HTTP endpoint at `<origin>/api/mcp`. Start by creating a Personal Access Token (PAT) inside the studio at `/settings/agents`.

1. From the repository root, install dependencies, build the CLI and install the local binary.
2. Export your token in the `MELLODIFAI_PAT` environment variable instead of pasting it into config files.
3. Pipe the token over stdin into `mellodifai login` pointing at your running studio origin (for example `http://127.0.0.1:46300` for the local Windows desktop stack).
4. Run `mellodifai tools` to confirm the connection and list every read and write tool your token can call.

```bash label="Build the CLI from the repository"
pnpm install
pnpm --filter @mellodifai/cli build
npm install --global --install-links ./packages/cli
```

```bash label="Sign in to your local studio with stdin"
node -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url http://127.0.0.1:46300
mellodifai tools
```

## Register the stdio bridge in your agent client

Using `mellodifai mcp` over stdio reuses the credentials stored by `mellodifai login` and works locally without exposing any network port.

```bash label="Add MellodifAI MCP to Claude Code"
claude mcp add mellodifai -- mellodifai mcp
```

```bash label="Add MellodifAI MCP to Codex CLI"
codex mcp add mellodifai -- mellodifai mcp
```

```bash label="Add MellodifAI MCP to Gemini CLI"
gemini mcp add -s user mellodifai mellodifai mcp
```

For Cursor, add the stdio entry to `.cursor/mcp.json` or `~/.cursor/mcp.json`:

```json label="Cursor .cursor/mcp.json stdio config"
{
  "mcpServers": {
    "mellodifai": {
      "command": "mellodifai",
      "args": ["mcp"]
    }
  }
}
```

## Optional HTTP transport and safety guardrails

If your agent connects to your studio over HTTP, keep a distinct server name such as `mellodifai-http` alongside the stdio server, pass `Authorization: Bearer` via an environment variable, and keep `trust: false` in Gemini settings so tool calls stay visible.

```json label="Gemini settings.json with distinct stdio and HTTP names"
{
  "mcpServers": {
    "mellodifai": { "command": "mellodifai", "args": ["mcp"], "trust": false },
    "mellodifai-http": {
      "httpUrl": "http://127.0.0.1:46300/api/mcp",
      "headers": { "Authorization": "Bearer $MELLODIFAI_PAT" }
    }
  }
}
```

:::cards
- Owner approval gate | Agents can draft, lint, schedule, and request approval, but only the signed-in owner can approve a publication in the app.
- Idempotency keys | Every mutating HTTP or MCP call accepts an `idempotency_key` so retries never duplicate songs or publish plans.
:::
