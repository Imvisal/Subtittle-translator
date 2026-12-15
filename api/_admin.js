/* SinSubz — admin panel data + signed-in user records.

   Served by api/stats.js (so it is NOT a 13th serverless function; Hobby allows 12 and files that
   start with "_" are not counted):

     POST /api/stats?user=1        header "Authorization: Bearer <Firebase ID token>"  { platform? }
                                   -> 204. Records that this Google account used the site
                                      (name, email, photo, first / last seen, platform).
     GET  /api/stats?admin=1       header "x-admin-key: <ADMIN_KEY>"
                                   -> everything admin.html shows (counts, last 14 days, recent
                                      translations, signed-in users)

   Redis keys written here:
     u:info        hash  uidKey -> JSON { n, e, p, f, l, pl }   (name, email, photo, first, last, platform)
     u:tc          hash  uidKey -> number of translations saved while signed in (written by stats.js)
     u:dau:<day>   set   uidKey of every account seen that day (kept 60 days)
     u:rl:<uidKey> a ping is stored at most once per 15 minutes per account
   uidKey = first 24 hex characters of sha256(Firebase uid), the raw uid is never stored. */
"use strict";

const { hasRedis, redis, verifyGoogleUser, clean, sha, overLimit } = require("./_google");

const PING_EVERY_S = 15 * 60;
const MAX_USERS_SHOWN = 300;
const DAYS = 14;

const hits = new Map();
function limited(ip, max) {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter(t => now - t < 60000);
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 2000) {
        for (const [k, v] of hits) { if (!v.some(t => now - t < 60000)) { hits.delete(k); } }
    }
    return list.length > max;
}

function clientIp(req) {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return fwd || (req.socket && req.socket.remoteAddress) || "unknown";
}

function isAdmin(req) {
    const want = process.env.ADMIN_KEY;
    const got = String(req.headers["x-admin-key"] || "");
    if (!want || !got) { return false; }
    const a = sha(want), b = sha(got);
    return a.length === b.length && require("crypto").timingSafeEqual(a, b);
}

// Wrong admin keys are counted per IP in Redis (shared by every server): after 15 wrong keys in 10 minutes that IP gets 429 for the rest
// of the window, so the key cannot be guessed. A correct key is never blocked. Call it first in every public handler that accepts the key.
// Returns true when it already answered (429).
async function adminGate(req, res) {
    if (!req.headers || !req.headers["x-admin-key"] || isAdmin(req)) { return false; }
    if (await overLimit("adminfail", clientIp(req), 15, 600)) {
        res.setHeader("Cache-Control", "no-store");
        res.status(429).json({ error: "Too many wrong keys. Try again in 10 minutes." });
        return true;
    }
    return false;
}

// day in Sri Lanka time (UTC+5:30), "YYYY-MM-DD"
function dayKey(offsetDays) {
    return new Date(Date.now() + 5.5 * 3600e3 - (offsetDays || 0) * 86400e3).toISOString().slice(0, 10);
}

const uidKeyOf = uid => sha(uid).toString("hex").slice(0, 24);

function pairs(flat) {
    const out = {};
    if (Array.isArray(flat)) { for (let i = 0; i + 1 < flat.length; i += 2) { out[flat[i]] = flat[i + 1]; } }
    return out;
}

function parse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

// ---------------------------------------------------------------- user ping
async function ping(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!hasRedis()) { return res.status(204).end(); }
    if (limited(clientIp(req), 20)) { return res.status(429).json({ error: "Too many requests" }); }

    try {
        const who = await verifyGoogleUser(req).catch(() => null);
        if (!who) { return res.status(401).json({ error: "Please sign in with Google first." }); }

        const key = uidKeyOf(who.uid);
        const today = dayKey(0);
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const platform = ["web", "android", "windows"].includes(body.platform) ? body.platform : "web";

        // seen today (cheap, every call)
        await redis([["SADD", "u:dau:" + today, key], ["EXPIRE", "u:dau:" + today, 60 * 86400]]);

        // the profile is only rewritten every 15 minutes
        const [fresh] = await redis([["SET", "u:rl:" + key, "1", "NX", "EX", PING_EVERY_S]]);
        if (fresh !== "OK") { return res.status(204).end(); }

        const [oldRaw] = await redis([["HGET", "u:info", key]]);
        const old = parse(oldRaw) || {};
        const now = Date.now();
        const rec = {
            n: clean(who.name, 60) || old.n || "",
            e: clean(who.email, 120),
            p: /^https:\/\//i.test(who.photo || "") ? String(who.photo).slice(0, 300) : (old.p || ""),
            f: old.f || now,
            l: now,
            pl: platform,
            pv: who.prov || old.pv || ""
        };
        await redis([["HSET", "u:info", key, JSON.stringify(rec)]]);
        return res.status(204).end();
    } catch (e) {
        return res.status(204).end();      // never break the page for a counter
    }
}

// ---------------------------------------------------------------- admin overview
async function overview(req, res) {
    res.setHeader("Cache-Control", "no-store");

    if (!process.env.ADMIN_KEY) { return res.status(503).json({ error: "ADMIN_KEY is not set in Vercel" }); }
    if (limited("a:" + clientIp(req), 30)) { return res.status(429).json({ error: "Too many tries. Wait a minute." }); }
    if (!isAdmin(req)) { return res.status(401).json({ error: "Wrong admin key" }); }
    if (!hasRedis()) { return res.status(200).json({ enabled: false }); }

    try {
        const days = [];
        for (let i = 0; i < DAYS; i++) { days.push(dayKey(i)); }

        const cmds = [
            ["GET", "stats:translated"],          // 0
            ["SCARD", "stats:movies"],            // 1
            ["SCARD", "stats:series"],            // 2
            ["SCARD", "stats:episodes"],          // 3
            ["GET", "stats:synced"],              // 4
            ["GET", "stats:merged"],              // 5
            ["HLEN", "u:info"],                   // 6
            ["LLEN", "cm:ids"],                   // 7
            ["LLEN", "contact:msgs"],             // 8
            ["LRANGE", "stats:recent", 0, 39],    // 9
            ["HGETALL", "u:info"],                // 10
            ["HGETALL", "u:tc"]                   // 11
        ];
        days.forEach(d => { cmds.push(["HGETALL", "stats:d:" + d], ["SCARD", "u:dau:" + d]); });

        // extra panels (indexes continue after the per-day pairs)
        const X = 12 + DAYS * 2;
        cmds.push(
            ["LRANGE", "contact:msgs", 0, 99],                 // X     newest contact messages
            ["GET", "admin:inbox_seen"],                       // X+1   when the inbox was last opened
            ["LRANGE", "cm:ids", 0, 7],                        // X+2   newest comment ids
            ["SMEMBERS", "u:blocked"],                         // X+3   blocked accounts
            ["ZREVRANGE", "stats:top", 0, 9, "WITHSCORES"]     // X+4   most translated titles (all time)
        );
        for (let i = 0; i < 7; i++) { cmds.push(["ZREVRANGE", "stats:top:" + days[i], 0, 29, "WITHSCORES"]); }   // X+5..X+11
        days.forEach(d => { cmds.push(["HGETALL", "h:d:" + d]); });                                              // X+12..X+25
        for (let i = 0; i < 7; i++) { cmds.push(["HGETALL", "h:k:" + days[i]]); }                                // X+26..X+32
        cmds.push(["GET", "prem:cfg"], ["HGETALL", "prem:req"]);
        const PLI = cmds.length - 2;
        cmds.push(["HGETALL", "u:prem"]);                                                                        // premium accounts
        const PRI = cmds.length - 1;
        cmds.push(["GET", "an:cur"]);                                                                            // current announcement
        const ANI = cmds.length - 1;
        cmds.push(["GET", "maint:cur"]);                                                                         // maintenance mode
        const MTI = cmds.length - 1;
        cmds.push(["HGETALL", "q:" + pacificDay()]);                                                             // Gemini requests used today (Pacific day)
        const QI = cmds.length - 1;

        const r = await redis(cmds);

        // saved library titles (SCAN; a few rounds is plenty)
        let cursor = "0", libTitles = 0;
        for (let i = 0; i < 6; i++) {
            const [scan] = await redis([["SCAN", cursor, "MATCH", "lib:t:*", "COUNT", 1000]]);
            if (!Array.isArray(scan)) { break; }
            cursor = String(scan[0]);
            libTitles += (scan[1] || []).length;
            if (cursor === "0") { break; }
        }

        const info = pairs(r[10]);
        const tc = pairs(r[11]);
        const blocked = new Set(Array.isArray(r[X + 3]) ? r[X + 3] : []);
        const prem = pairs(r[PRI]);
        const users = Object.keys(info).map(k => {
            const u = parse(info[k]) || {};
            return { id: k.slice(0, 8), k: k, blocked: blocked.has(k), name: u.n || "", email: u.e || "", photo: u.p || "", first: u.f || 0, last: u.l || 0, platform: u.pl || "web", prov: u.pv || "", translated: Number(tc[k]) || 0, premium: Number(prem[k]) > Date.now() ? Number(prem[k]) : 0 };
        }).sort((a, b) => b.last - a.last);

        const platforms = { web: 0, android: 0, windows: 0 };
        users.forEach(u => { platforms[u.platform] = (platforms[u.platform] || 0) + 1; });
        const startOf = d => Date.parse(d + "T00:00:00+05:30");

        const daily = days.map((d, i) => {
            const h = pairs(r[12 + i * 2]);
            const from = startOf(d), to = from + 86400e3;
            return {
                day: d,
                translated: Number(h.translated) || 0,
                synced: Number(h.synced) || 0,
                users: Number(r[13 + i * 2]) || 0,
                newUsers: users.filter(u => u.first >= from && u.first < to).length,
                libHit: Number(h.libhit) || 0,
                phrHit: Number(h.phrhit) || 0,
                libMiss: Number(h.libmiss) || 0
            };
        }).reverse();

        // most translated titles
        const zpairs = flat => {
            const out = [];
            if (Array.isArray(flat)) { for (let i = 0; i + 1 < flat.length; i += 2) { out.push([String(flat[i]), Number(flat[i + 1]) || 0]); } }
            return out;
        };
        const weekMap = new Map();
        for (let i = 0; i < 7; i++) { zpairs(r[X + 5 + i]).forEach(([n, c]) => weekMap.set(n, (weekMap.get(n) || 0) + c)); }
        const topWeek = [...weekMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, c]) => ({ n, c }));
        const topAll = zpairs(r[X + 4]).map(([n, c]) => ({ n, c }));

        // errors + API key health (counters written by api/translate.js)
        const healthDaily = days.map((d, i) => {
            const h = pairs(r[X + 12 + i]);
            return { day: d, ok: Number(h.ok) || 0, json: Number(h.json) || 0, quota: Number(h.quota) || 0, busy: Number(h.busy) || 0, other: Number(h.other) || 0, salvaged: Number(h.salvaged) || 0, runner: Number(h.runner) || 0 };
        }).reverse();
        const keyMap = {};
        for (let i = 0; i < 7; i++) {
            const h = pairs(r[X + 26 + i]);
            Object.keys(h).forEach(f => {
                const [n, kind] = f.split(":");
                keyMap[n] = keyMap[n] || { n: Number(n), ok: 0, q429: 0, bad: 0, err: 0, today: 0 };
                const v = Number(h[f]) || 0;
                if (kind === "ok") { keyMap[n].ok += v; if (i === 0) { keyMap[n].today += v; } }
                else if (kind === "429") { keyMap[n].q429 += v; }
                else if (kind === "bad") { keyMap[n].bad += v; }
                else { keyMap[n].err += v; }
            });
        }
        const keyHealth = Object.values(keyMap).sort((a, b) => a.n - b.n);

        // inbox + comments
        const seen = Number(r[X + 1]) || 0;
        const msgs = (r[X] || []).map(parse).filter(Boolean);
        const unread = msgs.filter(m => Date.parse(m.t) > seen).length;
        // Premium members' messages first (support priority), then the newest
        const recentMessages = msgs.slice(0, 30)
            .map(m => ({ id: m.id, t: m.t, name: m.name || "", email: m.email || "", text: String(m.message || "").slice(0, 160), unread: Date.parse(m.t) > seen, prem: !!m.prem }))
            .sort((a, b) => (b.prem - a.prem) || (Date.parse(b.t) - Date.parse(a.t)))
            .slice(0, 5);
        const cids = Array.isArray(r[X + 2]) ? r[X + 2] : [];
        let recentComments = [];
        if (cids.length) {
            const [raws] = await redis([["MGET", ...cids.map(id => "cm:c:" + id)]]);
            recentComments = (raws || []).map(parse).filter(Boolean).map(c => ({ id: c.id, t: c.t, name: c.name || "", text: String(c.text || "").slice(0, 160), film: c.film || "" }));
        }

        const today = daily[daily.length - 1];
        const startOfToday = Date.parse(dayKey(0) + "T00:00:00+05:30");

        return res.status(200).json({
            announcement: parse(r[ANI]),
            maintenance: parse(r[MTI]),
            plan: (function () {
                const reqs = Object.values(pairs(r[PLI + 1])).map(parse).filter(Boolean).sort((a, b) => b.t - a.t).slice(0, 30);
                return { config: parse(r[PLI]) || { price: "", bank: "", enabled: false }, requests: reqs, pending: reqs.filter(x => x.status === "pending").length };
            })(),
            quota: (function () {
                const used = pairs(r[QI]);
                const limit = Math.max(1, Number(process.env.GEMINI_DAILY_LIMIT) || 1000);
                const n = Math.max(geminiKeys().length, 1);
                const list = [], labels = geminiKeyLabels();
                for (let i = 1; i <= n; i++) {
                    const u = Number(used[String(i)]) || 0, dead = Number(used[i + ":x"]) > 0;
                    const lb = labels[i - 1] || {};
                    list.push({ n: i, name: lb.name || "", premium: !!lb.premium, used: u, exhausted: dead, left: dead ? 0 : Math.max(0, Math.round((1 - u / limit) * 100)) });
                }
                return { limit: limit, resetAt: pacificResetAt(), keys: list };
            })(),
            enabled: true,
            totals: {
                translated: Number(r[0]) || 0,
                movies: Number(r[1]) || 0,
                series: Number(r[2]) || 0,
                episodes: Number(r[3]) || 0,
                synced: Number(r[4]) || 0,
                merged: Number(r[5]) || 0,
                users: Number(r[6]) || 0,
                comments: Number(r[7]) || 0,
                messages: Number(r[8]) || 0,
                libraryTitles: libTitles
            },
            today: { translated: today.translated, activeUsers: today.users, newUsers: users.filter(u => u.first >= startOfToday).length },
            daily: daily,
            recent: (r[9] || []).map(parse).filter(Boolean),
            users: users.slice(0, MAX_USERS_SHOWN),
            usersShown: Math.min(users.length, MAX_USERS_SHOWN),
            platforms: platforms,
            top: { week: topWeek, all: topAll },
            health: { daily: healthDaily, keys: keyHealth },
            inbox: { total: msgs.length, unread: unread, recent: recentMessages },
            comments: recentComments
        });
    } catch (e) {
        return res.status(200).json({ enabled: false, error: String((e && e.message) || e).slice(0, 80) });
    }
}

