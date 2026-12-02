This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

Web environment variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
and server-only `SUPABASE_INTERNAL_URL`, `SITE_URL`, `MDF_WEB_DATABASE_URL`,
and optional `MELLODIFAI_TRUSTED_PROXY` and `MELLODIFAI_OWNER_EMAIL`.
`SITE_URL` is `http://127.0.0.1:3001` for dev, `http://127.0.0.1:3210` for e2e/CI,
and `https://app.mellodifai.com` for production. Local email callbacks must match
that stack's `additional_redirect_urls`; remote callbacks always use `SITE_URL`.
Dev accepts localhost and 127.0.0.1 on 3001. Production also accepts those local
hosts on 3000. The accepted e2e override uses `E2E_PORT=3219` with API 45621.
Render/start the stack to activate `supabase/templates/magic_link.html`.

`MELLODIFAI_TRUSTED_PROXY` controls which forwarding header is trusted for client
rate limiting on sign-in requests. Choose the value for your topology:
- `x-forwarded-for`: M1 production behind `ops/edge-proxy.ts` (set automatically
  by `ops/services.ts` for the `web` service, because `edge-proxy` overwrites
  `x-forwarded-for` with the client IP; Next reads the rightmost valid IP).
- `cloudflare`: Cloudflare proxy/tunnel forwarding directly to Next without
  `edge-proxy` (trusts `cf-connecting-ip`).
- `x-real-ip`: reverse proxy that overwrites `x-real-ip` (trusts `x-real-ip`).
- Unset (or any other value): local development, direct e2e, and the Windows
  desktop app, which bind only to loopback (`127.0.0.1`). Next.js App Router
  routes do not expose the TCP socket address, so unset mode ignores all
  forwarding headers and places requests in one shared `local` bucket.

Whenever a proxy mode is set, Next must listen only behind that trusted proxy
(for example bound to `127.0.0.1` and unreachable directly from clients);
otherwise a direct client can forge the trusted header and choose its own bucket.

Sign-in runs on the server with layered edge, send, and verification limits:
- Edge proxy (`ops/edge-proxy.ts`) limit: 5 `POST` requests to `/login` (shared
  with `/signup`) per client IP (IPv6 clients are keyed by `/64` prefix) per 15
  minutes, returning HTTP 429 with `Retry-After` before requests reach Next.
- Per-client IP hourly send limit: 15 sign-in link sends per hour per client IP
  (IPv6 clients are keyed by `/64` prefix) across all email addresses.
- Per-client IP and normalized email send limits: up to 5 sends per 15 minutes,
  plus a growing cooldown between sends after the initial free burst (2 sends on
  dev/desktop, 5 on prod/e2e; waits grow from 30 seconds up to 5 minutes and
  decay after 1 hour without sends). Keying both on client IP + email keeps one
  client from tripping another client's per-email send limit.
- Install-wide hourly send cap: aligned with GoTrue's `auth.rate_limit.email_sent`
  for the site (`30`/hour in production, `100`/hour in e2e/CI, `2`/hour in
  dev/desktop). When `MELLODIFAI_OWNER_EMAIL` is configured (passed automatically
  to production `web` by `ops/services.ts`), the app partitions this quota by
  recipient. In production, 20 sends/hour are available for other addresses and
  10 sends/hour for the configured owner address. Anyone who enters the owner
  address can use its whole allowance. Both buckets return the same neutral
  response when exhausted.
- Across all IPv6 `/64`s in a single `/48`, the web app allows 256 send attempts
  and 256 failed or pending code checks per rolling hour. Send attempts count
  even when the install-wide quota silently drops delivery. These limits bound
  the entries one network can occupy in the 10,000-key maps. At the per-`/64`
  limits, 13 subnets can exhaust code checks and 18 can exhaust sends. Once
  either cap is reached, the app refuses that operation for everyone sharing
  the `/48`, including the owner. Use the latest emailed sign-in link.
  If it is unavailable, the owner can generate one locally with `ops/sign-in-link.ts`.
- Six-digit code verification: attempts are reserved before calling `verifyOtp`
  so concurrent guesses cannot bypass the limits, and every reservation is
  released if `verifyOtp` succeeds or throws. Each client IP (IPv6 by `/64`) is
  limited to 20 failed code checks per hour across all emails before reserving
  per-email buckets, each client IP + normalized email is limited to 5 failed
  code checks per 15 minutes (separate from link sends), and a per-email counter
  across all IPs invalidates the active 6-digit code after 10 failures without
  blocking new sends. A successful upstream send resets the counter. The owner email is
  exempt from the web maps' capacity checks but still subject to the applicable
  request limits. Distributed guesses can exhaust the active code's 10 attempts.
  Use the latest emailed sign-in link (`/auth/confirm`) if the code stops working.
  If a fresh email is unavailable, the owner can generate a link locally with
  `ops/sign-in-link.ts`.
The response on link sends is neutral whether the address is allowlisted or
delivery fails. These limits are per Next process, matching the single-server M1
topology.
For an OAuth flow the email link only works in the starting browser. If your mail
app opens a different browser, enter the six-digit code on the original login page.
Production SMTP remains owner-configured; `ops/sign-in-link.ts` supplies the local
no-SMTP fallback.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3001](http://localhost:3001) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
