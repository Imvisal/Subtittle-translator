/* SinSubz: the owner's auto-translate SERIES LIST (worked through by scripts/auto-translate.js on GitHub Actions).
   Served through /api/stats (?autoq=...), so it is not a serverless function of its own. Every call needs x-admin-key.

   The list is ordered. The runner translates the FIRST series until all its episodes are done (over as many days as
   it takes), then the next one. Once a week up to 10 new series without a Sinhala subtitle are added to the end,
   picked from three sources in this order:  1) demand  2) newly released  3) random good ones.

   GET  ?autoq=get                      -> { meta, list: [ { imdb, title, year, poster, src, total, done, skipped, todo: [[s,e],...] } ] }
   GET  ?autoq=candidates               -> { items: [ { imdb, tmdb, title, year, poster, src, seasons: [{ s, n, air }], total } ] }
                                           (series that are NOT in the list / Ready store yet; the runner checks Sinhala subs)
   GET  ?autoq=subdl                    -> { limit, resetAt, keys: [ { n, role, used, left, limited } ] }  (SubDL downloads made today, per key)
   GET  ?autoq=find&q=name|tt1234567    -> { items: [ same as candidates + inList ] }  (admin search box: pick any series by hand)
   POST ?autoq=add     { items: [...], top? } -> appends (no duplicates); top:true puts them first, so they are worked on next
   POST ?autoq=mark    { imdb, eps: [[s,e],...] } -> episodes with no English subtitle: not tried again for 7 days
   POST ?autoq=unskip  { imdb? }        -> clears the "no English subtitle" marks (all series, or one)
   POST ?autoq=drop    { imdb }         -> remove a series / film from the list
   GET  ?autoq=gaps&series=6            -> { items: [ { imdb, title, year, poster, eps: [[s,e],...] } ], checked, left }  (episodes of series that are Ready but have holes; call again while left > 0)
   GET  ?autoq=newscan[&since=ms]       -> looks at up to 8 Ready series for episodes / seasons newer than the last one we have; call again while left > 0
   GET  ?autoq=newlist                  -> { items } the New episodes & seasons list (also fed to ?autoq=gaps first)
   POST ?autoq=gapmark { imdb, eps }    -> one more failed try for those episodes (no English subtitle yet)
   POST ?autoq=dropdone                 -> remove everything that is completely translated
   (items have type "tv" (default) or "movie"; a film is one job, key 0x0)
   POST ?autoq=meta    { lastRefill }   -> remembers when the weekly refill ran

   Redis:  aq:list (JSON array)   aq:meta (JSON)   sq:z (zset of what visitors typed into the search box, see api/search.js)  */
"use strict";

const { hasRedis, redis, clean } = require("./_google");

const TMDB_BASE = "https://api.themoviedb.org/3";
const MAX_LIST = 80;
const MAX_EPISODES = 200;          // longer series (soap operas ...) are skipped
const SKIP_DAYS = 7;
const GAP_CHECK_DAYS = 3, GAP_RETRY_DAYS = 3, GAP_MAX_TRIES = 8;     // gap filler: a series is looked at every 3 days, a missing episode is retried every 3 days, 8 times at most
const parse = s => { try { return JSON.parse(s); } catch (e) { return null; } };
const imdbOk = v => /^tt\d{5,10}$/.test(String(v || ""));
const q = req => { try { return Object.fromEntries(new URL(req.url, "http://x").searchParams); } catch (e) { return {}; } };
const today = () => new Date().toISOString().slice(0, 10);
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

function isAdmin(req) { return require("./_admin.js").isAdmin(req); }

async function tmdb(endpoint) {
    const apiKey = process.env.TMDB_API_KEY;
    if (!apiKey) { throw new Error("TMDB_API_KEY is not configured"); }
    const isToken = apiKey.length > 40;
    const sep = endpoint.includes("?") ? "&" : "?";
    const url = TMDB_BASE + endpoint + sep + "language=en-US&include_adult=false" + (isToken ? "" : "&api_key=" + encodeURIComponent(apiKey));
    const r = await fetch(url, { headers: isToken ? { Authorization: "Bearer " + apiKey } : {}, signal: AbortSignal.timeout(7000) });
    if (!r.ok) { throw new Error("TMDB " + r.status); }
    return r.json();
}

async function readList() {
    const [raw, meta] = await redis([["GET", "aq:list"], ["GET", "aq:meta"]]);
    const list = parse(raw);
    return { list: Array.isArray(list) ? list : [], meta: parse(meta) || {} };
}

async function readyEpisodes() {
    const [flat] = await redis([["HGETALL", "rdy:idx"]]);
    const map = {};
    for (let i = 0; flat && i < flat.length; i += 2) {
        const m = parse(flat[i + 1]);
        if (m) { map[flat[i]] = new Set(Object.keys(m.eps || {})); }
    }
    return map;
}

