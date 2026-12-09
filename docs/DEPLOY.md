# Deploying to Cloudflare

You need a Cloudflare account (the free plan is enough) and Node 20+.

## 1. Create the database

```bash
npm install
npx wrangler login
npx wrangler d1 create banky_pipeline
```

Copy the `database_id` it prints into `wrangler.jsonc` (replacing the zeros).

## 2. Deploy

```bash
npm run deploy
```

This builds the UI, applies the migrations to the remote database (schema plus UK-001 and UK-002) and deploys the Worker. It prints a URL like `https://banky-pipeline.<your-subdomain>.workers.dev`.

If the static-asset upload step fails (for example from a sandbox whose proxy rewrites the upload token), use the alternative, which bundles the UI into the Worker itself (about 1.8 MB gzipped, within Worker limits):

```bash
npm run deploy:embedded
```

It uses `wrangler.embedded.jsonc`; keep its `d1_databases` and `vars` in sync with `wrangler.jsonc`.

At this point the page loads, but every API call returns **401**. That is deliberate: the API refuses all requests until a sign-in method is set up (step 3).

## 3. Sign-in: password (simplest)

```bash
npx wrangler secret put APP_PASSWORD
```

Type a long password. Reload the site, and it shows a sign-in screen. A successful sign-in sets a signed, HttpOnly cookie that lasts 30 days. Changing the password signs out every device. Wrong passwords are slowed down, so use a long one.

If you later set up Cloudflare Access (below), Access takes over and the password is ignored.

## 3b. Sign-in: Cloudflare Access (optional, stronger)

1. Cloudflare dashboard → **Zero Trust** (set up a team name if asked; the free plan covers up to 50 users).
2. **Access → Applications → Add an application → Self-hosted.**
3. Application domain: your Worker's hostname (`banky-pipeline.<your-subdomain>.workers.dev`, or a custom domain if you add one).
4. Add a policy: **Allow**, Include → **Emails** → your email address.
5. Save, then open the application's settings and copy the **Application Audience (AUD) tag**.
6. Your **team domain** is `<team-name>.cloudflareaccess.com` (Zero Trust → Settings → Custom pages shows it).

(Recent dashboards also offer a one-click "Cloudflare Access" toggle under Workers → your Worker → Settings → Domains & Routes. That works too; it shows the AUD tag to copy.)

## 4. Tell the Worker about Access

In `wrangler.jsonc`, set:

```jsonc
"vars": {
  "ACCESS_TEAM_DOMAIN": "<team-name>.cloudflareaccess.com",
  "ACCESS_AUD": "<the AUD tag>",
  "ALLOWED_EMAILS": "you@example.com"
}
```

Then deploy again (`npm run deploy`, or `npm run deploy:embedded`; set the vars in `wrangler.embedded.jsonc` too if you use that).

Visit the URL: Access asks you to log in, and the app loads with your data. The Worker verifies the signed Access token on every API request, so even a request that somehow bypasses the edge is rejected.

Never put `DEV_AUTH_BYPASS` in production. It only works when `ACCESS_AUD` is empty, and `.dev.vars` is not deployed.

## 5. Load your prospects

Open **Import / Export** and import `seed/UK_Lettings_Batch_001.json`.

## Backups and restore

- **Point-in-time restore (built in):** D1 keeps 30 days of history.
  ```bash
  npx wrangler d1 time-travel info banky_pipeline
  npx wrangler d1 time-travel restore banky_pipeline --timestamp=2026-12-09T10:00:00Z
  ```
- **Full dump:** `npm run backup` writes `backups/backup-<date>.sql`.
- **Restore a dump into a fresh database:** create a new D1 database, then
  `npx wrangler d1 execute <new-db-name> --remote --file backups/backup-<date>.sql` and point `wrangler.jsonc` at it.
- **JSON export:** Import / Export → Export all prospects (re-importable).

## Updating the app later

```bash
npm run deploy
```

New migrations in `migrations/` are applied automatically before the new code goes live.

## Email sending (cf-mail)

The app sends approved drafts through the cf-mail Worker (service binding `CFMAIL` in `wrangler.jsonc`), only when you press **Send email**.

```bash
npx wrangler secret put CFMAIL_API_KEY          # the cf-mail API key
npx wrangler secret put CFMAIL_WEBHOOK_SECRET   # optional: instant replies
```

Replies are checked every 10 minutes by a cron trigger. For instant replies, set the mailbox's Reply webhook to `https://<your app>/api/webhooks/cfmail` and store its signing secret as `CFMAIL_WEBHOOK_SECRET`. Settings → Email sending shows the status and has a **Test connection** button.
