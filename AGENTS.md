# AGENTS.md

ChatDDB is a React SPA plus a Cloudflare Worker API, deployed as one Worker
(`chat`) at https://chat.labddb.tech with D1, R2, and Firebase auth.

## Commands

- `npm run build` — `tsc -b && vite build` into `dist/`.
- `npm run dev:all` — Worker on :8787 plus Vite on :5173 (Vite proxies `/api`).
- `npm run deploy` — build, then `scripts/check-deploy-bundle.mjs`, then `wrangler deploy`.
- `npm run db:migrate` — apply D1 migrations before deploying schema changes.
- Tests: `npm run test:provider`, `test:orchestration`, and the `smoke:*` suites.
  `smoke:files` and anything needing auth assumes a running local Worker.

## Model layer

- `worker/catalog.ts` is the single source of truth: `PROVIDERS` (Wireseal only)
  and `MODELS` (21 public entries, Autopilot default). No D1 reads on the chat path.
- `publicServices()` in the same file is the *only* projection served to clients;
  `/api/ai-services` and `/api/me` both call it. Adding a field to the catalogue
  means adding it there, or the composer's headline picks silently disappear.
- Keys come from `WIRESEAL_API_KEY`, `_2`, `_3`, rotated on 401/429.
  In production they are Worker secrets, set with `npm run secret:wireseal`
  (or `npx wrangler secret put WIRESEAL_API_KEY --name chat`).

## Sessions and titles

- A session is named once, from the reader's own first line, in the same D1 batch
  as the message insert (`claimTitleStmt`), so a first turn that fails is still
  named. `retitleStmt` is for image-only sessions; nothing renames a chat that
  already has an auto title, and `title_source = 'manual'` freezes it.
- `worker/lib/titles.ts` is the only place that shapes a label (`sidebarTitle`,
  `fileTitle`). It strips markdown and numbering but keeps course codes.
- The client polls for the name when the *stream opens*, not on the click: a new
  chat's row is created by the chat request itself, so polling earlier has
  nothing to read. Production once sat on "New chat" for the whole answer.

## Admin panel

- `src/components/admin/` holds the whole console: `AdminPanel` (shell, tabs,
  overview), `AdminUsers`, `AdminInspector`, `AdminProviderHealth`.
- Shared chrome — `Panel`, `StatTile`, `Badge`, `Pager`, `Spinner`, `Disclosure`,
  `Avatar` and the `btn*` / `inputClass` constants — lives in `admin/ui.tsx`.
  Use those instead of hand-rolled `bg-surface-1`/`divide-y` markup; several old
  classes named tokens that do not exist and rendered invisible.
- Mobile is the constraint: lists render as cards (`md:hidden`) and as tables from
  `md` up, filters collapse into `Disclosure`, and the tab bar becomes a bottom
  nav. Every pane owns its scrolling; do not wrap the panel in one page scroller.
- `/preview.html` (dev only, `src/dev/admin-preview.tsx`) renders the panel against
  canned responses with a stubbed `fetch`, so the console can be reviewed without
  an admin login. It is not part of the build — `vite build` takes `index.html`
  only — and its fixtures must be kept in step with `lib/adminApi.ts`.

## Deploy gotchas

- `VITE_FIREBASE_*` values are public identifiers, not secrets, and must exist at
  build time. They live in `.env.local` (git-ignored) and are listed in
  `.env.local.example`; the same values are published at
  `https://<project>.firebaseapp.com/__/firebase/init.json`.
  A build without them succeeds but ships a login screen that cannot sign anyone
  in, which is why `npm run deploy` now refuses such a bundle
  (`SKIP_AUTH_CHECK=1` opts out).
- `wrangler deploy` replaces dashboard-set *variables* with `wrangler.jsonc`.
  Dashboard-set *secrets* survive; prefer secrets for anything the user pastes in.
- The `chat.labddb.tech/*` zone route is bound to `chat` in the dashboard. Do not
  add `routes` to `wrangler.jsonc`: this token is 403 on route writes, so the
  deploy fails at the trigger step. Dashboard routes survive deploys that omit
  `routes`.
- Auth is the shared `labddb-pro` Firebase project for every LabDDB product, so
  uids match across subdomains. `FIREBASE_PROJECT_ID` in `wrangler.jsonc` and
  `VITE_FIREBASE_*` in `.env.local` must name the same project; a mismatch 401s
  every request. Public web config: `https://dev.labddb.tech/src/firebase-config.js`.
- Google sign-in requires the hostname in that project's authorized domains
  (console → Authentication → Settings). `chat.labddb.tech` is listed. Guest
  sign-in needs no entry, which is why a new domain can look fine and still
  refuse Google.
- Non-interactive deploys need `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
  in the environment.