// ---------------------------------------------------------------- admin: health check
// Same order/dedupe as geminiKeys(), but with the env-var name of each key (shown in the admin panel).
function geminiKeyLabels() {
    const raw = [];
    if (process.env.GEMINI_API_KEYS) { process.env.GEMINI_API_KEYS.split(",").forEach((k, i) => raw.push(["GEMINI_API_KEYS #" + (i + 1), k])); }
    raw.push(["GEMINI_API_KEY", process.env.GEMINI_API_KEY]);
    for (let i = 2; i <= 30; i++) { raw.push(["GEMINI_API_KEY_" + i, process.env["GEMINI_API_KEY_" + i]]); }
    raw.push(["GEMINI_BACKUP_KEY", process.env.GEMINI_BACKUP_KEY]);
    for (let i = 2; i <= 10; i++) { raw.push(["GEMINI_BACKUP_KEY_" + i, process.env["GEMINI_BACKUP_KEY_" + i]]); }
    const seen = new Set(), out = [];
    raw.forEach(([name, k]) => { k = (k || "").trim(); if (k && !seen.has(k)) { seen.add(k); out.push({ name: name, premium: /^GEMINI_BACKUP_KEY/.test(name) }); } });
    return out;
}

function geminiKeys() {
    const list = [];
    if (process.env.GEMINI_API_KEYS) { list.push(...process.env.GEMINI_API_KEYS.split(",")); }
    list.push(process.env.GEMINI_API_KEY);
    for (let i = 2; i <= 30; i++) { list.push(process.env["GEMINI_API_KEY_" + i]); }
    list.push(process.env.GEMINI_BACKUP_KEY);                       // Premium-only keys (same order as api/translate.js)
    for (let i = 2; i <= 10; i++) { list.push(process.env["GEMINI_BACKUP_KEY_" + i]); }
    return [...new Set(list.map(k => (k || "").trim()).filter(Boolean))];
}

async function probe(name, run) {
    const t0 = Date.now();
    try {
        const note = await run();
        return { name: name, ok: true, ms: Date.now() - t0, note: note || "OK" };
    } catch (e) {
        return { name: name, ok: false, ms: Date.now() - t0, note: String((e && e.message) || e).slice(0, 80) };
    }
}

async function health(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!process.env.ADMIN_KEY) { return res.status(503).json({ error: "ADMIN_KEY is not set in Vercel" }); }
    if (limited("h:" + clientIp(req), 6)) { return res.status(429).json({ error: "Too many tries. Wait a minute." }); }
    if (!isAdmin(req)) { return res.status(401).json({ error: "Wrong admin key" }); }

    const get = (url, init) => fetch(url, Object.assign({ signal: AbortSignal.timeout(7000) }, init || {}));
    const checks = [];

    const keyNames = geminiKeyLabels();
    geminiKeys().forEach((key, i) => {
        checks.push(probe("Gemini key #" + (i + 1), async () => {
            const r = await get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": key } });
            // which Vercel variable + the last 4 characters, so the broken key is easy to find in Vercel / AI Studio
            const who = (keyNames[i] ? keyNames[i].name : "key") + " …" + key.slice(-4);
            if (!r.ok) { throw new Error("HTTP " + r.status + " " + who); }
            return who + (keyNames[i] && keyNames[i].premium ? " (Premium only)" : "");
        }));
    });
    if (!geminiKeys().length) { checks.push(Promise.resolve({ name: "Gemini keys", ok: false, ms: 0, note: "none set" })); }

    checks.push(probe("TMDB", async () => {
        const k = process.env.TMDB_API_KEY;
        if (!k) { throw new Error("TMDB_API_KEY not set"); }
        const tok = k.length > 40;
        const r = await get("https://api.themoviedb.org/3/configuration" + (tok ? "" : "?api_key=" + encodeURIComponent(k)), tok ? { headers: { Authorization: "Bearer " + k } } : {});
        if (!r.ok) { throw new Error("HTTP " + r.status); }
    }));
    checks.push(probe("OMDb", async () => {
        const k = process.env.OMDB_API_KEY;
        if (!k) { throw new Error("OMDB_API_KEY not set"); }
        const r = await get("https://www.omdbapi.com/?apikey=" + encodeURIComponent(k) + "&i=tt0111161");
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.Response === "False") { throw new Error(String(d.Error || "HTTP " + r.status)); }
    }));
    checks.push(probe("SubDL", async () => {
        const k = process.env.SUBDL_API_KEY;
        if (!k) { throw new Error("SUBDL_API_KEY not set"); }
        const r = await get("https://api.subdl.com/api/v1/subtitles?api_key=" + encodeURIComponent(k) + "&imdb_id=tt0111161&type=movie&languages=EN");
        if (!r.ok) { throw new Error("HTTP " + r.status); }
    }));
    checks.push(probe("Redis database", async () => {
        const [pong] = await redis([["PING"]]);
        if (pong !== "PONG") { throw new Error("no answer"); }
    }));

    return res.status(200).json({ checked: Date.now(), results: await Promise.all(checks) });
}