// "New episodes & seasons": Ready series that now have aired episodes AFTER the last one we have (a new episode or a whole new season).
// Stored in aq:new (imdb -> { title, year, poster, eps:[[s,e]], at }); the scan is the admin button, the list feeds "Fill gaps now" and its own Run button.
async function newItems() {
    const [nflat, gflat, rflat] = await redis([["HGETALL", "aq:new"], ["HGETALL", "aq:gap"], ["HGETALL", "rdy:idx"]]);
    const gst = {}, have = {}, now = Date.now(), out = [];
    for (let i = 0; gflat && i < gflat.length; i += 2) { gst[gflat[i]] = parse(gflat[i + 1]) || {}; }
    const meta = {};
    for (let i = 0; rflat && i < rflat.length; i += 2) { const m = parse(rflat[i + 1]); if (m) { have[rflat[i]] = new Set(Object.keys(m.eps || {})); meta[rflat[i]] = m; } }
    for (let i = 0; nflat && i < nflat.length; i += 2) {
        const it = parse(nflat[i + 1]); if (!it || !imdbOk(nflat[i])) { continue; }
        const h = have[nflat[i]] || new Set(), st = gst[nflat[i]] || {};
        const eps = (it.eps || []).filter(p => {
            if (h.has(p[0] + "x" + p[1])) { return false; }
            const tr = st.tries && st.tries[p[0] + "x" + p[1]];
            return !(tr && (tr.n >= GAP_MAX_TRIES || now - tr.at < GAP_RETRY_DAYS * 864e5));
        });
        const mm = meta[nflat[i]] || {};
        out.push({ imdb: nflat[i], title: it.title || mm.t || mm.title || "", year: it.year || mm.y || "", poster: it.poster || mm.p || "", at: it.at || 0, all: (it.eps || []).filter(p => !h.has(p[0] + "x" + p[1])).length, eps: eps.slice(0, 60) });
    }
    return out.sort((a, c) => (c.at || 0) - (a.at || 0));
}

// one batch of the New episodes scan (also called by the daily cron). since = only series not checked after that time.
async function scanNewBatch(since) {
            const [flat, cflat] = await redis([["HGETALL", "rdy:idx"], ["HGETALL", "aq:newchk"]]);
            const chk = {};
            for (let i = 0; cflat && i < cflat.length; i += 2) { chk[cflat[i]] = Number(cflat[i + 1]) || 0; }
            const tv = [];
            for (let i = 0; flat && i < flat.length; i += 2) { const m = parse(flat[i + 1]); if (m && m.type === "tv" && imdbOk(flat[i]) && Object.keys(m.eps || {}).length) { tv.push({ imdb: flat[i], m }); } }
            const due = tv.filter(x => (chk[x.imdb] || 0) < since).sort((a, c) => (chk[a.imdb] || 0) - (chk[c.imdb] || 0));
            const batch = due.slice(0, 8), t = today(), cmds = [];
            let err = "", found = 0;
            await Promise.all(batch.map(async x => {
                try {
                    const f = await tmdb("/find/" + x.imdb + "?external_source=imdb_id");
                    const id = f.tv_results && f.tv_results[0] ? f.tv_results[0].id : 0;
                    const keys = Object.keys(x.m.eps || {}).map(k => k.split("x").map(Number));
                    const maxS = Math.max.apply(null, keys.map(k => k[0]));
                    const maxE = Math.max.apply(null, keys.filter(k => k[0] === maxS).map(k => k[1]));
                    const have = new Set(Object.keys(x.m.eps || {}));
                    const eps = [];
                    if (id) {
                        const d = await tmdb("/tv/" + id);
                        const seasons = seasonsOf(d).filter(se => se.s >= maxS && !(se.air && se.air > t)).slice(0, 8);
                        await Promise.all(seasons.map(async se => {
                            const sd = await tmdb("/tv/" + id + "/season/" + se.s);
                            (sd.episodes || []).forEach(ep => {
                                if (!ep.air_date || ep.air_date > t) { return; }
                                const e = ep.episode_number;
                                if ((se.s > maxS || e > maxE) && !have.has(se.s + "x" + e)) { eps.push([se.s, e]); }
                            });
                        }));
                    }
                    if (eps.length) { found++; cmds.push(["HSET", "aq:new", x.imdb, JSON.stringify({ title: x.m.t || x.m.title || "", year: x.m.y || x.m.year || "", poster: x.m.p || x.m.poster || "", eps: eps.sort((a, c) => a[0] - c[0] || a[1] - c[1]).slice(0, 120), at: Date.now() })]); }
                    else { cmds.push(["HDEL", "aq:new", x.imdb]); }
                    cmds.push(["HSET", "aq:newchk", x.imdb, String(Date.now())]);
                } catch (e) { err = String(e && e.message || e).slice(0, 120); /* TMDB hiccup: looked at again next time */ }
            }));
            if (cmds.length) { await redis(cmds); }
    return { checked: batch.length, left: due.length - batch.length, total: tv.length, found, err };
}

// what is left to do for one series
function progress(item, have) {
    const done = have[item.imdb] || new Set();
    const now = Date.now();
    const t = today();
    if (item.type === "movie") {                                   // a film: one job, key 0x0
        if (done.has("0x0")) { return { total: 1, done: 1, skipped: 0, todo: [] }; }
        const sk = item.skips && item.skips["0x0"];
        if (sk && now - sk < SKIP_DAYS * 864e5) { return { total: 1, done: 0, skipped: 1, todo: [] }; }
        return { total: 1, done: 0, skipped: 0, todo: [[0, 0]] };
    }
    let total = 0, doneN = 0, skipped = 0;
    const todo = [];
    (item.seasons || []).forEach(se => {
        if (se.air && se.air > t) { return; }                      // season has not started yet
        for (let e = 1; e <= Number(se.n || 0); e++) {
            total++;
            const key = se.s + "x" + e;
            if (done.has(key)) { doneN++; continue; }
            const sk = item.skips && item.skips[key];
            if (sk && now - sk < SKIP_DAYS * 864e5) { skipped++; continue; }
            todo.push([se.s, e]);
        }
    });
    return { total, done: doneN, skipped, todo };
}

