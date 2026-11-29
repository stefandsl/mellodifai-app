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
heroAlt: Cover art for Indie studio duet
heroAlt_it: Copertina di Duetto indie in studio
---

## Sign in with a local token

1. Open `/settings/agents`. The token form uses Italian in both interfaces. Give the token a name and choose its permissions. For local access, leave remote use off.
2. Select **Nuovo token**. Save the token before choosing **Ho salvato il token**. The studio shows it once.
3. From the repository root, build and install the local CLI. Set `MELLODIFAI_PAT` to your saved token in the shell running the sign-in command.
4. Pipe the token to the CLI on standard input. Use your studio's origin in place of the Windows desktop example below. List the tools to verify the connection.

```bash label="Build the CLI from the repository"
pnpm install
pnpm --filter @mellodifai/cli build
npm install --global --install-links ./packages/cli
```

```bash label="Sign in to your local studio with stdin"
node -e "process.stdout.write(process.env.MELLODIFAI_PAT || '')" | mellodifai login --url http://127.0.0.1:46300
mellodifai tools
```

## Register the stdio bridge

Choose the command for your agent. The bridge uses the credentials saved by the CLI.

```bash label="Add MellodifAI MCP to Claude Code"
claude mcp add mellodifai -- mellodifai mcp
```

```bash label="Add MellodifAI MCP to Codex CLI"
codex mcp add mellodifai -- mellodifai mcp
```

```bash label="Add MellodifAI MCP to Gemini CLI"
gemini mcp add -s user mellodifai mellodifai mcp
```

For Cursor, add the server entry to the project's `.cursor/mcp.json` or your user configuration.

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

## Connect over HTTP

For remote access, enable remote MCP in the studio and create a remote token with an expiry. Point the client at the studio's `/api/mcp` endpoint. Give the HTTP connection a distinct name if you also use stdio.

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
- Approval | An agent can request publication. Review the approval card in the studio.
- Retrying a write | Reuse the same `idempotency_key` when retrying a tool call that accepts one.
:::
