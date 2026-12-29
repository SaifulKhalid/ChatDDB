# ChatDDB

ChatDDB is a React chat application deployed with a Cloudflare Worker. It uses
Firebase authentication, D1 for conversations and audit data, R2 for files, and
Cloudflare Workers AI with Pollinations fallback for image generation.

It is live at https://chat.labddb.tech, with https://chat.labddb.workers.dev as
the same deployment's `workers.dev` address.

Text generation runs through a single upstream with a multi-model catalogue:

```text
browser request → static catalogue (worker/catalog.ts) → Wireseal (api.wireseal.dev) → upstream model
```

**Wireseal** is the only upstream: one OpenAI-compatible Chat Completions API
(`https://api.wireseal.dev/v1/chat/completions`) that fronts every model in the
catalogue. Adding a model means adding a row to `MODELS` in `worker/catalog.ts`;
there is no second provider to configure.

The chat bar lists every model. Three quick picks sit above the composer —
**Autopilot**, **ChatGPT**, and **DeepSeek**:

- **Autopilot** asks for `wireseal/never-stop`, letting Wireseal route the turn
  and fail over to its own backup routes. The moment the first text arrives the
  model is pinned for the rest of the turn, and a vision turn asks for
  `wireseal/vision` from the start.
- A named model is pinned: ChatDDB asks for that exact upstream id and refuses a
  reply from any other model rather than show a silent swap.

Every assistant message carries a badge naming the model that actually answered,
taken from the `X-ChatDDB-Model` response header. That is a public service name
(`ChatGPT`, `DeepSeek`, …) — never an upstream id.

The public client receives clean model names and capability flags only (`/api/ai-services` and `/api/models` served with `Cache-Control: public, max-age=300`). Upstream model IDs, provider keys, and failure metrics remain server-side. Zero D1 database reads occur during model resolution or route selection. An in-memory circuit breaker per Worker isolate trips for 60 seconds after 3 consecutive failures and recovers automatically.

## Setup

```bash
npm install
Copy-Item .dev.vars.example .dev.vars
npm run dev:all
```

Set `WIRESEAL_API_KEY` in `.dev.vars` (or pass it as an environment variable). Up to two more keys can be configured as `WIRESEAL_API_KEY_2` and `WIRESEAL_API_KEY_3`; they are rotated in order when a key answers 401 or 429. Provision them with `npm run secret:wireseal`. Keys come from https://wireseal.dev/keys. Apply D1 migrations before using a new deployment:

```bash
npm run db:migrate
npm run deploy
```

The Worker is `chat`; its D1 database and R2 bucket keep the `chatddb-f5-` prefix.

## Guest Mode

ChatDDB includes a complete "Continue as guest" experience powered by Firebase Anonymous Auth:
- **Full Access**: Guests can use all features (chat turns, models, file uploads, image generation, session history) without signing in with Google.
- **Identity & Quotas**: Guest users are registered in D1 with `is_guest = 1`, a synthetic email (`guest-<id>@guest.invalid`), and tier-adjusted daily quotas.
- **Admin Visibility**: Guests appear in the admin user list with a Guest badge, full session transcripts, files, and activity logs. Suspending or reactivating guest accounts works identically to regular users.
- **Account Upgrade & Merge**: Guests can upgrade anytime via "Sign in to save" (`linkWithPopup`). If the Google account is already registered, `/api/auth/merge-guest` atomically reassigns all guest sessions, messages, and files to the existing user in one D1 batch.
- **Scheduled Retention**: A Cloudflare cron trigger (`0 3 * * *`) cleans up inactive guests older than `GUEST_RETENTION_DAYS` (default 30 days), deleting their R2 assets and cascading DB records while preserving activity logs.

## Validation

```bash
npm run build
npm run lint
npm run test:provider
npm run test:orchestration
npm run smoke:guest
npm run smoke:failover
npm run smoke:svg-sanitizer
npm run smoke:figure-gate
npm run smoke:sse-null
npm run smoke:tool-peek
npm run smoke:first-byte
```

Some integration smoke tests require a local Worker, Firebase token, or live
provider credentials. See [DOCS.md](DOCS.md) for the full command list and
operations reference.