// Gemini's daily quota resets at midnight in California (Pacific time), not at midnight in Sri Lanka.
function pacificParts(ms) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(new Date(ms));
    const g = t => parts.find(p => p.type === t).value;
    return { day: g("year") + "-" + g("month") + "-" + g("day"), secs: (Number(g("hour")) % 24) * 3600 + Number(g("minute")) * 60 + Number(g("second")) };
}
function pacificDay() { return pacificParts(Date.now()).day; }
function pacificResetAt() { return Date.now() + (86400 - pacificParts(Date.now()).secs) * 1000; }

// ---------------------------------------------------------------- login required to translate
// Verified Google user for this request (cached 5 min per token so a film's ~35 chunks do not ask Google 35 times).
const authCache = new Map();
async function authUser(req) {
    const h = String((req.headers && req.headers.authorization) || "");
    if (!/^Bearer\s+/i.test(h)) { return null; }
    const ck = sha(h).toString("hex").slice(0, 32);
    const hit = authCache.get(ck);
    if (hit && hit.exp > Date.now()) { return hit.who; }
    const who = await verifyGoogleUser(req).catch(() => null);
    if (who) {
        authCache.set(ck, { who: who, exp: Date.now() + 5 * 60 * 1000 });
        if (authCache.size > 2000) { for (const [k, v] of authCache) { if (v.exp < Date.now()) { authCache.delete(k); } } }
    }
    return who;
}

// The Windows app has no Google sign-in yet, so it is let through (the per-IP daily limit still applies to it).
function loginRequired(who, req) {
    if (who) { return false; }
    if (String(process.env.REQUIRE_LOGIN || "1") === "0") { return false; }
    const ua = String((req.headers && req.headers["user-agent"]) || "");
    // The Windows app sends its API calls from the Electron main process, whose Node fetch identifies itself as just "node"
    // (older builds) or as SinSubzDesktop/... Electron/... (new builds): both are let through until it has a sign-in.
    if (/Electron\//.test(ua) || /SinSubzDesktop/.test(ua) || /^(node|undici)\b/i.test(ua)) { return false; }
    // Android apps older than 1.1.31 cannot send a Google token yet: let them through until the new app is out.
    // Set LOGIN_EXEMPT_ANDROID=0 in Vercel when people have updated.
    if (String(process.env.LOGIN_EXEMPT_ANDROID || "1") !== "0" && /;\s*wv\)/.test(ua)) { return false; }
    return true;
}

// ---------------------------------------------------------------- premium
// Hash u:prem: uidKey -> expiry time in ms. The owner gives premium from the admin panel (days from today,
// or added to the time still left). Premium accounts get higher daily limits and no ads in the Android app.
const premCache = new Map();            // uidKey -> { until, exp }
async function premiumUntil(uidKey) {
    try {
        const hit = premCache.get(uidKey);
        if (hit && hit.exp > Date.now()) { return hit.until; }
        const [v] = await redis([["HGET", "u:prem", uidKey]]);
        const until = Number(v) || 0;
        premCache.set(uidKey, { until: until, exp: Date.now() + 60 * 1000 });
        if (premCache.size > 3000) { for (const [k, e] of premCache) { if (e.exp < Date.now()) { premCache.delete(k); } } }
        return until;
    } catch (e) { return 0; }
}
function envNum(name, dflt) {
    const v = process.env[name];
    return v != null && v !== "" && !isNaN(Number(v)) ? Number(v) : dflt;
}

// ---------------------------------------------------------------- e-mail to a customer (Resend)
// Env: RESEND_API_KEY and USER_MAIL_FROM, e.g. "SinSubz <no-reply@sinsubs.site>". Resend only delivers to people other than
// the account owner after the sending domain is verified (Resend dashboard > Domains). Without it this quietly does nothing.
async function mailUser(to, subject, text) {
    try {
        const key = String(process.env.RESEND_API_KEY || "").trim();
        const from = String(process.env.USER_MAIL_FROM || "").trim();
        mailUser.why = "";
        if (!key) { mailUser.why = "RESEND_API_KEY is not set on the server (add it in Vercel, then redeploy)."; return false; }
        if (!from) { mailUser.why = "USER_MAIL_FROM is not set on the server (add it in Vercel, then redeploy)."; return false; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to || ""))) { mailUser.why = "This request has no valid e-mail address."; return false; }
        const ctl = new AbortController();
        const timer = setTimeout(function () { ctl.abort(); }, 4000);
        const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
            body: JSON.stringify({ from: from, to: [to], subject: subject, text: text }),
            signal: ctl.signal
        });
        clearTimeout(timer);
        if (!r.ok) {
            console.warn("mailUser: Resend answered " + r.status);
            let msg = ""; try { const j = await r.json(); msg = String(j && (j.message || j.error) || ""); } catch (e) { /* ignore */ }
            mailUser.why = "Resend answered " + r.status + (msg ? ": " + msg.slice(0, 220) : "");
        }
        return r.ok;
    } catch (e) {
        console.warn("mailUser failed: " + (e && e.name));
        mailUser.why = "Could not reach Resend (" + (e && e.name) + ").";
        return false;
    }
}

function mailPremium(rq) {
    const day = new Date(rq.until).toISOString().slice(0, 10);
    return mailUser(rq.email, "Your SinSubz Premium is active",
        "Hi" + (rq.name ? " " + rq.name : "") + ",\n\nThank you! Your payment was confirmed and your SinSubz Premium is now active until " + day + ".\n" +
        "More translations a day, priority when the AI is busy, whole-season .zip downloads, and your title requests go first. Just sign in on https://sinsubs.site with the same account.\n\n" +
        "If anything looks wrong, use the Contact page on the site.\n\nSinSubz");
}

// ---------------------------------------------------------------- e-mail to the owner (Resend, plain HTTPS: no extra package)
// Env: RESEND_API_KEY  (resend.com, free).  NOTIFY_EMAIL (default = owner e-mail; with Resend's free
// onboarding sender this must be the e-mail the Resend account was made with).  Never throws, never blocks long.
async function notifyOwner(subject, text) {
    try {
        const key = String(process.env.RESEND_API_KEY || "").trim();
        if (!key) { return false; }
        const to = String(process.env.NOTIFY_EMAIL || process.env.OWNER_EMAIL || "visaludyogi2002@gmail.com").trim();
        const ctl = new AbortController();
        const timer = setTimeout(function () { ctl.abort(); }, 4000);
        const r = await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
            body: JSON.stringify({ from: String(process.env.NOTIFY_FROM || "SinSubz <onboarding@resend.dev>"), to: [to], subject: subject, text: text }),
            signal: ctl.signal
        });
        clearTimeout(timer);
        if (!r.ok) { console.warn("notifyOwner: Resend answered " + r.status); }
        else { try { await require("./_daily.js").bumpMail(subject); } catch (e) { /* the daily summary counts the mails */ } }
        return r.ok;
    } catch (e) {
        console.warn("notifyOwner failed: " + (e && e.name));
        return false;
    }
}

// ---------------------------------------------------------------- Premium purchase by bank transfer
// prem:cfg        JSON { price, bank, enabled }   (set in the admin panel, the bank text is shown to everyone)
// prem:req        hash id -> JSON request (no photo)   prem:slip:<id>  slip photo as a data URL (kept 90 days, deleted when handled)
// prem:rl:<key>   at most 3 requests a day per account.  Approving adds 30 days to u:prem (same as "Give premium").
function cleanPlanCfg(c) {
    c = c && typeof c === "object" ? c : {};
    return {
        price: clean(c.price, 40),
        holder: clean(c.holder, 80), bankName: clean(c.bankName, 80), branch: clean(c.branch, 80), account: clean(c.account, 40),
        bank: String(c.bank || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, 600).trim(),
        cryptoNets: (Array.isArray(c.cryptoNets) ? c.cryptoNets : []).slice(0, 6).map(n => ({
            net: clean(n && n.net, 40), addr: clean(n && n.addr, 140).replace(/\s+/g, ""), amount: clean(n && n.amount, 40)
        })).filter(n => n.net && (n.addr || /binance\s*pay/i.test(n.net))),
        cryptoNote: String(c.cryptoNote || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, 400).trim(),
        enabled: c.enabled !== false
    };
}

// the wallets the owner saved: [{net, addr, amount}] (older saves had one cryptoNet / cryptoAddr / cryptoAmount)
function cryptoNetsOf(cfg) {
    if (cfg && Array.isArray(cfg.cryptoNets) && cfg.cryptoNets.length) { return cfg.cryptoNets; }
    return cfg && cfg.cryptoAddr ? [{ net: cfg.cryptoNet || "USDT TRC20", addr: cfg.cryptoAddr, amount: cfg.cryptoAmount || "" }] : [];
}

// GET /api/stats?plan=1 -> price, bank details and the signed-in user's own request / premium status
async function planPublic(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!hasRedis()) { return res.status(200).json({ enabled: false }); }
    try {
        const who = await authUser(req);
        const key = who ? uidKeyOf(who.uid) : "";
        const cmds = [["GET", "prem:cfg"]];
        if (key) { cmds.push(["HGET", "u:prem", key], ["HGETALL", "prem:req"]); }
        const r = await redis(cmds);
        const cfg = Object.assign({ price: "", bank: "", enabled: false }, parse(r[0]) || {});
        const out = {
            bankOn: !!(cfg.enabled && (cfg.bank || cfg.account)), paypal: ppOn(), usd: ppOn() ? ppPrice() : "", plans: ppPlans(),
            cryptoOn: !!(cfg.enabled && cryptoNetsOf(cfg).length), cryptoNets: cryptoNetsOf(cfg), cryptoNote: cfg.cryptoNote || "",
            enabled: !!((cfg.enabled && (cfg.bank || cfg.account || cryptoNetsOf(cfg).length)) || ppOn()), price: cfg.price, bank: cfg.bank || "",
            holder: cfg.holder || "", bankName: cfg.bankName || "", branch: cfg.branch || "", account: cfg.account || "", days: 30,
            movies: envNum("PREMIUM_MOVIES_PER_DAY", 10), episodes: envNum("PREMIUM_EPISODES_PER_DAY", 30),
            freeMovies: envNum("LIMIT_MOVIES_PER_DAY", 2), freeEpisodes: envNum("LIMIT_EPISODES_PER_DAY", 5),
            signedIn: !!who
        };
        if (who) {
            const until = Number(r[1]) || 0;
            out.until = until > Date.now() ? until : 0;
            const mine = Object.values(pairs(r[2])).map(parse).filter(x => x && x.uk === key).sort((a, b) => b.t - a.t)[0];
            out.request = mine ? { t: mine.t, status: mine.status, ref: mine.ref, method: mine.method || "", net: mine.net || "" } : null;
        }
        return res.status(200).json(out);
    } catch (e) {
        return res.status(200).json({ enabled: false });
    }
}