function seasonsOf(d) {
    return (d.seasons || []).filter(s => s.season_number > 0 && s.episode_count > 0)
        .map(s => ({ s: s.season_number, n: s.episode_count, air: s.air_date || "" }));
}

async function movieDetail(tmdbId, src, base) {
    const d = await tmdb("/movie/" + tmdbId + "?append_to_response=external_ids");
    const imdb = d.imdb_id || (d.external_ids && d.external_ids.imdb_id) || "";
    if (!imdbOk(imdb)) { return null; }
    return {
        imdb, tmdb: tmdbId, type: "movie", title: clean(d.title || base.title || "", 100), year: String(d.release_date || base.release_date || "").slice(0, 4),
        poster: d.poster_path ? "https://image.tmdb.org/t/p/w342" + d.poster_path : "", src, seasons: [], total: 1
    };
}

async function detailOf(tmdbId, src, base, big) {
    const d = await tmdb("/tv/" + tmdbId + "?append_to_response=external_ids");
    const imdb = (d.external_ids && d.external_ids.imdb_id) || "";
    if (!imdbOk(imdb)) { return null; }
    const seasons = seasonsOf(d);
    const total = seasons.reduce((a, s) => a + s.n, 0);
    if (!total || (total > MAX_EPISODES && !big)) { return null; }   // long series only when added by hand
    return {
        imdb, tmdb: tmdbId, title: clean(d.name || base.name || "", 100), year: String(d.first_air_date || base.first_air_date || "").slice(0, 4),
        poster: d.poster_path ? "https://image.tmdb.org/t/p/w342" + d.poster_path : "", src, seasons, total
    };
}

// 1) demand: what visitors translated (stats:top, only series) and typed into the search box (sq:z)
async function demandCandidates() {
    const [top, series, typed] = await redis([["ZREVRANGE", "stats:top", 0, 59, "WITHSCORES"], ["SMEMBERS", "stats:series"], ["ZREVRANGE", "sq:z", 0, 39, "WITHSCORES"]]);
    const seriesSet = new Set((series || []).map(norm));
    const names = [];
    for (let i = 0; top && i < top.length; i += 2) { if (seriesSet.has(norm(top[i]))) { names.push({ name: top[i], w: Number(top[i + 1]) + 1000 }); } }
    for (let i = 0; typed && i < typed.length; i += 2) { names.push({ name: typed[i], w: Number(typed[i + 1]) }); }
    names.sort((a, b) => b.w - a.w);
    const seen = new Set(), out = [];
    for (const n of names.slice(0, 40)) {
        const key = norm(n.name);
        if (!key || seen.has(key)) { continue; }
        seen.add(key);
        try {
            const r = await tmdb("/search/tv?query=" + encodeURIComponent(n.name) + "&page=1");
            const hit = (r.results || []).find(x => norm(x.name) === key || norm(x.original_name) === key);
            if (hit) { out.push({ id: hit.id, base: hit }); }
        } catch (e) { /* ignore */ }
        if (out.length >= 15) { break; }
    }
    return out;
}

async function newCandidates() {
    const d = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const r = await tmdb("/discover/tv?sort_by=popularity.desc&first_air_date.gte=" + d + "&first_air_date.lte=" + today() + "&page=1");
    return (r.results || []).slice(0, 15).map(x => ({ id: x.id, base: x }));
}

// 3) random good series (popular, well rated, not talk shows / news / reality / soaps)
async function randomCandidates() {
    const pages = [1 + Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 12)];
    const out = [];
    for (const p of pages) {
        try {
            const r = await tmdb("/discover/tv?sort_by=popularity.desc&vote_average.gte=7.3&vote_count.gte=400&without_genres=10763,10767,10764,10766&page=" + p);
            (r.results || []).forEach(x => out.push({ id: x.id, base: x }));
        } catch (e) { /* ignore */ }
    }
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = out[i]; out[i] = out[j]; out[j] = t; }
    return out.slice(0, 20);
}

