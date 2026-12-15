# Cloudflare Workers (SinSubz)

The same code runs on Vercel and on Cloudflare Workers (with static assets). `cf/worker.js` (+ `cf/adapt.js`) runs the `api/*.js`
handlers unchanged, `scripts/build-cf.js` builds the static site into `dist/` and writes `_headers` and `_redirects` from `vercel.json`.
New API files in `api/` must be added to the import list in `cf/worker.js`.

## Set up (once)
1. Cloudflare dashboard -> Workers & Pages -> Create application -> From Git repository -> this repository.
2. Project name `sinsubz`, Build command `node scripts/build-cf.js`, Deploy command `npx wrangler deploy` (wrangler.toml is read from the repo).
3. Settings -> Variables and Secrets: add the variables below (same values as Vercel).
4. Settings -> Domains & Routes: add `sinsubs.site` and `www.sinsubs.site` as Custom domains.
5. GitHub repo -> Settings -> Secrets -> Actions: `CRON_SECRET` (same value as the site), optional `SITE_URL`. The `daily-cron` workflow replaces the two Vercel crons.

## Limits to know
- Free plan: 100,000 Worker requests a day, 10 ms CPU per request, 50 subrequests per request. Static files are free and unlimited.
  Only `/api/*`, `/film/*`, `/tv/*`, `/announcement.json`, `/sitemap-titles.xml` run the Worker (`run_worker_first` in wrangler.toml).
  If the dashboard shows "Exceeded CPU" (error 1102) the Workers Paid plan ($5/month) removes the 10 ms limit.
- `ffmpeg-core.wasm` (31 MB) is over the 25 MB asset limit, so the Worker serves it from jsDelivr.

## Environment variables used by the API
- `ADMIN_KEY`
- `AZURE_TRANSLATOR_ENDPOINT`
- `AZURE_TRANSLATOR_KEY`
- `AZURE_TRANSLATOR_REGION`
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_LLM_MODEL`
- `CRON_SECRET`
- `FIREBASE_API_KEY`
- `GEMINI_API_KEY`
- `GEMINI_API_KEYS`
- `GEMINI_BACKUP_KEY`
- `GEMINI_DAILY_LIMIT`
- `GEMINI_EXTRA_MODELS`
- `GEMINI_KEY_ROTATE`
- `GEMINI_MODELS`
- `GEMINI_SUMMARY_KEY`
- `GITHUB_DISPATCH_TOKEN`
- `GITHUB_REPO`
- `GITHUB_TOKEN`
- `GOOGLE_CSE_ID`
- `GOOGLE_SEARCH_API_KEY`
- `JIMAKU_API_KEY`
- `KEY_MAX_PER_MIN`
- `KEY_TIMEOUT_MS`
- `LIMIT_APPLY_TO_OWNER`
- `LOGIN_EXEMPT_ANDROID`
- `MT_FALLBACK`
- `MT_MODE`
- `NOTIFY_EMAIL`
- `NOTIFY_FROM`
- `OMDB_API_KEY`
- `OPENSUBTITLES_API_KEY`
- `OPENSUBTITLES_PASSWORD`
- `OPENSUBTITLES_USERNAME`
- `OWNER_EMAIL`
- `PAYPAL_CLIENT_ID`
- `PAYPAL_MODE`
- `PAYPAL_PRICE_USD`
- `PAYPAL_SECRET`
- `REQUIRE_LOGIN`
- `RESEND_API_KEY`
- `RUNNER_LAST_HOUR_RESERVE_PCT`
- `RUNNER_RESERVE_PCT`
- `SUBDL_API_KEY`
- `SUBDL_DAILY_LIMIT`
- `SUBDL_USER_KEYS`
- `SUBSOURCE_API_KEY`
- `TG_ADMIN_CHAT`
- `TG_BOT_TOKEN`
- `TG_CHAT_ID`
- `TG_FORCE_CHANNEL`
- `TG_GROUP_ID`
- `TMDB_API_KEY`
- `USER_MAIL_FROM`
- `VAPID_PRIVATE_KEY`
- `VAPID_PUBLIC_KEY`
- `VAPID_SUBJECT`

## A steadier timer than GitHub's schedule (cron-job.org, free)

GitHub's own `schedule:` is often late or skipped. A free outside timer calls the same endpoint on time:

1. cron-job.org -> Create cronjob. Time zone **UTC**.
2. Job 1 (series run): URL `https://sinsubs.site/api/stats?cron=runner`, schedule `20 6 * * *`. Job 2: the same URL at `20 7 * * *`.
   Advanced -> Request method GET, Header `Authorization` = `Bearer <CRON_SECRET>` (the same value as the Cloudflare secret).
3. Job 3 (films run, any time of day): URL `https://sinsubs.site/api/stats?cron=runner&act=startfilms`, once a day, same header.
   Optional job 4 (gap filler): `...&act=startgaps`, twice a week.
4. A good answer is `{"ok":true,"started":true}` (or `"running":true` when a run is already going, which is fine).

`CRON_SECRET` may start only these (`startfilms`, `startgaps`, and the plain call); every other action still needs the admin key.
Timer-started runs keep the normal Gemini quota reserve for visitors. Two timers (GitHub and cron-job.org) are fine together: a second run is not started while one is going.