// POST /api/stats?plan=1  { ref, slip: "data:image/jpeg;base64,..." }
async function planSubmit(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!hasRedis()) { return res.status(503).json({ error: "Not available right now." }); }
    if (limited("p:" + clientIp(req), 10)) { return res.status(429).json({ error: "Too many requests. Wait a minute." }); }
    try {
        const who = await authUser(req);
        if (!who) { return res.status(401).json({ error: "Please sign in with Google first." }); }
        const key = uidKeyOf(who.uid);
        const b = req.body && typeof req.body === "object" ? req.body : {};
        if (b.paypal === "create") { return await paypalCreate(res, who, key, b); }
        if (b.paypal === "capture") { return await paypalCapture(res, who, key, b); }
        const isCrypto = b.method === "crypto";
        let ref = isCrypto ? clean(b.ref, 120).replace(/\s+/g, "") : clean(b.ref, 80);
        const slip = String(b.slip || "");
        let netName = "";
        if (isCrypto) {
            // a TxID, a screenshot of the payment, or both (at least one)
            if (ref && !/^[A-Za-z0-9:_-]{16,120}$/.test(ref)) { return res.status(400).json({ error: "That transaction ID does not look right. Paste the full TxID (hash) or send a screenshot." }); }
            if (!ref && !slip) { return res.status(400).json({ error: "Paste the transaction ID (TxID) or add a screenshot of the payment." }); }
            if (!ref) { ref = "(screenshot)"; }
            const [cfgRaw] = await redis([["GET", "prem:cfg"]]);
            const nets = cryptoNetsOf(parse(cfgRaw) || {});
            const pick = nets.find(n => n.net === String(b.net || "")) || nets[0];
            if (!pick) { return res.status(400).json({ error: "Crypto payment is not available right now." }); }
            netName = pick.net;
            if (slip && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(slip) || slip.length > 700000)) {
                return res.status(400).json({ error: "Upload the screenshot as a JPG or PNG (a small file)." });
            }
        } else {
            if (ref.length < 3) { return res.status(400).json({ error: "Write the transfer reference or the name on the transfer." }); }
            if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(slip) || slip.length > 700000) {
                return res.status(400).json({ error: "Upload a photo of the slip (JPG or PNG, a small file)." });
            }
        }
        const [all] = await redis([["HGETALL", "prem:req"]]);
        if (Object.values(pairs(all)).map(parse).some(x => x && x.uk === key && x.status === "pending")) {
            return res.status(409).json({ error: "You already have a request waiting for approval." });
        }
        if (isCrypto && ref !== "(screenshot)" && Object.values(pairs(all)).map(parse).some(x => x && x.method === "crypto" && String(x.ref).toLowerCase() === ref.toLowerCase())) {
            return res.status(409).json({ error: "This transaction ID was already sent." });
        }
        const [n] = await redis([["INCR", "prem:rl:" + key], ["EXPIRE", "prem:rl:" + key, 86400]]);
        if (Number(n) > 3) { return res.status(429).json({ error: "Too many requests today. Try again tomorrow." }); }
        const id = require("crypto").randomBytes(6).toString("hex");
        const planPick = ppPlan(String(b.plan || "m1")) || ppPlans()[0];
        const rec = { id: id, uk: key, name: clean(who.name, 60), email: clean(who.email, 120), ref: ref, t: Date.now(), status: "pending", plan: planPick.id, days: planPick.days, usd: planPick.usd };
        if (isCrypto) { rec.method = "crypto"; rec.net = netName; }
        await redis([].concat(slip ? [["SET", "prem:slip:" + id, slip, "EX", 90 * 86400]] : [], [["HSET", "prem:req", id, JSON.stringify(rec)]]));
        await logActivity("premium", "Premium request: " + (rec.name || rec.email));
        await notifyOwner(
            "SinSubz: new Premium request from " + (rec.name || rec.email),
            (isCrypto ? "A new CRYPTO Premium request is waiting. Check the transaction on the blockchain explorer (amount, address, network).\n\nName: " : "A new Premium request is waiting.\n\nName: ") + rec.name + "\nEmail: " + rec.email + (isCrypto ? "\nNetwork: " + netName + "\nTxID: " : "\nReference: ") + rec.ref +
            "\nPlan: " + planPick.label + " (USD " + planPick.usd + ", " + planPick.days + " days)\nTime: " + new Date(rec.t).toISOString() + "\n\nCheck your bank, then approve or reject it here:\nhttps://sinsubs.site/admin.html (Premium tab)\n"
        );
        try {
            const h = x => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            await require("./_daily.js").tell("👑 <b>New Premium request</b>\n" +
                "💳 Method: <b>" + (isCrypto ? "Crypto" + (netName ? " (" + h(netName) + ")" : "") : "Bank transfer") + "</b>\n" +
                "👤 " + h(rec.name || rec.email) + (rec.name && rec.email ? " · " + h(rec.email) : "") + "\n" +
                "📦 " + h(planPick.label) + " · USD " + h(planPick.usd) + " · " + h(planPick.days) + " days\n" +
                "🧾 Ref: " + h(ref) + "\n\n" + (isCrypto ? "Check the transaction on the explorer, then approve:" : "Check your bank, then approve:") + "\nhttps://sinsubs.site/admin");
        } catch (e) { /* the Telegram note is only a bonus */ }
        return res.status(200).json({ ok: true });
    } catch (e) {
        return res.status(500).json({ error: "Could not send. Try again." });
    }
}