// SubDL: which episodes (or the film) have a subtitle in English or one of the other languages the site can translate
const AV_LANGS = "EN,BR_PT,PT,ES,FR,DE,IT,NL,TR,ID,AR,PL,RU";
async function subdlPage(key, imdb, kind, season, page) {
    const u = new URL("https://api.subdl.com/api/v1/subtitles");
    u.searchParams.set("api_key", key); u.searchParams.set("imdb_id", imdb); u.searchParams.set("languages", AV_LANGS);
    u.searchParams.set("subs_per_page", "30"); u.searchParams.set("unpack", "1"); u.searchParams.set("client", "custom_integration");
    u.searchParams.set("type", kind === "movie" ? "movie" : "tv");
    if (season) { u.searchParams.set("season_number", String(season)); }
    if (page > 1) { u.searchParams.set("page", String(page)); }
    const r = await fetch(u.toString(), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(9000) });
    const d = await r.json().catch(() => null);
    if (!d || d.status === false) { return { subs: [], error: true }; }
    return { subs: Array.isArray(d.subtitles) ? d.subtitles : [] };
}
function epOf(file, sub) {
    let fe = Number(file && file.episode) || 0;
    if (!fe) {
        const nm = String((file && file.name) || "") + " " + String((file && file.release_name) || (sub && sub.release_name) || "");
        const m = nm.match(/s\d{1,2}[\s._-]*e(\d{1,3})/i) || nm.match(/\b\d{1,2}x(\d{2,3})\b/i) || nm.match(/(?:^|[^a-z0-9])e(?:p(?:isode)?)?[\s._-]?(\d{1,3})(?![a-z0-9])/i);
        if (m) { fe = Number(m[1]) || 0; }
    }
    return fe;
}
async function subdlAvail(item) {
    const key = process.env.SUBDL_API_KEY;
    if (!key) { return { error: "SUBDL_API_KEY is missing" }; }
    try {
        if (item.type === "movie") {
            const r = await subdlPage(key, item.imdb, "movie", 0, 1);
            if (r.error) { return { error: "SubDL did not answer" }; }
            return { total: 1, avail: r.subs.length ? 1 : 0, seasons: [] };
        }
        const t = today();
        const seasons = (item.seasons || []).filter(se => !(se.air && se.air > t) && Number(se.n) > 0);
        const res = [];
        let partial = false, failed = 0;
        const doSeason = async (se) => {
            const have = new Set();
            for (let page = 1; page <= 4; page++) {
                const r = await subdlPage(key, item.imdb, "tv", se.s, page);
                if (r.error) { failed++; break; }
                r.subs.forEach(sb => {
                    const files = Array.isArray(sb.unpack_files) && sb.unpack_files.length ? sb.unpack_files : [{ episode: sb.episode }];
                    files.forEach(f => { const e = epOf(f, sb); if (e >= 1 && e <= se.n) { have.add(e); } });
                });
                if (r.subs.length < 30) { break; }
                if (page === 4) { partial = true; }
            }
            res.push({ s: se.s, n: se.n, have: have.size });
        };
        const queue = seasons.slice();
        await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) { await doSeason(queue.shift()); } }));
        if (failed && failed === seasons.length) { return { error: "SubDL did not answer" }; }
        res.sort((a, b) => a.s - b.s);
        return { total: seasons.reduce((n, se) => n + Number(se.n), 0), avail: res.reduce((n, x) => n + x.have, 0), seasons: res, partial };
    } catch (e) { return { error: "SubDL check failed" }; }
}

