# Cloudflare Pages (SinSubz)

The same code runs on Vercel and on Cloudflare Pages. `functions/` (+ `cf/adapt.js`) runs the `api/*.js` handlers unchanged,
`scripts/build-cf.js` builds the static site into `dist/` and writes `_headers`, `_redirects`, `_routes.json` from `vercel.json`.

## Set up (once)
1. Cloudflare dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git -> this repository.
2. Build command: `node scripts/build-cf.js`   Build output directory: `dist`   (no framework)
3. Settings -> Variables and Secrets: add the variables below (same values as Vercel). Settings -> Runtime -> Compatibility flags: `nodejs_compat` (also in wrangler.toml).
4. Custom domain: Pages project -> Custom domains -> `sinsubs.site` (and `www`).
5. GitHub repo -> Settings -> Secrets -> Actions: `CRON_SECRET` (same value as the site), optional `SITE_URL`. The `daily-cron` workflow replaces the two Vercel crons.

## Limits to know
- Free plan: 100,000 Function requests a day, 10 ms CPU per request, 50 subrequests per request. Static files are free and unlimited.
  Only `/api/*`, `/film/*`, `/tv/*`, `/announcement.json`, `/sitemap-titles.xml` run Functions (see `_routes.json`).
  If the dashboard shows "Exceeded CPU" (error 1102) the Workers Paid plan ($5/month) removes the 10 ms limit.
- Pages serves `/page.html` as `/page` (308). Old links still work.
- `ffmpeg-core.wasm` (31 MB) is over the 25 MB file limit, so `functions/vendor/ffmpeg/ffmpeg-core.wasm.js` serves it from jsDelivr.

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
