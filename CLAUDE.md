# Banky Pipeline

Private, single-user B2B prospecting app for selling custom AI agents (usebanky.app) to UK businesses, mainly lettings/estate agencies. Mobile-friendly. Live at https://banky-pipeline.bankole-b6b.workers.dev (password sign-in).

## Stack
- React 19 + Vite + TypeScript + Tailwind v4 (`src/`), React Router, TanStack Query.
- Hono API on one Cloudflare Worker (`worker/`), D1 database `banky_pipeline` (WEUR), shared code in `shared/`.
- Tests: `npm test` (vitest, better-sqlite3 D1 shim in `tests/d1shim.ts`). Typecheck: `npx tsc -b`.

## Key ideas
- Research comes from ChatGPT as JSON in the import format (`docs/IMPORT_FORMAT.md`, examples in `seed/`). Import merges safely: matches by ID / domain / natural key, never deletes, never touches sent messages, asks before regressing stage or overwriting hand edits, idempotent by `import_id` + content hash.
- Pipeline stage (kanban) is separate from the per-prospect journey (stages → tasks). Progress = completed / applicable tasks.
- Follow-ups are scheduled from the actual send date in UK business days (`shared/dates.ts`). Replies pause follow-ups; opt-out cancels outreach.
- "Continue with AI" builds copy-ready prompts (`shared/prompts.ts`), including "Write outreach".
- Email: one-click send of an approved draft via the cf-mail Worker (service binding `CFMAIL`, secret `CFMAIL_API_KEY`), see `worker/mail.ts`. Idempotency key per message, follow-ups threaded. The subject is sent exactly as written and can be edited in the Send dialog before sending. Replies captured by 10-minute cron poll and optional signed webhook (`CFMAIL_WEBHOOK_SECRET`).
- Hard rules: never send anything without the user pressing Send; never invent facts, people or email addresses; respect opt-out / do-not-contact.

## Auth
Password sign-in (secret `APP_PASSWORD`, signed HttpOnly cookie, 30 days). Cloudflare Access is supported instead if `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD` are set. API fails closed (401) with neither.

## Deploying
- From a normal machine: `npm run deploy` (static assets).
- From a cloud sandbox where the assets upload is blocked: `npm run deploy:embedded` (uses `wrangler.embedded.jsonc`, UI bundled into the Worker). Keep bindings/vars in both wrangler configs in sync.
- In the Claude cloud sandbox, wrangler needs `CLOUDFLARE_API_TOKEN=dummy-token-replaced-by-proxy CLOUDFLARE_ACCOUNT_ID=b6b4b6ced0f058b72114f56dd82a47a4` (the proxy injects the real token). `*.workers.dev` is not reachable from the sandbox, so verify locally with `wrangler dev -c wrangler.embedded.jsonc`.
- New migrations go in `migrations/000N_*.sql`; `deploy` scripts apply them remotely.

## Next topic (not started — discuss the plan with the user before building)
Automating the prospecting pipeline: finding UK businesses that fit (e.g. hiring signals, lettings agencies), researching them, and producing drafts, instead of pasting ChatGPT JSON by hand. Must stay lean, run on Cloudflare, keep the human approval step before any email is sent, and not fabricate data.