module.exports = async function autoq(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const act = String(q(req).autoq || "");
    try {
        if (!isAdmin(req)) { return res.status(401).json({ error: "Unauthorized" }); }
        if (!hasRedis()) { return res.status(503).json({ error: "Database not connected" }); }
        const b = req.body && typeof req.body === "object" ? req.body : {};

        if (act === "get" && req.method === "GET") {
            const [{ list, meta }, have] = await Promise.all([readList(), readyEpisodes()]);
            const out = list.map(it => Object.assign({ type: it.type === "movie" ? "movie" : "tv", imdb: it.imdb, tmdb: it.tmdb, title: it.title, year: it.year, poster: it.poster, src: it.src, added: it.added }, progress(it, have)));
            return res.status(200).json({ meta, list: out });
        }

        // films for the daily run: group "new" = recent releases (any rating), group "old" = older films rated 5+.
        // They are not on the Ready list / in the list yet; the runner then checks the Sinhala sites and takes 4 new + 1 old.
        if (act === "candidates" && req.method === "GET" && q(req).kind === "movie") {
            const [{ list }, have] = await Promise.all([readList(), readyEpisodes()]);
            const known = new Set(list.map(x => x.imdb).concat(Object.keys(have)));
            const dayStr = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
            const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; } return a; };
            const grab = async (urls) => {
                const pool = [];
                for (const u of urls) {
                    try { ((await tmdb(u)).results || []).forEach(x => { if (!pool.some(y => y.id === x.id)) { pool.push({ id: x.id, base: x }); } }); } catch (e) { /* ignore */ }
                }
                return shuffle(pool);
            };
            // recent: released 20 to 150 days ago (a new film needs its digital release before an English subtitle exists)
            const recent = await grab([1, 2, 3].map(p => "/discover/movie?sort_by=popularity.desc&with_original_language=en&without_genres=99,10770&vote_count.gte=15&primary_release_date.gte=" + dayStr(150) + "&primary_release_date.lte=" + dayStr(20) + "&page=" + p));
            // older: released more than 2 years ago, TMDB rating 5+, popular enough to have a subtitle
            const older = await grab([1 + Math.floor(Math.random() * 20), 1 + Math.floor(Math.random() * 20)].map(p => "/discover/movie?sort_by=popularity.desc&with_original_language=en&without_genres=99,10770&vote_average.gte=5&vote_count.gte=300&primary_release_date.lte=" + dayStr(730) + "&page=" + p));
            const items = [];
            const subdlKey = process.env.SUBDL_API_KEY || "";
            const fill = async (pool, group, max) => {
                let n = 0;
                for (let i = 0; i < pool.length && n < max; i += 8) {
                    // both groups (new and old) must have a subtitle on SubDL (English or another language the site can translate);
                    // only a clear "none" drops a film, if SubDL does not answer the film is kept
                    const batch = await Promise.all(pool.slice(i, i + 8).map(async p => {
                        const d = await movieDetail(p.id, "random", p.base).catch(() => null);
                        if (!d || known.has(d.imdb)) { return null; }
                        if (subdlKey) {
                            const r = await subdlPage(subdlKey, d.imdb, "movie", 0, 1).catch(() => ({ error: true, subs: [] }));
                            if (!r.error && !r.subs.length) { return null; }
                            d.subdl = r.error ? null : true;
                        }
                        return d;
                    }));
                    batch.forEach(d => { if (d && n < max && !items.some(x => x.imdb === d.imdb)) { items.push(Object.assign(d, { group })); n++; } });
                }
            };
            await fill(recent, "new", 20);
            await fill(older, "old", 12);
            return res.status(200).json({ items });
        }

        if (act === "candidates" && req.method === "GET") {
            const [{ list }, have] = await Promise.all([readList(), readyEpisodes()]);
            const known = new Set(list.map(x => x.imdb).concat(Object.keys(have)));
            const picks = [];
            const addAll = (arr, src) => arr.forEach(c => picks.push({ id: c.id, base: c.base, src }));
            const [dem, nw, rnd] = await Promise.all([demandCandidates().catch(() => []), newCandidates().catch(() => []), randomCandidates().catch(() => [])]);
            addAll(dem, "demand"); addAll(nw, "new"); addAll(rnd, "random");
            const seen = new Set(), uniq = [];
            picks.forEach(p => { if (!seen.has(p.id)) { seen.add(p.id); uniq.push(p); } });
            const items = [];
            for (let i = 0; i < uniq.length && items.length < 40; i += 8) {
                const batch = await Promise.all(uniq.slice(i, i + 8).map(p => detailOf(p.id, p.src, p.base).catch(() => null)));
                batch.forEach(d => { if (d && !known.has(d.imdb) && !items.some(x => x.imdb === d.imdb)) { items.push(d); } });
            }
            return res.status(200).json({ items });
        }

        // how much of one title SubDL really has (any language we can translate), checked live and kept for 12 hours
        if (act === "avail" && req.method === "GET") {
            const imdb = String(q(req).imdb || "").replace(/[^a-z0-9]/gi, "").slice(0, 20);
            if (!imdb) { return res.status(400).json({ error: "imdb is missing" }); }
            const ck = "aq:av:" + imdb;
            if (!q(req).refresh) {
                const [c] = await redis([["GET", ck]]);
                const cv = parse(c);
                if (cv && Date.now() - cv.t < 12 * 3600e3) { return res.status(200).json(cv); }
            }
            const { list } = await readList();
            let item = list.find(x => x.imdb === imdb);
            if (!item && (q(req).kind === "movie" || q(req).seasons)) {          // a Discover title: kind=movie, or seasons=1:10:2020-01-01,2:8:2021-02-02
                item = { imdb, type: q(req).kind === "movie" ? "movie" : "tv", seasons: String(q(req).seasons || "").split(",").slice(0, 40).map(x => { const [s, n, air] = x.split(":"); return { s: Number(s) || 0, n: Number(n) || 0, air: /^\d{4}-\d{2}-\d{2}$/.test(air || "") ? air : "" }; }).filter(x => x.s > 0 && x.n > 0) };
            }
            if (!item) { return res.status(404).json({ error: "Not in the list" }); }
            const out = Object.assign({ t: Date.now() }, await subdlAvail(item));
            if (!out.error) { await redis([["SET", ck, JSON.stringify(out), "EX", 12 * 3600]]); }
            return res.status(out.error ? 502 : 200).json(out);
        }

        if (act === "subdl" && req.method === "GET") { return res.status(200).json(await require("./_subdl.js").usage()); }

        if (act === "find" && req.method === "GET") {
            const text = String(q(req).q || "").trim().slice(0, 80);
            if (text.length < 2) { return res.status(400).json({ error: "Type at least 2 letters" }); }
            const { list } = await readList();
            const film = q(req).kind === "movie";
            let ids = [];
            if (imdbOk(text)) {
                const f = await tmdb("/find/" + text + "?external_source=imdb_id");
                ids = ((film ? f.movie_results : f.tv_results) || []).map(x => ({ id: x.id, base: x }));
            } else {
                const r = await tmdb("/search/" + (film ? "movie" : "tv") + "?query=" + encodeURIComponent(text) + "&page=1");
                ids = (r.results || []).slice(0, 8).map(x => ({ id: x.id, base: x }));
            }
            const det = await Promise.all(ids.map(p => (film ? movieDetail(p.id, "manual", p.base) : detailOf(p.id, "manual", p.base, true)).catch(() => null)));
            const items = det.filter(Boolean).map(d => Object.assign(d, { inList: list.some(l => l.imdb === d.imdb) }));
            return res.status(200).json({ items, hidden: ids.length - items.length });
        }

        // Admin "Discover" tab: browse TMDB lists of films / series that are not in the list or the Ready store yet.
        // list = trending | popular | toprated | new ; lang = en | any ; page = 1..5.  The admin page then checks the Sinhala sites per title.
        if (act === "discover" && req.method === "GET") {
            const film = q(req).kind === "movie";
            const kind = film ? "movie" : "tv";
            const lst = ["trending", "popular", "toprated", "new"].includes(q(req).list) ? q(req).list : "trending";
            const page = Math.min(5, Math.max(1, Number(q(req).page) || 1));
            const en = q(req).lang !== "any";
            const dayStr = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
            const lg = en ? "&with_original_language=en" : "";
            let url;
            if (lst === "trending") { url = "/trending/" + kind + "/week?page=" + page; }
            else if (lst === "popular") { url = "/discover/" + kind + "?sort_by=popularity.desc&vote_count.gte=100&without_genres=99,10763,10767,10764,10766,10770" + lg + "&page=" + page; }
            else if (lst === "toprated") { url = "/discover/" + kind + "?sort_by=vote_average.desc&vote_count.gte=1500&without_genres=99,10763,10767,10764,10766,10770" + lg + "&page=" + page; }
            else { url = film
                ? "/discover/movie?sort_by=popularity.desc&vote_count.gte=15&without_genres=99,10770" + lg + "&primary_release_date.gte=" + dayStr(150) + "&primary_release_date.lte=" + dayStr(20) + "&page=" + page
                : "/discover/tv?sort_by=popularity.desc&without_genres=10763,10767,10764,10766" + lg + "&first_air_date.gte=" + dayStr(90) + "&first_air_date.lte=" + today() + "&page=" + page; }
            const [{ list }, have] = await Promise.all([readList(), readyEpisodes()]);
            const r = await tmdb(url);
            let base = (r.results || []).filter(x => !en || lst !== "trending" || x.original_language === "en");
            base = base.slice(0, 20);
            const det = [];
            for (let i = 0; i < base.length; i += 8) {
                const batch = await Promise.all(base.slice(i, i + 8).map(x => (film ? movieDetail(x.id, "manual", x) : detailOf(x.id, "manual", x)).catch(() => null)));
                batch.forEach((d, k) => { if (d) { d.rating = Math.round((Number(base[i + k].vote_average) || 0) * 10) / 10; det.push(d); } });
            }
            const items = det.filter(d => !have[d.imdb]).map(d => Object.assign(d, { inList: list.some(l => l.imdb === d.imdb) }));
            return res.status(200).json({ items, page, totalPages: Math.min(5, Number(r.total_pages) || 1), skipped: det.length - items.length });
        }

        if (act === "add" && req.method === "POST") {
            const { list } = await readList();
            let added = 0, pruned = 0;
            const fresh = [];
            // the list is full (MAX_LIST): drop the oldest FINISHED entries (everything translated, nothing waiting) to make room.
            // They stay on the Ready list; only the work queue forgets them.
            const incoming = Math.min((Array.isArray(b.items) ? b.items : []).length, 30);
            if (list.length + incoming > MAX_LIST) {
                const have = await readyEpisodes();
                const finished = list.filter(it => { const p = progress(it, have); return p.total > 0 && p.done === p.total && !p.todo.length && !p.skipped; })
                    .sort((a, c) => (a.added || 0) - (c.added || 0));
                finished.slice(0, list.length + incoming - MAX_LIST).forEach(it => { list.splice(list.indexOf(it), 1); pruned++; });
            }
            (Array.isArray(b.items) ? b.items : []).slice(0, 30).forEach(x => {
                if (!imdbOk(x && x.imdb) || list.some(l => l.imdb === x.imdb) || fresh.some(l => l.imdb === x.imdb) || list.length + fresh.length >= MAX_LIST) { return; }
                const film = x.type === "movie";
                const seasons = film ? [] : (Array.isArray(x.seasons) ? x.seasons : []).slice(0, 60)
                    .map(s => ({ s: Number(s.s) || 0, n: Math.min(Number(s.n) || 0, 300), air: String(s.air || "").slice(0, 10) })).filter(s => s.s > 0 && s.n > 0);
                if (!film && !seasons.length) { return; }
                fresh.push({
                    type: film ? "movie" : "tv",
                    imdb: x.imdb, tmdb: Number(x.tmdb) || 0, title: clean(x.title, 100), year: clean(x.year, 8),
                    poster: /^https:\/\/[^\s"'<>]{4,300}$/.test(String(x.poster || "")) ? x.poster : "",
                    src: ["demand", "new", "random", "manual"].includes(x.src) ? x.src : "manual", added: Date.now(), seasons, skips: {}
                });
                added++;
            });
            if (b.top === true) { list.unshift(...fresh); } else { list.push(...fresh); }
            await redis([["SET", "aq:list", JSON.stringify(list)]]);
            return res.status(200).json({ ok: true, added, pruned, size: list.length });
        }

        if (act === "mark" && req.method === "POST") {
            if (!imdbOk(b.imdb)) { return res.status(400).json({ error: "Bad imdb id" }); }
            const { list } = await readList();
            const it = list.find(l => l.imdb === b.imdb);
            if (!it) { return res.status(404).json({ error: "Not in the list" }); }
            it.skips = it.skips || {};
            (Array.isArray(b.eps) ? b.eps : []).slice(0, 500).forEach(p => {
                const s = Number(p && p[0]), e = Number(p && p[1]);
                if ((s > 0 && e > 0) || (it.type === "movie" && s === 0 && e === 0)) { it.skips[s + "x" + e] = Date.now(); }
            });
            await redis([["SET", "aq:list", JSON.stringify(list)]]);
            return res.status(200).json({ ok: true });
        }

        if (act === "reorder" && req.method === "POST") {
            // b.order = imdb ids in the new order. The items named there swap among the places they already had; every other item stays where it is.
            const order = (Array.isArray(b.order) ? b.order : []).filter(imdbOk).slice(0, 500);
            const { list } = await readList();
            const byId = new Map(list.map(l => [l.imdb, l]));
            const wanted = order.filter((id, i) => byId.has(id) && order.indexOf(id) === i);
            const slots = [];
            list.forEach((l, i) => { if (wanted.includes(l.imdb)) { slots.push(i); } });
            const next = list.slice();
            slots.forEach((pos, k) => { next[pos] = byId.get(wanted[k]); });
            await redis([["SET", "aq:list", JSON.stringify(next)]]);
            return res.status(200).json({ ok: true, moved: wanted.length });
        }

        if (act === "drop" && req.method === "POST") {
            if (!imdbOk(b.imdb)) { return res.status(400).json({ error: "Bad imdb id" }); }
            const { list } = await readList();
            await redis([["SET", "aq:list", JSON.stringify(list.filter(l => l.imdb !== b.imdb))]]);
            return res.status(200).json({ ok: true });
        }

        if (act === "dropdone" && req.method === "POST") {
            // remove every series / film that is completely translated
            const [{ list }, have] = await Promise.all([readList(), readyEpisodes()]);
            const keep = list.filter(it => { const p = progress(it, have); return !(p.total > 0 && p.done >= p.total); });
            await redis([["SET", "aq:list", JSON.stringify(keep)]]);
            return res.status(200).json({ ok: true, removed: list.length - keep.length });
        }

        if (act === "unskip" && req.method === "POST") {
            // forget the "no English subtitle" marks (all series, or one) so the runner tries those episodes again
            const { list } = await readList();
            let n = 0;
            list.forEach(l => { if (l.skips && (!b.imdb || l.imdb === b.imdb)) { n += Object.keys(l.skips).length; delete l.skips; } });
            await redis([["SET", "aq:list", JSON.stringify(list)]]);
            return res.status(200).json({ ok: true, cleared: n });
        }

        if (act === "newlist" && req.method === "GET") {
            return res.status(200).json({ items: await newItems() });
        }

        if (act === "newscan" && req.method === "GET") {
            const r = await scanNewBatch(Number(q(req).since) || (Date.now() - 20 * 36e5));
            return res.status(200).json(Object.assign(r, { items: await newItems() }));
        }

        if (act === "gaps" && req.method === "GET") {
            // the "New episodes & seasons" list comes first. When "Run new list" started this run (aq:gapnew), only that list is worked.
            const [onlyNew] = await redis([["GET", "aq:gapnew"]]);
            const fresh = await newItems().catch(() => []);
            const freshJobs = fresh.filter(x => x.eps.length).map(x => ({ imdb: x.imdb, title: x.title, year: x.year, poster: x.poster, eps: x.eps }));
            if (onlyNew) { return res.status(200).json({ items: freshJobs, checked: 0, left: 0, dbg: { newOnly: true } }); }
            // Ready series with HOLES (episodes that had no English subtitle when the series was done). Looks at a few series per call, oldest check first.
            const n = Math.min(Math.max(Number(q(req).series) || 6, 1), 8);
            const [flat, gflat] = await redis([["HGETALL", "rdy:idx"], ["HGETALL", "aq:gap"]]);
            const gst = {};
            for (let i = 0; gflat && i < gflat.length; i += 2) { gst[gflat[i]] = parse(gflat[i + 1]) || {}; }
            const tv = [];
            for (let i = 0; flat && i < flat.length; i += 2) { const m = parse(flat[i + 1]); if (m && m.type === "tv" && imdbOk(flat[i])) { tv.push({ imdb: flat[i], m }); } }
            const now = Date.now(), t = today();
            const due = tv.filter(x => !(gst[x.imdb] && now - (gst[x.imdb].chk || 0) < GAP_CHECK_DAYS * 864e5))
                .sort((a, c) => ((gst[a.imdb] && gst[a.imdb].chk) || 0) - ((gst[c.imdb] && gst[c.imdb].chk) || 0));
            const batch = due.slice(0, n), items = [];
            const dbg = { tv: tv.length, due: due.length, err: "", few: 0, full: 0 };
            await Promise.all(batch.map(async x => {
                const st = gst[x.imdb] = gst[x.imdb] || {};
                try {
                    if (!st.tmdb) { const f = await tmdb("/find/" + x.imdb + "?external_source=imdb_id"); st.tmdb = f.tv_results && f.tv_results[0] ? f.tv_results[0].id : -1; }
                    if (st.tmdb > 0) {
                        const d = await tmdb("/tv/" + st.tmdb);
                        const have = new Set(Object.keys(x.m.eps || {}));
                        const seasons = seasonsOf(d).filter(se => !(se.air && se.air > t));
                        const total = seasons.reduce((a, se) => a + se.n, 0);
                        const fullSeason = seasons.some(se => { for (let e = 1; e <= se.n; e++) { if (!have.has(se.s + "x" + e)) { return false; } } return true; });      // a whole season is in the library: a new season of it is a gap job even when it is bigger
                        const enough = have.size >= total * 0.5 || fullSeason;
                        if (!enough) { dbg.few++; } else if (total > MAX_EPISODES || total <= 0) { dbg.full++; }
                        if (total > 0 && total <= MAX_EPISODES && enough) {          // mostly finished: only the holes; a series with a few episodes done is not a "gap" job
                            const miss = [];
                            const holey = seasons.filter(se => { for (let e = 1; e <= se.n; e++) { if (!have.has(se.s + "x" + e)) { return true; } } return false; });
                            await Promise.all(holey.slice(0, 12).map(async se => {
                                let eps = null;
                                try { const sd = await tmdb("/tv/" + st.tmdb + "/season/" + se.s); eps = (sd.episodes || []).filter(ep => ep.air_date && ep.air_date <= t).map(ep => ep.episode_number); } catch (e) { /* next time */ }
                                (eps || []).forEach(e => {
                                    const key = se.s + "x" + e;
                                    if (have.has(key)) { return; }
                                    const tr = st.tries && st.tries[key];
                                    if (tr && (tr.n >= GAP_MAX_TRIES || now - tr.at < GAP_RETRY_DAYS * 864e5)) { return; }
                                    miss.push([se.s, e]);
                                });
                            }));
                            if (miss.length) { items.push({ imdb: x.imdb, title: x.m.t || x.m.title || "", year: x.m.y || x.m.year || "", poster: x.m.p || x.m.poster || "", eps: miss.sort((a, c) => a[0] - c[0] || a[1] - c[1]).slice(0, 60) }); }
                        }
                    }
                    st.chk = now;
                } catch (e) { dbg.err = String(e && e.message || e).slice(0, 120); /* TMDB hiccup: this series is looked at again on the next call */ }
            }));
            const cmds = batch.filter(x => gst[x.imdb].chk === now).map(x => ["HSET", "aq:gap", x.imdb, JSON.stringify(gst[x.imdb])]);
            if (cmds.length) { await redis(cmds); }
            const merged = freshJobs.map(j => Object.assign({}, j));       // new episodes / seasons first, then the holes (no duplicates)
            items.forEach(it => {
                const m = merged.find(x => x.imdb === it.imdb);
                if (!m) { merged.push(it); return; }
                const seen = new Set(m.eps.map(p => p[0] + "x" + p[1]));
                it.eps.forEach(p => { if (!seen.has(p[0] + "x" + p[1])) { m.eps.push(p); } });
            });
            return res.status(200).json({ items: merged, checked: batch.length, left: due.length - batch.length, dbg });
        }

        if (act === "gapmark" && req.method === "POST") {
            if (!imdbOk(b.imdb)) { return res.status(400).json({ error: "Bad imdb id" }); }
            const st = parse((await redis([["HGET", "aq:gap", b.imdb]]))[0]) || {};
            st.tries = st.tries || {};
            (Array.isArray(b.eps) ? b.eps : []).slice(0, 200).forEach(p => {
                const se = Number(p && p[0]), e = Number(p && p[1]);
                if (se > 0 && e > 0) { const k = se + "x" + e, tr = st.tries[k] || { n: 0 }; tr.n++; tr.at = Date.now(); st.tries[k] = tr; }
            });
            await redis([["HSET", "aq:gap", b.imdb, JSON.stringify(st)]]);
            return res.status(200).json({ ok: true });
        }

        if (act === "manual" && req.method === "POST") {      // the runner was started BY HAND (GitHub "Run workflow"): no quota reserve for ~65 min, like Admin "Run now"
            await redis([["DEL", "aq:stop"], ["SET", "aq:manual", "1", "EX", "3900"]]);
            return res.status(200).json({ ok: true });
        }
        if (act === "meta" && req.method === "POST") {
            const { meta } = await readList();
            if (b.lastRefill) { meta.lastRefill = Date.now(); }
            if (b.lastFilmRefill) { meta.lastFilmRefill = Date.now(); }
            await redis([["SET", "aq:meta", JSON.stringify(meta)]]);
            return res.status(200).json({ ok: true, meta });
        }

        return res.status(405).json({ error: "Method not allowed" });
    } catch (err) {
        return res.status(500).json({ error: "Server error" });
    }
};

// the daily cron (api/_runner-cron.js): scan some Ready series for new episodes within a time budget, and read the resulting list
module.exports.scanNew = async function scanNew(budgetMs) {
    const t0 = Date.now(), since = Date.now() - 20 * 36e5;
    let left = 1, guard = 0;
    while (left > 0 && Date.now() - t0 < budgetMs && guard++ < 12) {
        const r = await scanNewBatch(since);
        left = r.checked ? r.left : 0;
    }
    return newItems();
};