// ---------------------------------------------------------------- Premium purchase with PayPal (Orders v2, redirect flow: no PayPal script on our pages)
// Env: PAYPAL_CLIENT_ID, PAYPAL_SECRET, PAYPAL_PRICE_USD (e.g. 3.00), PAYPAL_MODE ("sandbox" to test; anything else = live).
// create  -> order + the PayPal page address; the buyer pays there (PayPal account or, where offered, a card), PayPal sends him back to /premium.html?token=<order>
// capture -> we take the money, check it, and switch Premium on for the account that started the order (once per order).
// Plans (USD). A price can be changed without code: PAYPAL_PRICE_M1 / PAYPAL_PRICE_M3 / PAYPAL_PRICE_Y1 in the Worker variables.
const PP_PLANS = [
    { id: "m1", days: 30, usd: "2.00", label: "1 month" },
    { id: "m3", days: 90, usd: "5.00", label: "3 months" },
    { id: "y1", days: 365, usd: "20.99", label: "12 months" }
];
function ppPlans() { return PP_PLANS.map(function (p) { const e = Number(process.env["PAYPAL_PRICE_" + p.id.toUpperCase()]); return { id: p.id, days: p.days, label: p.label, usd: e > 0 && e < 1000 ? e.toFixed(2) : p.usd }; }); }
function ppPlan(id) { return ppPlans().find(function (p) { return p.id === id; }) || null; }
function ppOn() { return !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_SECRET); }
function ppPrice() { return ppPlans()[0].usd; }
function ppBase() { return String(process.env.PAYPAL_MODE || "").toLowerCase() === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com"; }
async function ppCall(path, method, body, token, reqId) {
    const ctl = new AbortController();
    const timer = setTimeout(function () { ctl.abort(); }, 9000);
    try {
        const h = token ? { "Authorization": "Bearer " + token, "Content-Type": "application/json" }
            : { "Authorization": "Basic " + Buffer.from(process.env.PAYPAL_CLIENT_ID + ":" + process.env.PAYPAL_SECRET).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" };
        if (reqId) { h["PayPal-Request-Id"] = reqId; }
        const r = await fetch(ppBase() + path, { method: method, headers: h, body: body, signal: ctl.signal });
        const j = await r.json().catch(function () { return {}; });
        return { ok: r.ok, status: r.status, json: j };
    } finally { clearTimeout(timer); }
}
async function ppToken() {
    const r = await ppCall("/v1/oauth2/token", "POST", "grant_type=client_credentials");
    return r.ok && r.json.access_token ? r.json.access_token : "";
}
async function paypalCreate(res, who, key, b) {
    if (!ppOn()) { return res.status(503).json({ error: "PayPal is not set up yet." }); }
    const plan = ppPlan(String((b && b.plan) || "m1"));
    if (!plan) { return res.status(400).json({ error: "Unknown plan." }); }
    try {
        const tk = await ppToken();
        if (!tk) { return res.status(502).json({ error: "PayPal is not reachable right now. Try again in a minute." }); }
        const order = {
            intent: "CAPTURE",
            purchase_units: [{ custom_id: key, description: "SinSubz Premium (" + plan.label + ")", amount: { currency_code: "USD", value: plan.usd } }],
            payment_source: { paypal: { experience_context: {
                brand_name: "SinSubz", user_action: "PAY_NOW", shipping_preference: "NO_SHIPPING", landing_page: "GUEST_CHECKOUT",
                return_url: "https://sinsubs.site/premium.html?pp=return", cancel_url: "https://sinsubs.site/premium.html?pp=cancel"
            } } }
        };
        const r = await ppCall("/v2/checkout/orders", "POST", JSON.stringify(order), tk, require("crypto").randomBytes(12).toString("hex"));
        const link = ((r.json.links || []).find(function (l) { return l.rel === "payer-action" || l.rel === "approve"; }) || {}).href || "";
        if (!r.ok || !r.json.id || !/^https:\/\/www\.(sandbox\.)?paypal\.com\//.test(link)) { return res.status(502).json({ error: "Could not start the PayPal payment. Try again." }); }
        await redis([["SET", "pp:o:" + r.json.id, key, "EX", 3 * 86400], ["SET", "pp:p:" + r.json.id, plan.id, "EX", 3 * 86400]]);
        return res.status(200).json({ ok: true, url: link });
    } catch (e) {
        return res.status(502).json({ error: "PayPal is not reachable right now. Try again in a minute." });
    }
}
async function paypalCapture(res, who, key, b) {
    if (!ppOn()) { return res.status(503).json({ error: "PayPal is not set up yet." }); }
    const id = String(b.orderId || "");
    if (!/^[A-Za-z0-9]{8,40}$/.test(id)) { return res.status(400).json({ error: "Bad order." }); }
    try {
        const [owner, done, pid] = await redis([["GET", "pp:o:" + id], ["GET", "pp:done:" + id], ["GET", "pp:p:" + id]]);
        const plan = ppPlan(String(pid || "")) || ppPlans()[0];
        if (owner !== key) { return res.status(403).json({ error: "This payment belongs to another account." }); }
        if (done) { return res.status(200).json({ ok: true, already: true, until: Number(done) || 0 }); }
        const tk = await ppToken();
        if (!tk) { return res.status(502).json({ error: "PayPal is not reachable right now. Open this page again in a minute." }); }
        let r = await ppCall("/v2/checkout/orders/" + id + "/capture", "POST", "{}", tk, id);
        if (r.status === 422) { r = await ppCall("/v2/checkout/orders/" + id, "GET", undefined, tk); }     // already captured (a retry): read the order instead
        const cap = ((((r.json.purchase_units || [])[0] || {}).payments || {}).captures || [])[0] || {};
        const paid = r.ok && r.json.status === "COMPLETED" && cap.status === "COMPLETED" && cap.amount && cap.amount.currency_code === "USD" && Number(cap.amount.value) >= Number(plan.usd);
        if (!paid) { return res.status(402).json({ error: "The payment was not completed. If money was taken, message us with this order: " + id }); }
        const [first] = await redis([["SET", "pp:done:" + id, "1", "NX", "EX", 400 * 86400]]);
        if (!first) { return res.status(200).json({ ok: true, already: true }); }
        const [cur] = await redis([["HGET", "u:prem", key]]);
        const until = Math.max(Date.now(), Number(cur) || 0) + plan.days * 86400e3;
        const rid = require("crypto").randomBytes(6).toString("hex");
        const rec = { id: rid, uk: key, name: clean(who.name, 60), email: clean(who.email, 120), ref: "PayPal " + id + " (" + plan.label + ")", t: Date.now(), status: "approved", until: until, done: Date.now() };
        await redis([["HSET", "u:prem", key, String(until)], ["SET", "pp:done:" + id, String(until), "EX", 400 * 86400], ["HSET", "prem:req", rid, JSON.stringify(rec)]]);
        premCache.delete(key);
        await logActivity("premium", "Premium (PayPal): " + (rec.name || rec.email)).catch(() => null);
        await pushNotif(key, { type: "premium", title: "Premium activated 👑", body: "Thank you! Your Premium plan is active until " + new Date(until).toISOString().slice(0, 10) + "." }).catch(() => null);
        await mailPremium(rec);
        try {
            const h = x => String(x == null ? "" : x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
            await require("./_daily.js").tell("👑 <b>Premium paid (PayPal)</b>\n💳 Method: <b>PayPal</b> (activated automatically)\n👤 " + h(rec.name || rec.email) + "\n📦 " + h(plan.label) + " · USD " + h(plan.usd) + " · " + h(plan.days) + " days");
        } catch (e) { /* the Telegram note is only a bonus */ }
        await notifyOwner("SinSubz: PayPal Premium payment from " + (rec.name || rec.email), "USD " + plan.usd + " (" + plan.label + ") received through PayPal.\n\nName: " + rec.name + "\nEmail: " + rec.email + "\nOrder: " + id + "\nPremium until: " + new Date(until).toISOString().slice(0, 10) + "\n").catch(() => null);
        return res.status(200).json({ ok: true, until: until });
    } catch (e) {
        return res.status(502).json({ error: "Could not finish. Open this page again in a minute; you will not be charged twice." });
    }
}

// GET /api/stats?me=1 : the signed-in user's own plan (the apps hide ads and show a badge when premium).
async function me(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
        const who = await authUser(req);
        if (!who) { return res.status(200).json({ signedIn: false, premium: false }); }
        const until = hasRedis() ? await premiumUntil(uidKeyOf(who.uid)) : 0;
        const premium = until > Date.now();
        let usedM = 0, usedE = 0;
        if (hasRedis()) {
            const ukey = "u" + uidKeyOf(who.uid);
            const [m, e] = await redis([["SCARD", "lim:" + dayKey(0) + ":" + ukey + ":m"], ["SCARD", "lim:" + dayKey(0) + ":" + ukey + ":e"]]);
            usedM = Number(m) || 0; usedE = Number(e) || 0;
        }
        let nick = "", pic = "";
        if (hasRedis()) {
            const prof = parse((await redis([["HGET", "u:prof", uidKeyOf(who.uid)]]))[0]) || {};
            nick = prof.n || ""; pic = prof.p || "";
        }
        let price = "";
        if (!premium && hasRedis()) {
            const cfg = parse((await redis([["GET", "prem:cfg"]]))[0]) || {};
            price = String(cfg.price || "").slice(0, 40);
        }
        return res.status(200).json({
            signedIn: true, nick: nick, pic: pic, premium: premium, until: premium ? until : 0, usedMovies: usedM, usedEpisodes: usedE,
            movies: premium ? envNum("PREMIUM_MOVIES_PER_DAY", 10) : envNum("LIMIT_MOVIES_PER_DAY", 2),
            episodes: premium ? envNum("PREMIUM_EPISODES_PER_DAY", 30) : envNum("LIMIT_EPISODES_PER_DAY", 5),
            premiumMovies: envNum("PREMIUM_MOVIES_PER_DAY", 10),
            premiumEpisodes: envNum("PREMIUM_EPISODES_PER_DAY", 30),
            // the price set in the admin panel (Premium card); the buy page holds the bank details
            offer: { price: price, buy: "https://sinsubs.site/premium.html", contact: "https://t.me/sinsubz" }
        });
    } catch (e) {
        return res.status(200).json({ signedIn: false, premium: false });
    }
}

// ---------------------------------------------------------------- daily limit per user
// One user (signed-in Google account, otherwise the visitor's IP address) may translate
// LIMIT_MOVIES_PER_DAY films (default 2) and LIMIT_EPISODES_PER_DAY TV episodes (default 5) per Sri Lanka day.
// A film / episode counts ONCE however many requests it needs (a film is ~35). "0" in the env var = no limit.
// The owner account is exempt. Used by api/translate.js. Never throws: if the database is down, translating still works.
const limitCache = new Map();           // "<user>|<job>" -> expiry ms (skip the database for the rest of a running job)

function jobName(raw) {
    return String(raw || "").replace(/\.(Sinhala\.SinSubz|synced)(\.srt)?$/i, "").replace(/\.srt$/i, "")
        .replace(/[._]+/g, " ").replace(/[\u0000-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 100);
}

// prog = { idx, total } from the page: the film / episode is COUNTED only when every chunk (1..total) has been
// translated, so a failed or abandoned run costs nothing. Without prog (older apps) it is counted at the start.
// Returns { ok:true, done() } - the caller runs done() after a chunk was translated successfully.
// Share of today's Gemini quota that is still left (0-100), averaged over the keys. Cached for 20 s.
let quotaLeftCache = { at: 0, day: "", pct: 100 };
async function quotaLeftPct() {
    const day = pacificDay();
    if (quotaLeftCache.day === day && Date.now() - quotaLeftCache.at < 20000) { return quotaLeftCache.pct; }
    let pct = 100;
    try {
        const [h] = await redis([["HGETALL", "q:" + day]]);
        const used = pairs(h);
        const limit = Math.max(1, Number(process.env.GEMINI_DAILY_LIMIT) || 1000);
        const n = Math.max(geminiKeys().length, 1);
        let sum = 0;
        for (let i = 1; i <= n; i++) {
            const dead = Number(used[i + ":x"]) > 0;
            sum += dead ? 0 : Math.max(0, 1 - (Number(used[String(i)]) || 0) / limit);
        }
        pct = Math.round(sum / n * 100);
    } catch (e) { pct = 100; }
    quotaLeftCache = { at: Date.now(), day: day, pct: pct };
    return pct;
}

async function checkDailyLimit(req, rawJob, knownWho, prog) {
    const pass = { ok: true, done: async () => {} };
    try {
        if (!hasRedis()) { return pass; }
        const job = jobName(rawJob) || "untitled";
        const isEpisode = /\bs\d{1,2}\s?e\d{1,3}\b/i.test(job) || /\b\d{1,2}x\d{2}\b/i.test(job);

        const who = knownWho !== undefined ? knownWho : await authUser(req);
        // the owner is exempt; LIMIT_APPLY_TO_OWNER=1 makes the owner account follow the limits too (for testing)
        if (who && who.owner && process.env.LIMIT_APPLY_TO_OWNER !== "1") { return pass; }
        const isPrem = who ? (await premiumUntil(uidKeyOf(who.uid))) > Date.now() : false;
        const maxMovies = isPrem ? envNum("PREMIUM_MOVIES_PER_DAY", 10) : envNum("LIMIT_MOVIES_PER_DAY", 2);
        const maxEps = isPrem ? envNum("PREMIUM_EPISODES_PER_DAY", 30) : envNum("LIMIT_EPISODES_PER_DAY", 5);
        const max = isEpisode ? maxEps : maxMovies;
        if (!(max > 0)) { return pass; }
        const user = who ? "u" + uidKeyOf(who.uid) : "i" + sha(clientIp(req)).toString("hex").slice(0, 20);

        const kind = isEpisode ? "e" : "m";
        const total = prog && Number(prog.total) >= 1 ? Math.min(200, Math.floor(Number(prog.total))) : 0;
        const idx = prog && Number.isFinite(Number(prog.idx)) ? Math.max(0, Math.min(400, Math.floor(Number(prog.idx)))) : 0;

        // Who is counted: the account (or IP when not signed in) AND - for free users - the device and the IP address, so
        // signing in with another Google account on the same phone / network does not give a fresh count.
        // The device / IP caps are higher than the account cap (shared mobile IPs).
        const owners = [{ id: user, max: max }];
        if (!isPrem) {
            const dev = String((req.headers && req.headers["x-sinsubz-device"]) || "");
            if (/^[A-Za-z0-9_-]{16,64}$/.test(dev) && who) {
                owners.push({ id: "d" + dev, max: isEpisode ? envNum("LIMIT_DEVICE_EPISODES", 8) : envNum("LIMIT_DEVICE_MOVIES", 3) });
            }
            if (who) {
                owners.push({ id: "i" + sha(clientIp(req)).toString("hex").slice(0, 20), max: isEpisode ? envNum("LIMIT_IP_EPISODES", 20) : envNum("LIMIT_IP_MOVIES", 8) });
            }
        }
        const keyOf = (o, k) => "lim:" + dayKey(0) + ":" + o.id + ":" + k;

        const done = total >= 1 ? async () => {
            try {
                const pk = "lim:" + dayKey(0) + ":" + user + ":p:" + sha(job).toString("hex").slice(0, 16);
                const r = await redis([["SADD", pk, idx], ["EXPIRE", pk, 2 * 86400], ["SCARD", pk]]);
                if ((Number(r[2]) || 0) >= total) {
                    const cmds = [];
                    owners.forEach(o => { cmds.push(["SADD", keyOf(o, kind), job], ["EXPIRE", keyOf(o, kind), 2 * 86400]); });
                    await redis(cmds);
                }
            } catch (e) { /* never break translating */ }
        } : async () => {};

        const cacheKey = user + "|" + job + "|" + dayKey(0);
        if ((limitCache.get(cacheKey) || 0) > Date.now()) { return { ok: true, done: done }; }

        // already finished once today under the account -> may be run again
        const [already] = await redis([["SISMEMBER", keyOf(owners[0], kind), job]]);
        if (Number(already) !== 1) {
            const q = [];
            owners.forEach(o => { q.push(["SCARD", keyOf(o, kind)], ["SISMEMBER", keyOf(o, kind), job], ["SCARD", keyOf(o, "s" + kind)], ["SISMEMBER", keyOf(o, "s" + kind), job]); });
            const r = await redis(q);
            let tooMany = false;
            owners.forEach((o, i) => {
                const count = Number(r[i * 4]) || 0, finished = Number(r[i * 4 + 1]) === 1;
                const started = Number(r[i * 4 + 2]) || 0, startedBefore = Number(r[i * 4 + 3]) === 1;
                if (!finished && (count >= o.max || (!startedBefore && started >= o.max * 3))) { tooMany = true; }
            });
            if (tooMany) {
                await redis([["HINCRBY", "stats:d:" + dayKey(0), "limited", 1]]).catch(() => null);
                return {
                    ok: false, isEpisode: isEpisode, max: max,
                    message: "Daily limit reached: you can translate " + maxMovies + " films and " + maxEps +
                        " TV episodes per day." + (isPrem ? " Please try again tomorrow." : " Premium members get more every day. Please try again tomorrow.")
                };
            }
            // Premium priority: the last PREMIUM_RESERVE_PCT % of today's Gemini quota is kept for Premium members.
            // Only NEW titles are held back; a title already started today keeps going.
            const reserve = envNum("PREMIUM_RESERVE_PCT", 0);
            if (!isPrem && reserve > 0 && Number(r[3]) !== 1 && (await quotaLeftPct()) <= reserve) {
                return {
                    ok: false, code: "PREMIUM_PRIORITY", isEpisode: isEpisode, max: max,
                    message: "Free translations are paused for now to keep capacity for Premium members. They start again when the daily AI quota resets, or go Premium to translate right away."
                };
            }
            const w = [];
            owners.forEach(o => { w.push(["SADD", keyOf(o, "s" + kind), job], ["EXPIRE", keyOf(o, "s" + kind), 2 * 86400]); });
            if (!(total >= 1)) { owners.forEach(o => { w.push(["SADD", keyOf(o, kind), job], ["EXPIRE", keyOf(o, kind), 2 * 86400]); }); }
            await redis(w);
        }
        limitCache.set(cacheKey, Date.now() + 30 * 60 * 1000);
        if (limitCache.size > 3000) { for (const [k, v] of limitCache) { if (v < Date.now()) { limitCache.delete(k); } } }
        return { ok: true, done: done };
    } catch (e) {
        return pass;
    }
}

// ---------------------------------------------------------------- announcements
// The apps fetch /announcement.json; vercel.json rewrites that to /api/stats?announcement=1.
function cleanAnnouncement(a) {
    a = a && typeof a === "object" ? a : {};
    const https = u => (/^https:\/\/\S{3,500}$/i.test(String(u || "").trim()) ? String(u).trim() : "");
    const id = String(a.id || "").trim();
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(id)) { return { error: "ID must be 1-40 letters, digits, - _ ." }; }
    const title = clean(a.title, 100);
    const body = String(a.body || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").slice(0, 600).trim();
    if (!title && !body) { return { error: "Write a title or a message" }; }
    const expires = String(a.expires || "").trim();
    if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) { return { error: "Expires must look like 2026-12-31" }; }
    if (a.image && !https(a.image)) { return { error: "Image must be an https link" }; }
    if (a.url && !https(a.url)) { return { error: "Link must be an https link" }; }
    const platforms = (Array.isArray(a.platforms) ? a.platforms : []).filter(p => p === "android" || p === "windows" || p === "web");
    return { value: {
        enabled: a.enabled !== false, id: id, title: title, body: body,
        image: https(a.image), url: https(a.url),
        openLabel: clean(a.openLabel, 30) || "Open", laterLabel: clean(a.laterLabel, 30) || "Not now",
        platforms: platforms.length ? platforms : ["android", "windows"], expires: expires
    } };
}

async function publicAnnouncement(req, res) {
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
    if (!hasRedis()) { return res.status(200).json({ enabled: false }); }
    try {
        const [raw] = await redis([["GET", "an:cur"]]);
        return res.status(200).json(parse(raw) || { enabled: false });
    } catch (e) {
        return res.status(200).json({ enabled: false });
    }
}

// ---------------------------------------------------------------- maintenance
// Redis maint:cur = JSON { mode: "off" | "translate" | "full", msg, from, until, auto, autoPause, t }
//   translate = only translating is paused (browsing, search, downloads, ready pages keep working)
//   full      = visitors see the "Under maintenance" page (the admin panel keeps working)
//   from  = start time (ms, 0 = now; a heads-up banner is shown before it), until = end time (ms, 0 = until switched off by hand)
//   auto  = it was switched on by the system because every Gemini key was rejected (it ends by itself, see maintAutoTrip)
//   autoPause = false when the owner does not want that automatic switch (default on)
const DEFAULT_TR_MSG = "Translation is paused for a short maintenance. You can still search, browse and download the ready Sinhala subtitles. Please try translating again a little later.";
let mtCache = { at: 0, v: null };
async function maintState() {
    if (mtCache.v && Date.now() - mtCache.at < 8000) { return mtCache.v; }
    let m = {};
    try { if (hasRedis()) { const [raw] = await redis([["GET", "maint:cur"]]); m = parse(raw) || {}; } } catch (e) { m = {}; }
    const now = Date.now();
    let mode = m.mode || (m.on ? "full" : "off");
    if (mode !== "translate" && mode !== "full") { mode = "off"; }
    const from = Number(m.from) || 0, until = Number(m.until) || 0;
    let soon = 0, soonMode = "";
    if (mode !== "off") {
        if (until && now >= until) { mode = "off"; }
        else if (from && now < from) { soon = from; soonMode = mode; mode = "off"; }
    }
    const v = { mode, on: mode === "full", msg: String(m.msg || ""), until: mode === "off" ? 0 : until, soon, soonMode, auto: !!m.auto && mode !== "off", autoPause: m.autoPause !== false };
    mtCache = { at: now, v };
    return v;
}
function resetMaintCache() { mtCache = { at: 0, v: null }; }

// GET /api/stats?maint=1 : what visitors need to know (never cached, so switching it on/off is instant)
async function publicMaintenance(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!hasRedis()) { return res.status(200).json({ on: false, mode: "off" }); }
    try {
        const v = await maintState();
        return res.status(200).json({ on: v.on, mode: v.mode, msg: v.msg || (v.mode === "translate" ? DEFAULT_TR_MSG : ""), until: v.until, soon: v.soon, soonMode: v.soonMode, auto: v.auto });
    } catch (e) {
        return res.status(200).json({ on: false, mode: "off" });
    }
}

// Called by api/translate.js when every Gemini key was rejected (deleted / blocked / billing). Three such failures within
// 2 minutes switch "translation paused" on for 15 minutes; after that translating is tried again by itself, and if the keys are
// still bad the next failures switch it on again. The owner gets one e-mail (at most one per 6 hours).
async function maintAutoTrip(detail) {
    if (!hasRedis()) { return; }
    if (!/api key|service account|billing|disabled|deleted|permission/i.test(String(detail || ""))) { return; }
    const cur = await maintState();
    if (cur.mode !== "off" || cur.soon || cur.autoPause === false) { return; }
    const [n] = await redis([["INCR", "maint:kr"], ["EXPIRE", "maint:kr", 120]]);
    if (Number(n) < 3) { return; }
    const now = Date.now();
    await redis([["SET", "maint:cur", JSON.stringify({ mode: "translate", msg: "", from: 0, until: now + 15 * 60000, auto: true, autoPause: true, t: now })], ["DEL", "maint:kr"]]);
    resetMaintCache();
    try { await require("./_daily.js").bump("maintAuto"); } catch (e) { /* counted for the daily summary */ }
    try { await logEvent({ type: "gemini", lvl: "error", msg: "All Gemini keys were rejected -> translation paused automatically for 15 minutes (" + String(detail || "").slice(0, 100) + ")" }); } catch (e) { /* ignore */ }
    try {
        const [first] = await redis([["SET", "maint:mail", "1", "EX", 6 * 3600, "NX"]]);
        if (first) { await notifyOwner("SinSubz: translation paused automatically", "Every Gemini API key was rejected, so translating was paused for 15 minutes (browsing and downloads still work).\n\nGoogle said: " + String(detail || "").slice(0, 300) + "\n\nFix the keys in the admin panel (Health table), then open the Maintenance tab and press Turn OFF."); }
    } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------- user notifications
// List n:u:<uidKey> (newest first, max 30, kept 90 days): replies from the owner, Premium approved / rejected.
// n:seen:<uidKey> = time the user last opened the list (everything newer is "unread").
async function pushNotif(uk, item) {
    if (!uk || !hasRedis()) { return; }
    const rec = Object.assign({ id: require("crypto").randomBytes(6).toString("hex"), t: Date.now() }, item);
    await redis([["LPUSH", "n:u:" + uk, JSON.stringify(rec)], ["LTRIM", "n:u:" + uk, 0, 29], ["EXPIRE", "n:u:" + uk, 90 * 86400]]);
}

async function notifications(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
        const who = await authUser(req);
        if (!who) { return res.status(200).json({ signedIn: false, items: [], unread: 0 }); }
        if (!hasRedis()) { return res.status(200).json({ signedIn: true, items: [], unread: 0 }); }
        const uk = uidKeyOf(who.uid);
        if (req.method === "POST") {
            const body = req.body && typeof req.body === "object" ? req.body : {};
            if (body.action === "clear") { await redis([["DEL", "n:u:" + uk], ["SET", "n:seen:" + uk, String(Date.now())]]); }
            else { await redis([["SET", "n:seen:" + uk, String(Date.now())]]); }
            return res.status(200).json({ ok: true });
        }
        const [list, seenRaw] = await redis([["LRANGE", "n:u:" + uk, 0, 29], ["GET", "n:seen:" + uk]]);
        const seen = Number(seenRaw) || 0;
        const items = (list || []).map(parse).filter(Boolean);
        return res.status(200).json({ signedIn: true, items: items, seen: seen, unread: items.filter(i => i.t > seen).length });
    } catch (e) {
        return res.status(200).json({ signedIn: true, items: [], unread: 0 });
    }
}


// ---- owner activity feed (the red "Admin" badge on the website): what visitors did, newest first ----
// types: translate, sync, merge, comment, message, premium, auto
async function logActivity(type, msg) {
    try {
        if (!hasRedis()) { return; }
        const rec = { t: Date.now(), k: String(type || "").slice(0, 12), m: String(msg || "").replace(/[\u0000-\u001F\u007F]/g, " ").trim().slice(0, 120) };
        await Promise.race([redis([["LPUSH", "act:ev", JSON.stringify(rec)], ["LTRIM", "act:ev", 0, 99], ["EXPIRE", "act:ev", 30 * 86400], ["HINCRBY", "sum:d:" + dayKey(0), rec.k || "x", 1], ["EXPIRE", "sum:d:" + dayKey(0), 40 * 86400]]), new Promise(r => setTimeout(r, 1200))]);
    } catch (e) { /* never break a request */ }
}
// GET  /api/stats?alerts=1                 -> { owner, unread, items, seen }   (Google sign-in of the owner account only)
// POST /api/stats?alerts=1 {action:"seen"} -> marks everything as seen
async function alerts(req, res) {
    res.setHeader("Cache-Control", "no-store");
    try {
        const who = await authUser(req);
        if (!who || !who.owner) { return res.status(200).json({ owner: false }); }
        if (!hasRedis()) { return res.status(200).json({ owner: true, unread: 0, items: [] }); }
        if (req.method === "POST") {
            await redis([["SET", "act:seen", String(Date.now())]]);
            return res.status(200).json({ ok: true });
        }
        const [list, seenRaw] = await redis([["LRANGE", "act:ev", 0, 39], ["GET", "act:seen"]]);
        const seen = Number(seenRaw) || 0;
        const items = (list || []).map(parse).filter(Boolean);
        return res.status(200).json({ owner: true, seen: seen, unread: items.filter(i => i.t > seen).length, items: items });
    } catch (e) {
        return res.status(200).json({ owner: false });
    }
}

// ---------------------------------------------------------------- admin: actions
// ---- live event log (admin "Logs" tab): newest first, last 300 events, admin-only ----
async function logEvent(ev) {
    try {
        if (!hasRedis()) { return; }
        const rec = Object.assign({ t: Date.now() }, ev || {});
        ["msg", "u", "job", "type"].forEach(k => { if (rec[k] != null) { rec[k] = String(rec[k]).slice(0, k === "msg" ? 420 : 160); } });
        await Promise.race([redis([["LPUSH", "log:ev", JSON.stringify(rec)], ["LTRIM", "log:ev", 0, 299], ["EXPIRE", "log:ev", 7 * 86400]]), new Promise(r => setTimeout(r, 1200))]);
    } catch (e) { /* logging must never break a request */ }
}
function whoLabel(who, req) {
    if (who && who.email) { return String(who.email).split("@")[0].slice(0, 24); }
    return "anon " + String(clientIp(req) || "").split(".").slice(0, 2).join(".") + ".x";
}
async function logs(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!process.env.ADMIN_KEY) { return res.status(503).json({ error: "ADMIN_KEY is not set in Vercel" }); }
    if (limited("lg:" + clientIp(req), 40)) { return res.status(429).json({ error: "Too many tries. Wait a minute." }); }
    if (!isAdmin(req)) { return res.status(401).json({ error: "Wrong admin key" }); }
    if (!hasRedis()) { return res.status(200).json({ enabled: false, events: [] }); }
    try {
        const r = await redis([["LRANGE", "log:ev", 0, 199]]);
        const events = (r[0] || []).map(parse).filter(Boolean);
        return res.status(200).json({ enabled: true, events: events });
    } catch (e) { return res.status(200).json({ enabled: true, events: [], error: "read failed" }); }
}

async function action(req, res) {
    res.setHeader("Cache-Control", "no-store");
    if (!process.env.ADMIN_KEY) { return res.status(503).json({ error: "ADMIN_KEY is not set in Vercel" }); }
    if (limited("x:" + clientIp(req), 30)) { return res.status(429).json({ error: "Too many tries. Wait a minute." }); }
    if (!isAdmin(req)) { return res.status(401).json({ error: "Wrong admin key" }); }
    if (!hasRedis()) { return res.status(503).json({ error: "Database not connected" }); }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const what = String(body.action || "");
    const id = clean(body.id, 40);

    try {
        if (what === "block" || what === "unblock") {
            if (!/^[0-9a-f]{24}$/.test(id)) { return res.status(400).json({ error: "Bad id" }); }
            await redis([[what === "block" ? "SADD" : "SREM", "u:blocked", id]]);
            return res.status(200).json({ ok: true });
        }
        if (what === "premium" || what === "premiumOff") {
            if (!/^[0-9a-f]{24}$/.test(id)) { return res.status(400).json({ error: "Bad id" }); }
            if (what === "premiumOff") {
                await redis([["HDEL", "u:prem", id]]);
                premCache.delete(id);
                return res.status(200).json({ ok: true });
            }
            const days = Math.floor(Number(body.days));
            if (!(days >= 1 && days <= 3650)) { return res.status(400).json({ error: "Days must be 1 to 3650" }); }
            const [cur] = await redis([["HGET", "u:prem", id]]);
            const from = Math.max(Date.now(), Number(cur) || 0);
            const until = from + days * 86400e3;
            await redis([["HSET", "u:prem", id, String(until)]]);
            premCache.delete(id);
            // tell the member: in-app notification + e-mail (only when we know their address and e-mail is set up)
            let mailed = false;
            try {
                await pushNotif(id, { type: "premium", title: "Premium extended 👑", body: "Your Premium plan is now active until " + new Date(until).toISOString().slice(0, 10) + "." }).catch(() => null);
                const [infoRaw] = await redis([["HGET", "u:info", id]]);
                const info = parse(infoRaw) || {};
                if (info.e) { mailed = !!(await mailPremium({ email: info.e, name: info.n || "", until: until })); }
            } catch (e) { /* the plan itself is already saved */ }
            return res.status(200).json({ ok: true, until: until, mailed: mailed });
        }
        if (what === "policyMail") {
            // "We updated our Privacy Policy / Terms": e-mail every member whose address we know. Safe to press again:
            // each member is recorded per version (pol:sent:<ver>), so nobody gets it twice, and a run that stops
            // (Resend's daily limit, a timeout) simply continues from where it stopped. dry:true only counts.
            const ver = String(body.ver || "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 40);
            if (!ver) { return res.status(400).json({ error: "Give the update a name or date, e.g. 2026-11-25." }); }
            const subj = body.what === "privacy" ? "privacy" : body.what === "terms" ? "terms" : "both";
            const note = String(body.note || "").trim().slice(0, 600);
            const [all, sentRaw] = await redis([["HGETALL", "u:info"], ["SMEMBERS", "pol:sent:" + ver]]);
            const sent = new Set(sentRaw || []);
            const todo = [];
            let total = 0;
            for (let i = 0; i + 1 < (all || []).length; i += 2) {
                let info = null; try { info = JSON.parse(all[i + 1]); } catch (e) { /* skip */ }
                const em = info && String(info.e || "").trim();
                if (!em || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { continue; }
                total++;
                if (!sent.has(all[i])) { todo.push({ key: all[i], email: em, name: String(info.f || info.n || "").trim() }); }
            }
            if (body.dry) { return res.status(200).json({ ok: true, total: total, left: todo.length, sent: total - todo.length }); }
            const key = String(process.env.RESEND_API_KEY || "").trim(), from = String(process.env.USER_MAIL_FROM || "").trim();
            if (!key || !from) { return res.status(400).json({ error: "RESEND_API_KEY / USER_MAIL_FROM are not set on the server." }); }
            const batch = todo.slice(0, 50);      // one Resend batch call = up to 100 mails; 50 keeps it inside the function time limit
            if (!batch.length) { return res.status(200).json({ ok: true, total: total, left: 0, sent: total, done: true }); }
            const what1 = subj === "privacy" ? "Privacy Policy" : subj === "terms" ? "Terms of Service" : "Privacy Policy and Terms of Service";
            const links = (subj !== "terms" ? "Privacy Policy: https://sinsubs.site/privacy.html\n" : "") + (subj !== "privacy" ? "Terms of Service: https://sinsubs.site/terms.html\n" : "");
            const subject = "We updated our " + what1;
            const payload = batch.map(function (u) {
                return { from: from, to: [u.email], subject: subject,
                    text: "Hi" + (u.name ? " " + u.name : "") + ",\n\nWe have updated the SinSubz " + what1 + ".\n" + (note ? "\n" + note + "\n" : "") +
                        "\nYou can read the new version here:\n" + links + "\nBy continuing to use SinSubz you agree to the updated version. If you have any questions, use the Contact page on the site.\n\n" +
                        "You are receiving this because you have a SinSubz account.\n\nSinSubz" };
            });
            let ok = false, why = "";
            try {
                const ctl = new AbortController(); const timer = setTimeout(function () { ctl.abort(); }, 20000);
                const r = await fetch("https://api.resend.com/emails/batch", { method: "POST", headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: ctl.signal });
                clearTimeout(timer);
                ok = r.ok;
                if (!r.ok) { let m = ""; try { const j = await r.json(); m = String(j && (j.message || j.error) || ""); } catch (e) { /* ignore */ } why = "Resend answered " + r.status + (m ? ": " + m.slice(0, 200) : ""); }
            } catch (e) { why = "Could not reach Resend (" + (e && e.name) + ")."; }
            if (!ok) { return res.status(502).json({ error: why || "Could not send.", total: total, left: todo.length, sent: total - todo.length }); }
            await redis([["SADD", "pol:sent:" + ver].concat(batch.map(function (u) { return u.key; })), ["EXPIRE", "pol:sent:" + ver, 400 * 86400], ["SET", "pol:last", JSON.stringify({ ver: ver, t: Date.now(), what: subj })]]);
            const left = todo.length - batch.length;
            return res.status(200).json({ ok: true, total: total, left: left, sent: total - left, done: left === 0 });
        }
        if (what === "planConfig") {
            await redis([["SET", "prem:cfg", JSON.stringify(cleanPlanCfg(body.config))]]);
            return res.status(200).json({ ok: true });
        }
        if (what === "planSlip") {
            if (!/^[0-9a-f]{12}$/.test(id)) { return res.status(400).json({ error: "Bad id" }); }
            const [slip] = await redis([["GET", "prem:slip:" + id]]);
            return res.status(200).json({ slip: slip || "" });
        }
        if (what === "planApprove" || what === "planReject") {
            if (!/^[0-9a-f]{12}$/.test(id)) { return res.status(400).json({ error: "Bad id" }); }
            const [raw] = await redis([["HGET", "prem:req", id]]);
            const rq = parse(raw);
            if (!rq) { return res.status(404).json({ error: "Request not found" }); }
            if (rq.status !== "pending") { return res.status(409).json({ error: "Already " + rq.status }); }
            if (what === "planApprove") {
                const days = Math.min(Math.max(Math.round(Number(body.days) || Number(rq.days) || 30), 1), 366);
                const [cur] = await redis([["HGET", "u:prem", rq.uk]]);
                const until = Math.max(Date.now(), Number(cur) || 0) + days * 86400e3;
                await redis([["HSET", "u:prem", rq.uk, String(until)]]);
                premCache.delete(rq.uk);
                rq.status = "approved"; rq.until = until;
            } else { rq.status = "rejected"; }
            rq.done = Date.now();
            await redis([["HSET", "prem:req", id, JSON.stringify(rq)], ["DEL", "prem:slip:" + id]]);
            await pushNotif(rq.uk, what === "planApprove"
                ? { type: "premium", title: "Premium activated \uD83D\uDC51", body: "Thank you! Your Premium plan is active until " + new Date(rq.until).toISOString().slice(0, 10) + "." }
                : { type: "premium", title: "Premium request not approved", body: "We could not approve your Premium request. Please check the payment slip and try again, or send us a message from the Contact page." }).catch(() => null);
            if (what === "planApprove") { await mailPremium(rq); }
            else {
                await mailUser(rq.email, "About your SinSubz Premium request",
                    "Hi" + (rq.name ? " " + rq.name : "") + ",\n\nWe could not approve your Premium request yet. Please check that the payment slip is clear and the amount is right, then send it again from https://sinsubs.site/premium.html. " +
                    "If you think this is a mistake, use the Contact page on the site.\n\nSinSubz");
            }
            return res.status(200).json({ ok: true });
        }
        if (what === "planMail") {      // (re)send the "Premium is active" e-mail for an already approved request
            if (!/^[0-9a-f]{12}$/.test(id)) { return res.status(400).json({ error: "Bad id" }); }
            const [raw] = await redis([["HGET", "prem:req", id]]);
            const rq = parse(raw);
            if (!rq) { return res.status(404).json({ error: "Request not found" }); }
            if (rq.status !== "approved") { return res.status(409).json({ error: "Only approved requests can be e-mailed." }); }
            if (!(await mailPremium(rq))) { return res.status(502).json({ error: "The e-mail was not sent. " + (mailUser.why || "") }); }
            return res.status(200).json({ ok: true });
        }
        if (what === "reply") {
            const text = clean(body.text, 1500);
            if (text.length < 2) { return res.status(400).json({ error: "Write a reply first." }); }
            const [lst] = await redis([["LRANGE", "contact:msgs", 0, 299]]);
            const msg = (lst || []).map(parse).filter(Boolean).find(m => m.id === id);
            if (!msg) { return res.status(404).json({ error: "Message not found" }); }
            if (!msg.uk) { return res.status(409).json({ error: "This is an older message with no account attached. Reply to " + (msg.email || "them") + " by email." }); }
            const quote = String(msg.message || "").replace(/\s+/g, " ").slice(0, 120);
            await pushNotif(msg.uk, { type: "reply", title: "Reply from SinSubz", body: text, quote: quote });
            await redis([["HSET", "contact:replies", id, JSON.stringify({ t: Date.now(), text: text })]]);
            return res.status(200).json({ ok: true });
        }
        if (what === "announce") {
            const c = cleanAnnouncement(body.announcement);
            if (c.error) { return res.status(400).json({ error: c.error }); }
            await redis([["SET", "an:cur", JSON.stringify(c.value)]]);
            return res.status(200).json({ ok: true });
        }
        if (what === "maintenance") {
            let mode = String(body.mode || (body.enabled ? "full" : "off"));
            if (mode !== "translate" && mode !== "full") { mode = "off"; }
            const now = Date.now();
            const mins = Math.max(0, Math.min(14 * 1440, Math.floor(Number(body.minutes) || 0)));      // 0 = until switched off by hand
            const delay = Math.max(0, Math.min(1440, Math.floor(Number(body.delay) || 0)));            // minutes until it starts (heads-up banner first)
            const from = mode === "off" || !delay ? 0 : now + delay * 60000;
            const until = mode === "off" || !mins ? 0 : (from || now) + mins * 60000;
            const rec = { mode, msg: clean(body.message, 300), from, until, auto: false, autoPause: body.autoPause !== false, t: now };
            await redis([["SET", "maint:cur", JSON.stringify(rec)], ["DEL", "maint:kr"]]);
            resetMaintCache();
            return res.status(200).json({ ok: true });
        }
        if (what === "announceStop") {
            const [raw] = await redis([["GET", "an:cur"]]);
            const cur = parse(raw);
            if (cur) { cur.enabled = false; await redis([["SET", "an:cur", JSON.stringify(cur)]]); }
            return res.status(200).json({ ok: true });
        }
        if (what === "deleteComment") {
            if (!id) { return res.status(400).json({ error: "Bad id" }); }
            await redis([["DEL", "cm:c:" + id, "cm:r:" + id], ["LREM", "cm:ids", 1, id]]);
            return res.status(200).json({ ok: true });
        }
        if (what === "inboxSeen") {
            await redis([["SET", "admin:inbox_seen", String(Date.now())]]);
            return res.status(200).json({ ok: true });
        }
        return res.status(400).json({ error: "Unknown action" });
    } catch (e) {
        return res.status(500).json({ error: "Could not do that" });
    }
}

// Called by the scheduled cron (once a day at most): e-mails Premium members whose plan ends within 3 days (once per expiry date).
async function premiumReminders() {
    try {
        if (!process.env.RESEND_API_KEY || !process.env.USER_MAIL_FROM) { return 0; }
        const today = new Date().toISOString().slice(0, 10);
        const [first] = await redis([["SET", "prem:rem:day", today, "NX", "EX", 129600]]);
        if (!first) { return 0; }                                  // already ran today (the cron fires twice a day)
        const [all, done] = await redis([["HGETALL", "u:prem"], ["HGETALL", "prem:remd"]]);
        const until = pairs(all), sent = pairs(done);
        const now = Date.now();
        let n = 0;
        for (const uk of Object.keys(until)) {
            const end = Number(until[uk]);
            if (!(end > now && end - now <= 3 * 86400e3) || sent[uk] === String(end) || n >= 40) { continue; }
            const [raw] = await redis([["HGET", "u:info", uk]]);
            const u = parse(raw) || {};
            if (!u.e) { continue; }
            const ok = await mailUser(u.e, "Your SinSubz Premium ends soon",
                "Hi" + (u.n ? " " + u.n : "") + ",\n\nYour SinSubz Premium ends on " + new Date(end).toISOString().slice(0, 10) + ".\n" +
                "To keep it (more translations a day, priority, requests first), renew from https://sinsubs.site/premium.html before then. If you already renewed, you can ignore this e-mail.\n\nSinSubz");
            if (ok) { await redis([["HSET", "prem:remd", uk, String(end)]]); n++; }
        }
        return n;
    } catch (e) { return 0; }
}

module.exports = { premiumReminders, isAdmin, adminGate, logEvent, logActivity, alerts, whoLabel, logs, notifications, publicMaintenance, maintState, maintAutoTrip, pushNotif, quotaLeftPct, resetQuotaCache: function () { quotaLeftCache = { at: 0, day: "", pct: 100 }; }, notifyOwner, mailUser, planPublic, planSubmit, me, premiumUntil, authUser, loginRequired, checkDailyLimit, pacificDay, ping, overview, health, action, publicAnnouncement, cleanAnnouncement, dayKey, uidKeyOf };
