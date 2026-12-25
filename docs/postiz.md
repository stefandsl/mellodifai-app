# Publish one approved video to multiple accounts

MellodifAI keeps the render, drafts, approval record and publishing clock. Postiz manages the social logins and receives one public API post per selected account. Run the official Postiz application as a separate service. [Postiz public API](https://docs.postiz.com/public-api/introduction)

## Windows native setup

1. Place a separate checkout of [gitroomhq/postiz-app](https://github.com/gitroomhq/postiz-app) outside the MellodifAI checkout. Use the Node and pnpm versions specified by the Postiz release you choose. Upstream tests its source installation on Linux and macOS and describes Windows as untested. [Source installation guide](https://docs.postiz.com/self-host/installation/development)
2. Provide PostgreSQL, a Redis-compatible service, and Temporal. Use Windows services or point the Windows processes at services you administer. For a local development instance, the native Temporal CLI supports `temporal server start-dev --db-filename <absolute-data-path>`. Keep these services, databases and ports separate from MellodifAI.
3. In the Postiz checkout, copy `.env.example` to `.env`. Set the database and Redis URLs, `TEMPORAL_ADDRESS`, a private JWT secret, and the frontend and backend URLs. Select free ports, set the backend listening port to match its URL, and configure an absolute upload directory. Providers that retrieve media by URL need an HTTPS upload URL they can reach.
4. In that checkout run `pnpm install`, `pnpm run prisma-db-push` against the dedicated Postiz database, then `pnpm run dev`. Keep the backend and workflow worker running. In Postiz, configure each platform's OAuth application and callback URL, then use **Channels** to connect each account. Generate the organization API key in Postiz Settings. [Provider configuration](https://docs.postiz.com/providers)
5. In MellodifAI Settings > Publishing, enter the public API base URL (including any reverse proxy prefix and `/public/v1`) and key. Select **Test connection and save**. The account list identifies each integration. The web server and worker need the same private `MELLODIFAI_ROOT` configuration directory. The key is saved in an owner-specific private env file under `config/publishing` with the same file protection as the other provider keys.
6. Enable the installation's existing publishing switch. On the Windows desktop build, choose your own engine directory, set `MELLODIFAI_PUBLISHING=on` in **Your keys**, and restart MellodifAI. Open the approved video in Studio, choose **Publish**, select Postiz accounts and review the caption. Pinterest also needs the destination board ID. **Publish to selected accounts** approves the group. Each destination shows its own result.

A queued Postiz post remains pending until the worker confirms its status. Refresh the dashboard to see updates. **Retry** acts only on the indicated destination, after preflight failed or Postiz explicitly refused the create request. If a submission loses its reply, inspect Postiz before taking any further action. A failure reported for an already accepted post cannot be resubmitted from the dashboard.

## Debian VPS

Use the maintained [Postiz Compose deployment](https://docs.postiz.com/installation/docker-compose) for the Debian VPS. Configure its persistent volumes, Temporal service, upload storage, public HTTPS address and OAuth callbacks. Start it with `docker compose up -d` from its own deployment directory. Enter its public API base URL and organization key in MellodifAI as above.

## API, CLI and MCP

Use a spend-scoped token and an idempotency key for each mutation. Use the same key to replay the same request after a lost client response. POST to `/api/v1/publish/postiz` with the approved version ID and integration IDs from Settings.

```json
{
  "version_id": "<approved-version-uuid>",
  "accounts": [
    { "platform": "threads", "account_id": "<threads-integration-id>" },
    { "platform": "linkedin", "account_id": "<linkedin-integration-id>" }
  ],
  "draft": { "description": "Our new video" }
}
```

The CLI accepts `publish-postiz <version_id> --input targets.json`; MCP exposes `publish_postiz`. An agent request creates an approval card with a 24-hour decision window. An applicable standing rule retains its veto window. Use `publish-preview <schedule_id>` or MCP `publish_preview` to read the destinations. A destination with `retry_allowed: true` accepts `POST /api/v1/publish/{schedule_id}/retry` with its `destination_id`, CLI `publish-postiz-retry <schedule_id> <destination_id>`, or MCP `publish_postiz_retry`.
