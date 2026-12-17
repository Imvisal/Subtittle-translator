// node scripts/test-admin.js   fake Redis + fake Google: stats counters, user pings, admin panel data
"use strict";
process.env.KV_REST_API_URL = "http://redis.test";
process.env.KV_REST_API_TOKEN = "t";
process.env.ADMIN_KEY = "secret-key-123";

const db = { kv: {}, hash: {}, set: {}, list: {}, ttl: {} };
const realFetch = global.fetch;
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log("FAIL", m); } };

function run(c) {
    const [cmd, k, ...a] = c;
    switch (cmd) {
        case "GET": return db.kv[k] == null ? null : db.kv[k];
        case "SET": { const nx = a.includes("NX"); if (nx && db.kv[k] != null) return null; db.kv[k] = String(a[0]); return "OK"; }
        case "INCR": db.kv[k] = String((Number(db.kv[k]) || 0) + 1); return Number(db.kv[k]);
        case "EXPIRE": db.ttl[k] = a[0]; return 1;
        case "SADD": { const s = (db.set[k] = db.set[k] || new Set()); const had = s.has(a[0]); s.add(a[0]); return had ? 0 : 1; }
        case "SCARD": return db.set[k] ? db.set[k].size : 0;
        case "HSET": { (db.hash[k] = db.hash[k] || {})[a[0]] = a[1]; return 1; }
        case "HGET": return (db.hash[k] || {})[a[0]] == null ? null : db.hash[k][a[0]];
        case "HDEL": { const h = db.hash[k] || {}; const had = h[a[0]] != null; delete h[a[0]]; return had ? 1 : 0; }
        case "HMGET": return a.map(x => ((db.hash[k] || {})[x] == null ? null : db.hash[k][x]));
        case "EXISTS": return db.kv[k] != null ? 1 : 0;
        case "HLEN": return Object.keys(db.hash[k] || {}).length;
        case "HINCRBY": { const h = (db.hash[k] = db.hash[k] || {}); h[a[0]] = String((Number(h[a[0]]) || 0) + Number(a[1])); return Number(h[a[0]]); }
        case "HGETALL": return Object.entries(db.hash[k] || {}).flat();
        case "LPUSH": (db.list[k] = db.list[k] || []).unshift(a[0]); return db.list[k].length;
        case "LTRIM": db.list[k] = (db.list[k] || []).slice(a[0], a[1] + 1); return "OK";
        case "LRANGE": return (db.list[k] || []).slice(a[0], Number(a[1]) === -1 ? undefined : a[1] + 1);
        case "LLEN": return (db.list[k] || []).length;
        case "ZINCRBY": { const z = (db.z = db.z || {}); const m = (z[k] = z[k] || {}); m[a[1]] = (m[a[1]] || 0) + Number(a[0]); return String(m[a[1]]); }
        case "ZREVRANGE": { const m = (db.z || {})[k] || {}; return Object.entries(m).sort((x, y) => y[1] - x[1]).slice(a[0], a[1] + 1).flatMap(([n, c]) => [n, String(c)]); }
        case "SMEMBERS": return db.set[k] ? [...db.set[k]] : [];
        case "SISMEMBER": return db.set[k] && db.set[k].has(a[0]) ? 1 : 0;
        case "SREM": return db.set[k] && db.set[k].delete(a[0]) ? 1 : 0;
        case "MGET": return [k, ...a].map(x => (db.kv[x] == null ? null : db.kv[x]));
        case "DEL": [k, ...a].forEach(x => { delete db.kv[x]; delete db.list[x]; }); return 1;
        case "LREM": { const l = db.list[k] || []; const i = l.indexOf(String(a[1])); if (i >= 0) l.splice(i, 1); return i >= 0 ? 1 : 0; }
        case "PING": return "PONG";
        case "SCAN": return ["0", Object.keys(db.hash).filter(x => x.startsWith("lib:t:"))];
        default: throw new Error("unsupported " + cmd);
    }
}

const users = { "tok-visal": { localId: "uid-1", displayName: "Visal", email: "v@example.com", photoUrl: "https://lh3.example/p1.jpg", emailVerified: true },
                "tok-base": { localId: "uid-9", displayName: "Base", email: "b@example.com", emailVerified: true },
                "tok-dev1": { localId: "uid-dev1", displayName: "D1", email: "d1@example.com", emailVerified: true },
                "tok-dev2": { localId: "uid-dev2", displayName: "D2", email: "d2@example.com", emailVerified: true },
                "tok-dev3": { localId: "uid-dev3", displayName: "D3", email: "d3@example.com", emailVerified: true },
                "tok-dev4": { localId: "uid-dev4", displayName: "D4", email: "d4@example.com", emailVerified: true },
                "tok-chunk": { localId: "uid-chunk", displayName: "Chunk", email: "c@example.com", emailVerified: true },
                "tok-pro": { localId: "uid-3", displayName: "Pro", email: "p@example.com", emailVerified: true },
                "tok-nimal": { localId: "uid-2", displayName: "Nimal", email: "n@example.com", emailVerified: true } };
global.fetch = async (url, opt) => {
    if (String(url).startsWith("http://redis.test")) {
        const out = JSON.parse(opt.body).map(c => ({ result: run(c) }));
        return { ok: true, status: 200, json: async () => out };
    }
    if (String(url).includes("generativelanguage.googleapis.com/v1beta/models?")) {
        const bad = opt && opt.headers && opt.headers["x-goog-api-key"] === "bad-gemini";
        return { ok: !bad, status: bad ? 400 : 200, json: async () => ({}) };
    }
    if (String(url).includes("api.themoviedb.org")) { return { ok: true, status: 200, json: async () => ({}) }; }
    if (String(url).includes("omdbapi.com")) { return { ok: true, status: 200, json: async () => ({ Response: "True" }) }; }
    if (String(url).includes("api.subdl.com")) { return { ok: false, status: 403, json: async () => ({}) }; }
    if (String(url).includes("identitytoolkit")) {
        const u = users[JSON.parse(opt.body).idToken];
        return { ok: !!u, status: u ? 200 : 400, json: async () => ({ users: u ? [u] : [] }) };
    }
    if (String(url).includes("api.resend.com")) { global.__mails = global.__mails || []; global.__mails.push({ url: String(url), headers: opt.headers, body: JSON.parse(opt.body) }); return { ok: true, status: 200, json: async () => ({}) }; }
    if (String(url).includes("generativelanguage")) { return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) }; }
    return realFetch(url, opt);
};

const stats = require("../api/stats.js");
let ipN = 0;
function call(method, url, { headers = {}, body } = {}) {
    return new Promise(resolve => {
        const res = { code: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; },
            json(o) { resolve({ code: this.code, body: o, headers: this.headers }); }, send(b) { resolve({ code: this.code, body: b, headers: this.headers }); }, end() { resolve({ code: this.code, body: null, headers: this.headers }); } };
        const req = { method, url, headers: Object.assign({ "x-forwarded-for": "9.9.9." + (++ipN) }, headers), body, socket: {} };
        Promise.resolve(stats(req, res)).catch(e => resolve({ code: 500, body: String(e) }));
    });
}

(async () => {
    // translations: one anonymous, two from signed-in users
    await call("POST", "/api/stats", { headers: { authorization: "Bearer tok-nimal" }, body: { type: "translated", name: "Zootopia.2.2025.Sinhala.SinSubz.srt".replace(/\.srt$/, "") } });
    await call("POST", "/api/stats", { headers: { authorization: "Bearer tok-visal" }, body: { type: "translated", name: "The.Mentalist.S01E01.Sinhala.SinSubz" } });
    await call("POST", "/api/stats", { headers: { authorization: "Bearer tok-visal" }, body: { type: "translated", name: "Verity.2026.Sinhala.SinSubz" } });
    await call("POST", "/api/stats", { headers: { authorization: "Bearer tok-nimal" }, body: { type: "translated", name: "Fake.Movie.Sinhala.SinSubz" } });
    ok((await call("POST", "/api/stats", { body: { type: "translated", name: "Anonymous.Fake.Sinhala.SinSubz" } })).code === 204 && (await call("POST", "/api/stats", { headers: { authorization: "Bearer bad-token" }, body: { type: "translated", name: "Bad.Token.Sinhala.SinSubz" } })).code === 204, "anonymous / bad-token translated posts are ignored");
    await call("POST", "/api/stats", { body: { type: "synced", name: "x.synced" } });

    // user pings
    ok((await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer tok-visal" }, body: { platform: "web" } })).code === 204, "ping ok");
    ok((await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer tok-nimal" }, body: { platform: "android" } })).code === 204, "ping 2");
    ok((await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer tok-visal" }, body: { platform: "web" } })).code === 204, "second ping within 15 min is skipped");
    ok((await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer nope" } })).code === 401, "bad token refused");
    ok((await call("POST", "/api/stats?user=1", {})).code === 401, "no token refused");
    ok(Object.keys(db.hash["u:info"]).length === 2, "two accounts stored, not three");
    ok(!JSON.stringify(db).includes("uid-1"), "raw Firebase uid is never stored");

    // admin panel
    ok((await call("GET", "/api/stats?admin=1")).code === 401, "admin: no key");
    ok((await call("GET", "/api/stats?admin=1", { headers: { "x-admin-key": "wrong" } })).code === 401, "admin: wrong key");
    // ---- auto series list (api/_autoq.js) ----
    {
        const AKH = { "x-admin-key": "secret-key-123" };
        const aq = (m, a, body) => call(m, "/api/stats?autoq=" + a, { headers: AKH, body });
        ok((await call("GET", "/api/stats?autoq=get", {})).code === 401, "autoq: needs the admin key");
        const g0 = await aq("GET", "get");
        ok(g0.code === 200 && g0.body.list.length === 0, "autoq: starts empty");
        const mk = (id, t, n) => ({ imdb: id, tmdb: 1, title: t, year: "2024", src: "demand", poster: "https://image.tmdb.org/x.jpg", seasons: [{ s: 1, n: n, air: "2020-01-01" }, { s: 2, n: 2, air: "2999-01-01" }] });
        const a1 = await aq("POST", "add", { items: [mk("tt1111111", "Alpha", 3), mk("tt2222222", "Beta", 2), mk("tt1111111", "Alpha again", 3), { imdb: "bad", seasons: [] }] });
        ok(a1.body.added === 2 && a1.body.size === 2, "autoq: adds 2, ignores duplicate and bad ones");
        const g1 = (await aq("GET", "get")).body;
        ok(g1.list[0].title === "Alpha" && g1.list[0].total === 3 && g1.list[0].todo.length === 3, "autoq: order kept, future season not counted");
        // a finished episode (Ready store) is not todo any more
        await call("POST", "/api/stats?ready=put", { headers: AKH, body: { imdb: "tt1111111", title: "Alpha", type: "tv", season: 1, episode: 1, srt: "1\n00:00:01,000 --> 00:00:02,000\n" + "x".repeat(260) + "\n" } });
        const g2 = (await aq("GET", "get")).body.list[0];
        ok(g2.done === 1 && g2.todo.length === 2 && g2.todo[0][1] === 2, "autoq: done episodes are skipped (resume)");
        await aq("POST", "mark", { imdb: "tt1111111", eps: [[1, 2]] });
        const g3 = (await aq("GET", "get")).body.list[0];
        ok(g3.skipped === 1 && g3.todo.length === 1, "autoq: marked episode waits 7 days");
        await aq("POST", "drop", { imdb: "tt2222222" });
        ok((await aq("GET", "get")).body.list.length === 1, "autoq: drop works");
        await aq("POST", "meta", { lastRefill: true });
        ok(((await aq("GET", "get")).body.meta || {}).lastRefill > 0, "autoq: remembers the last refill");
        // what SubDL has: Alpha has 3 aired episodes; SubDL (mock) holds E01 + E03 as files and nothing else
        const prevF = global.fetch; let subdlCalls = 0; process.env.SUBDL_API_KEY = "k";
        global.fetch = async (u, o) => {
            if (String(u).includes("api.subdl.com")) {
                subdlCalls++;
                return { ok: true, status: 200, json: async () => ({ status: true, subtitles: [{ release_name: "Alpha.S01", full_season: true, unpack_files: [{ name: "Alpha.S01E01.srt" }, { name: "Alpha.S01E03.srt", episode: 3 }] }] }) };
            }
            return prevF(u, o);
        };
        const av = await aq("GET", "avail&imdb=tt1111111");
        ok(av.code === 200 && av.body.total === 3 && av.body.avail === 2 && av.body.seasons[0].have === 2, "autoq avail: counts the episodes SubDL has files for");
        const n1 = subdlCalls;
        await aq("GET", "avail&imdb=tt1111111");
        ok(subdlCalls === n1, "autoq avail: second ask is served from the cache");
        ok((await aq("GET", "avail&imdb=tt9999999")).code === 404, "autoq avail: not in the list");
        const dv = await aq("GET", "avail&imdb=tt7777777&seasons=1:3:2020-01-01,2:5:2999-01-01");
        ok(dv.code === 200 && dv.body.total === 3 && dv.body.avail === 2, "autoq avail: a Discover title (not in the list) is described in the URL, future season ignored");
        const dm = await aq("GET", "avail&imdb=tt8888888&kind=movie");
        ok(dm.code === 200 && dm.body.total === 1 && dm.body.avail === 1, "autoq avail: a Discover film");
        // film candidates for the daily run: new and old films both need a subtitle on SubDL
        process.env.TMDB_API_KEY = "t";
        global.fetch = async (u, o) => {
            const url = String(u);
            if (url.includes("api.themoviedb.org") && /\/discover\/movie/.test(url)) { return { ok: true, status: 200, json: async () => ({ results: /vote_average/.test(url) ? [{ id: 201, title: "Old Has Sub" }, { id: 202, title: "Old No Sub" }] : [{ id: 101, title: "Has Sub" }, { id: 102, title: "No Sub" }] }) }; }
            if (url.includes("api.themoviedb.org") && /\/movie\/(\d+)/.test(url)) { const id = Number(/\/movie\/(\d+)/.exec(url)[1]); return { ok: true, status: 200, json: async () => ({ title: "Film " + id, imdb_id: "tt555" + String(id).padStart(4, "0"), release_date: "2026-01-01" }) }; }
            if (url.includes("api.subdl.com")) { const has = /imdb_id=tt555(0101|0201)\b/.test(url); return { ok: true, status: 200, json: async () => ({ status: true, subtitles: has ? [{ release_name: "x" }] : [] }) }; }
            return prevF(u, o);
        };
        const cd = await aq("GET", "candidates&kind=movie");
        ok(cd.code === 200 && cd.body.items.length > 0 && cd.body.items.every(x => x.imdb === "tt5550101" || x.imdb === "tt5550201"), "autoq candidates: films without a SubDL subtitle are dropped (new and old)");
        ok(cd.body.items.some(x => x.group === "new") && cd.body.items.some(x => x.group === "old"), "autoq candidates: both the new and the old group are checked");
        // New episodes & seasons: Alpha has 1x1 in the Ready store; TMDB (mock) says S1 has 3 aired episodes and S2 has 2
        {
            const f0 = global.fetch; process.env.TMDB_API_KEY = "t";
            const ep = (a, b) => { const o = []; for (let i = a; i <= b; i++) { o.push({ episode_number: i, air_date: "2020-01-0" + i }); } return o; };
            global.fetch = async (u, o) => {
                const x = String(u);
                if (x.includes("api.themoviedb.org/3/find/")) { return { ok: true, status: 200, json: async () => ({ tv_results: [{ id: 77 }] }) }; }
                if (x.includes("/tv/77/season/1")) { return { ok: true, status: 200, json: async () => ({ episodes: ep(1, 3) }) }; }
                if (x.includes("/tv/77/season/2")) { return { ok: true, status: 200, json: async () => ({ episodes: ep(1, 2) }) }; }
                if (x.includes("/tv/77")) { return { ok: true, status: 200, json: async () => ({ seasons: [{ season_number: 1, episode_count: 3, air_date: "2020-01-01" }, { season_number: 2, episode_count: 2, air_date: "2020-02-01" }, { season_number: 3, episode_count: 5, air_date: "2999-01-01" }] }) }; }
                return f0(u, o);
            };
            const sc = await aq("GET", "newscan&since=" + Date.now());
            const nw = (sc.body.items || []).find(x => x.imdb === "tt1111111");
            ok(sc.code === 200 && nw && nw.eps.length >= 3 && nw.eps.some(p => p[0] === 2 && p[1] === 1) && !nw.eps.some(p => p[0] === 1 && p[1] === 1), "autoq newscan: finds aired episodes after the last one we have (a new season too), not future seasons");
            ok(!nw.eps.some(p => p[0] === 3), "autoq newscan: an unaired season is ignored");
            const nl = await aq("GET", "newlist");
            ok(nl.code === 200 && nl.body.items.some(x => x.imdb === "tt1111111"), "autoq newlist: the found series is listed");
            const gp = await aq("GET", "gaps&series=2");
            ok(gp.code === 200 && gp.body.items[0] && gp.body.items[0].imdb === "tt1111111" && gp.body.items[0].eps.some(p => p[0] === 2), "autoq gaps: the new-episodes list comes first");
            await require("../api/_google").redis([["SET", "aq:gapnew", "1"]]);
            const go = await aq("GET", "gaps&series=2");
            ok(go.body.items.length === 1 && go.body.dbg && go.body.dbg.newOnly, "autoq gaps: Run new list works only that list");
            await require("../api/_google").redis([["DEL", "aq:gapnew"]]);
            global.fetch = f0;
        }
        global.fetch = prevF;
        await call("POST", "/api/stats?ready=del", { headers: AKH, body: { imdb: "tt1111111" } });     // leave the Ready store as it was
    }
    // live log: needs the admin key, newest first
    ok((await call("GET", "/api/stats?logs=1", {})).code === 401, "logs: needs admin key");
    await require("../api/_admin.js").logEvent({ type: "test", lvl: "error", u: "tester", msg: "hello log" });
    const lgr = await call("GET", "/api/stats?logs=1", { headers: { "x-admin-key": "secret-key-123" } });
    ok(lgr.code === 200 && lgr.body && Array.isArray(lgr.body.events) && lgr.body.events[0] && lgr.body.events[0].msg === "hello log", "logs: event stored and listed");
    const r = await call("GET", "/api/stats?admin=1", { headers: { "x-admin-key": "secret-key-123" } });
    ok(r.code === 200 && r.body.enabled, "admin: right key");
    const b = r.body;
    ok(b.totals.translated === 4, "translated total 4 (got " + b.totals.translated + ")");
    ok(b.totals.users === 2, "2 users");
    ok(b.today.translated === 4 && b.today.activeUsers === 2 && b.today.newUsers === 2, "today numbers " + JSON.stringify(b.today));
    ok(b.daily.length === 14 && b.daily[13].translated === 4 && b.daily[13].synced === 1, "14 days, last = today");
    ok(b.recent.length === 4 && b.recent[0].n === "Fake Movie", "recent list newest first: " + JSON.stringify(b.recent[0]));
    const v = b.users.find(u => u.email === "v@example.com");
    ok(v && v.translated === 2 && v.name === "Visal" && v.photo.startsWith("https://"), "Visal has 2 translations and a photo");
    ok(b.users.find(u => u.email === "n@example.com").platform === "android", "platform kept");
    ok(b.totals.movies === 3 && b.totals.series === 1 && b.totals.episodes === 1, "movies/series/episodes: " + JSON.stringify(b.totals));
    ok(!JSON.stringify(b).includes("uid-"), "no raw uid in the admin answer");
    ok(r.headers["Cache-Control"] === "no-store", "admin answer is not cached");

    // the public GET still works and shows no personal data
    const pub = await call("GET", "/api/stats");
    ok(pub.code === 200 && pub.body.translated === 4 && !("users" in pub.body), "public counters unchanged");

    // ---- new panels ----
    const day = require("../api/_admin.js").dayKey(0);
    ok(b.top.all.length === 4 && b.top.all[0].c === 1, "top titles all-time: " + JSON.stringify(b.top.all));
    ok(b.top.week.some(x => x.n === "the mentalist"), "top titles week counts the series as one title");
    ok(b.platforms.web === 1 && b.platforms.android === 1 && b.platforms.windows === 0, "platform split " + JSON.stringify(b.platforms));
    ok(b.daily[13].newUsers === 2, "new accounts per day");

    // health counters (what translate.js writes) show up per day and per key
    db.hash["h:d:" + day] = { ok: "5", json: "2", salvaged: "1", quota: "1" };
    db.hash["h:k:" + day] = { "1:ok": "4", "2:ok": "1", "1:429": "3", "3:bad": "1" };
    db.hash["stats:d:" + day].libhit = "6"; db.hash["stats:d:" + day].libmiss = "2";
    let r2 = await call("GET", "/api/stats?admin=1", { headers: { "x-admin-key": "secret-key-123" } });
    const hh = r2.body.health;
    ok(hh.daily[13].ok === 5 && hh.daily[13].json === 2 && hh.daily[13].quota === 1 && hh.daily[13].salvaged === 1, "health daily " + JSON.stringify(hh.daily[13]));
    const k1 = hh.keys.find(k => k.n === 1), k3 = hh.keys.find(k => k.n === 3);
    ok(k1.ok === 4 && k1.today === 4 && k1.q429 === 3 && k3.bad === 1, "per-key health " + JSON.stringify(hh.keys));
    ok(r2.body.daily[13].libHit === 6 && r2.body.daily[13].libMiss === 2, "library hit/miss per day");

    // inbox + comments
    db.list["contact:msgs"] = [JSON.stringify({ id: "m1", t: new Date().toISOString(), name: "Kasun", email: "k@example.com", message: "hello admin" })];
    db.list["cm:ids"] = ["c1"]; db.kv["cm:c:c1"] = JSON.stringify({ id: "c1", t: Date.now(), name: "Nimal", text: "nice site", film: "Verity", uid: "uid-2" });
    r2 = await call("GET", "/api/stats?admin=1", { headers: { "x-admin-key": "secret-key-123" } });
    ok(r2.body.inbox.total === 1 && r2.body.inbox.unread === 1 && r2.body.inbox.recent[0].text === "hello admin", "inbox unread " + JSON.stringify(r2.body.inbox));
    ok(r2.body.comments.length === 1 && r2.body.comments[0].text === "nice site", "latest comments");
    const AK = { "x-admin-key": "secret-key-123" };
    ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "inboxSeen" } })).code === 200, "inboxSeen");
    await new Promise(r => setTimeout(r, 5));
    r2 = await call("GET", "/api/stats?admin=1", { headers: AK });
    ok(r2.body.inbox.unread === 0, "after inboxSeen nothing is unread");

    // admin actions need the key; block / unblock / delete comment
    ok((await call("POST", "/api/stats?admin=1", { body: { action: "block", id: "a".repeat(24) } })).code === 401, "action without key refused");
    ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "block", id: "nope" } })).code === 400, "bad id refused");
    const nk = r2.body.users.find(u => u.email === "n@example.com").k;
    ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "block", id: nk } })).code === 200, "block");
    r2 = await call("GET", "/api/stats?admin=1", { headers: AK });
    ok(r2.body.users.find(u => u.email === "n@example.com").blocked === true, "user shows as blocked");
    ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "unblock", id: nk } })).code === 200, "unblock");
    ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "deleteComment", id: "c1" } })).code === 200, "delete comment");
    ok(db.kv["cm:c:c1"] == null && !(db.list["cm:ids"] || []).includes("c1"), "comment really removed");

    // health check button (fake Google / TMDB / OMDb / SubDL)
    process.env.GEMINI_API_KEY = "good-gemini"; process.env.GEMINI_API_KEY_2 = "bad-gemini";
    process.env.TMDB_API_KEY = "t"; process.env.OMDB_API_KEY = "o"; process.env.SUBDL_API_KEY = "s";
    ok((await call("GET", "/api/stats?health=1")).code === 401, "health needs the key");
    const hc = await call("GET", "/api/stats?health=1", { headers: AK });
    const byName = Object.fromEntries((hc.body.results || []).map(x => [x.name, x]));
    ok(hc.code === 200 && byName["Gemini key #1"].ok && !byName["Gemini key #2"].ok, "gemini keys checked separately");
    ok(byName["TMDB"].ok && byName["OMDb"].ok && !byName["SubDL"].ok && byName["Redis database"].ok, "other services checked");
    ok(!JSON.stringify(hc.body).includes("good-gemini") && !JSON.stringify(hc.body).includes("bad-gemini"), "keys never appear in the answer");

    // ---- announcements from the panel ----
    {
        const A = { "x-admin-key": "secret-key-123" };
        const act = body => call("POST", "/api/stats?admin=1", { headers: A, body });
        ok((await call("GET", "/api/stats?announcement=1")).body.enabled === false, "no announcement yet");
        ok((await call("POST", "/api/stats?admin=1", { body: { action: "announce", announcement: { id: "a1", title: "Hi" } } })).code === 401, "announce needs the key");
        ok((await act({ action: "announce", announcement: { id: "bad id!", title: "Hi" } })).code === 400, "bad id refused");
        ok((await act({ action: "announce", announcement: { id: "a1", title: "Hi", image: "http://x.com/a.png" } })).code === 400, "http image refused");
        ok((await act({ action: "announce", announcement: { id: "a1" } })).code === 400, "empty message refused");
        ok((await act({ action: "announce", announcement: { id: "tg-10", title: "Join us", body: "Telegram", url: "https://t.me/sinsubz", platforms: ["android", "bogus"], expires: "2026-12-31" } })).code === 200, "announcement saved");
        const pub = await call("GET", "/api/stats?announcement=1");
        ok(pub.body.enabled === true && pub.body.id === "tg-10" && pub.body.platforms.join() === "android" && /s-maxage/.test(pub.headers["Cache-Control"]), "public announcement served: " + JSON.stringify(pub.body));
        const ov = (await call("GET", "/api/stats?admin=1", { headers: A })).body;
        ok(ov.announcement && ov.announcement.id === "tg-10", "panel gets the current announcement");
        await act({ action: "announceStop" });
        ok((await call("GET", "/api/stats?announcement=1")).body.enabled === false, "announcement stopped");
    }

    // ---- Gemini quota estimate ----
    {
        process.env.GEMINI_API_KEY = "k1"; process.env.GEMINI_API_KEY_2 = "k2";
        const day = require("../api/_admin.js").pacificDay();
        db.hash["q:" + day] = { "1": "250", "2": "10", "2:x": "1" };
        process.env.GEMINI_DAILY_LIMIT = "1000";
        const q = (await call("GET", "/api/stats?admin=1", { headers: { "x-admin-key": "secret-key-123" } })).body.quota;
        ok(q.keys.length === 2 && q.keys[0].left === 75 && q.keys[0].used === 250, "key 1: 250 of 1000 used -> 75% left " + JSON.stringify(q.keys[0]));
        ok(q.keys[1].exhausted && q.keys[1].left === 0, "key 2: Google said finished -> 0%");
        ok(q.resetAt > Date.now() && q.resetAt - Date.now() <= 86400e3, "reset time is within a day");
    }

    // ---- daily limit: 2 films + 5 episodes per user ----
    {
        const translate = require("../api/translate.js");
        const t = (job, headers) => new Promise(resolve => {
            const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
            translate({ method: "POST", url: "/api/translate", headers: Object.assign({ "x-forwarded-for": "6.6.6.6", authorization: "Bearer tok-base" }, headers), body: { subtitles: [{ number: 1, timestamp: "00:00:01,000 --> 00:00:02,000", text: "Hi" }], job }, socket: {} }, res);
        });
        const lim = r => r.code === 429 && r.body.code === "DAILY_LIMIT";
        ok(!lim(await t("Movie.One.2025.Sinhala.SinSubz")), "film 1 allowed");
        ok(!lim(await t("Movie.One.2025")), "same film again (more chunks / re-run) still allowed");
        ok(!lim(await t("Movie.Two.2025")), "film 2 allowed");
        const third = await t("Movie.Three.2025");
        ok(lim(third) && /2 films and 5 TV episodes/.test(third.body.error), "film 3 refused: " + JSON.stringify(third.body));
        ok(!lim(await t("Movie.Two.2025")), "film 2 can still be continued after the limit");
        for (let i = 1; i <= 5; i++) { ok(!lim(await t("Show.S01E" + String(i).padStart(2, "0"))), "episode " + i + " allowed"); }
        ok(lim(await t("Show.S01E06")), "episode 6 refused");
        // counted only when every chunk is done
        const prevFetch = global.fetch;
        const gBody = JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ translations: [{ index: 0, text: "\u0dc4\u0dd9\u0dbd\u0ddd" }] }) }] } }] });
        global.fetch = async (u, o) => (/generativelanguage.*generateContent/.test(String(u)) ? { ok: true, status: 200, text: async () => gBody, json: async () => JSON.parse(gBody) } : prevFetch(u, o));
        const tc = (job, idx, total) => new Promise(resolve => {
            const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
            translate({ method: "POST", url: "/api/translate", headers: { "x-forwarded-for": "6.6.9.9", authorization: "Bearer tok-chunk" }, body: { subtitles: [{ number: 1, timestamp: "00:00:01,000 --> 00:00:02,000", text: "Hi" }], job, chunk: idx, chunks: total }, socket: {} }, res);
        });
        const meUsed = async () => { const m = await call("GET", "/api/stats?me=1", { headers: { authorization: "Bearer tok-chunk", "x-forwarded-for": "6.6.9.9" } }); return m.body.usedMovies; };
        await tc("Half.Film.2025", 1, 3); await tc("Half.Film.2025", 2, 3);
        ok(await meUsed() === 0, "unfinished film is not counted yet: " + (await meUsed()));
        await tc("Half.Film.2025", 3, 3);
        await tc("Half.Film.2025", 3, 3);
        ok(await meUsed() === 1, "finished film counted once");
        await tc("Half.Film.2025", 1, 3); await tc("Half.Film.2025", 2, 3); await tc("Half.Film.2025", 3, 3);
        ok(await meUsed() === 1, "re-running the same film does not count twice");
        // another Google account on the SAME device / IP does not get a fresh count
        const td = (tok, job, ip, dev) => new Promise(resolve => {
            const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
            translate({ method: "POST", url: "/api/translate", headers: { "x-forwarded-for": ip, authorization: "Bearer " + tok, "x-sinsubz-device": dev }, body: { subtitles: [{ number: 1, timestamp: "00:00:01,000 --> 00:00:02,000", text: "Hi" }], job }, socket: {} }, res);
        });
        const DEV = "device-aaaaaaaaaaaaaaaa";
        ok(!lim(await td("tok-dev1", "DevFilm.A", "7.7.1.1", DEV)) && !lim(await td("tok-dev1", "DevFilm.B", "7.7.1.1", DEV)), "account 1: 2 films");
        ok(!lim(await td("tok-dev2", "DevFilm.C", "7.7.1.2", DEV)), "account 2 on the same device: 3rd film on the device still allowed");
        ok(lim(await td("tok-dev3", "DevFilm.D", "7.7.1.3", DEV)), "account 3 on the same device is refused (device cap 3 films)");
        ok(!lim(await td("tok-dev3", "DevFilm.D", "7.7.1.3", "device-bbbbbbbbbbbbbbbb")), "a different device is fine");
        ok(lim(await td("tok-dev1", "DevFilm.E", "7.7.1.1", "device-cccccccccccccccc")) , "same account is still limited on a new device");
        global.fetch = prevFetch;
        ok(!lim(await t("Movie.One.2025", { "x-forwarded-for": "6.6.6.7" })), "another visitor has their own count");
        ok(!lim(await t("Movie.Five", { authorization: "Bearer tok-nimal", "x-forwarded-for": "6.6.6.8" })), "signed-in film 1");
        await t("Movie.Six", { authorization: "Bearer tok-nimal", "x-forwarded-for": "6.6.6.9" });
        ok(lim(await t("Movie.Seven", { authorization: "Bearer tok-nimal", "x-forwarded-for": "6.6.6.10" })), "signed-in account is counted across different IPs");
        ok(!lim(await t("Movie.Eight", { authorization: "Bearer tok-visal", "x-forwarded-for": "6.6.6.11" })), "other account fine");

        // ---- replies + notifications ----
        {
            const ukPro = require("../api/_admin.js").uidKeyOf("uid-3");
            db.list["contact:msgs"].unshift(JSON.stringify({ id: "m2", t: new Date().toISOString(), name: "Pro", email: "p@example.com", message: "my question about premium", uk: ukPro }));
            const nt = (method, tok, body) => call(method, "/api/stats?notif=1", { headers: tok ? { authorization: "Bearer " + tok } : {}, body });
            ok((await nt("GET", null)).body.signedIn === false, "notifications: signed-out gets nothing");
            ok((await call("POST", "/api/stats?admin=1", { body: { action: "reply", id: "m2", text: "hi" } })).code === 401, "reply needs the admin key");
            ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "reply", id: "m1", text: "hello" } })).code === 409, "old message without an account cannot be answered in-app");
            ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "reply", id: "m2", text: "x" } })).code === 400, "too short reply refused");
            ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "reply", id: "m2", text: "Thanks! It is fixed now." } })).code === 200, "reply sent");
            let n1 = (await nt("GET", "tok-pro")).body;
            ok(n1.unread === 1 && n1.items[0].type === "reply" && n1.items[0].body === "Thanks! It is fixed now." && /premium/.test(n1.items[0].quote), "user sees the reply as 1 unread notification: " + JSON.stringify(n1).slice(0, 160));
            ok((await nt("GET", "tok-visal")).body.unread === 0, "another user sees nothing");
            await nt("POST", "tok-pro", { action: "seen" });
            ok((await nt("GET", "tok-pro")).body.unread === 0, "opening the list marks it read");
            await new Promise(r => setTimeout(r, 15));
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "reply", id: "m2", text: "One more thing." } });
            n1 = (await nt("GET", "tok-pro")).body;
            ok(n1.unread === 1 && n1.items.length === 2, "a new reply is unread again");
            await nt("POST", "tok-pro", { action: "clear" });
            n1 = (await nt("GET", "tok-pro")).body;
            ok(n1.items.length === 0 && n1.unread === 0, "clear empties the list");
        }
        // ---- premium ----
        {
            const pk = require("crypto").createHash("sha256").update("uid-3").digest("hex").slice(0, 24);
            const meCall = tok => call("GET", "/api/stats?me=1", { headers: tok ? { authorization: "Bearer " + tok } : {} });
            let m = await meCall("tok-pro");
            ok(m.code === 200 && m.body.premium === false && m.body.movies === 2, "free plan shows 2 films: " + JSON.stringify(m.body));
            ok((await meCall("")).body.signedIn === false, "me without token -> not signed in");
            ok((await call("POST", "/api/stats?admin=1", { body: { action: "premium", id: pk, days: 30 } })).code === 401, "give premium needs the admin key");
            ok((await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premium", id: pk, days: 0 } })).code === 400, "0 days refused");
            const g = await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premium", id: pk, days: 30 } });
            ok(g.code === 200 && Math.abs(g.body.until - (Date.now() + 30 * 86400e3)) < 5000, "30 days of premium given");
            const g2 = await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premium", id: pk, days: 10 } });
            ok(Math.abs(g2.body.until - (g.body.until + 10 * 86400e3)) < 5000, "more days are added to the time left");
            ok(typeof m.body.usedMovies === "number" && m.body.usedMovies === 0 && m.body.usedEpisodes === 0, "me shows today's usage (none yet)");
            m = await meCall("tok-pro");
            ok(m.body.premium === true && m.body.movies === 10 && m.body.episodes === 30 && m.body.until > Date.now(), "me shows premium: " + JSON.stringify(m.body));
            // ---- Premium priority: the last 15% of the Gemini quota is kept for Premium ----
            {
                const dayQ = require("../api/_admin.js").pacificDay();
                const saved = db.hash["q:" + dayQ];
                const pr = r => r.code === 429 && r.body.code === "PREMIUM_PRIORITY";
                db.hash["q:" + dayQ] = { "1": "960", "2": "960" };
                require("../api/_admin.js").resetQuotaCache();
                const freeH = { "x-forwarded-for": "8.8.8.8", authorization: "Bearer tok-dev4" };
                const proH = { "x-forwarded-for": "8.8.8.9", authorization: "Bearer tok-pro" };
                ok(pr(await t("Reserve.Film.A.2025", freeH)), "free user: new title held back when only ~4% quota is left");
                ok(!pr(await t("Reserve.Show.S01E01", proH)), "premium user is not held back");
                db.hash["q:" + dayQ] = saved;
                require("../api/_admin.js").resetQuotaCache();
            }
            for (let i = 1; i <= 10; i++) { ok(!lim(await t("Prem.Film." + i, { authorization: "Bearer tok-pro", "x-forwarded-for": "6.7.7.7" })), "premium film " + i + " allowed"); }
            ok(lim(await t("Prem.Film.11", { authorization: "Bearer tok-pro", "x-forwarded-for": "6.7.7.7" })), "premium film 11 refused");
            await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer tok-pro" }, body: { platform: "android" } });
            let ov0 = (await call("GET", "/api/stats?admin=1", { headers: AK })).body.users.find(u => u.email === "p@example.com");
            ok(ov0 && ov0.premium > Date.now(), "admin list shows premium until a date");
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premiumOff", id: pk } });
            // comments: premium badge shows while premium lasts
            const commentsH = require("../api/comments.js");
            const getComments = () => new Promise(resolve => {
                const res = { setHeader() {}, status(c) { this.code = c; return this; }, json(o) { resolve(o); } };
                commentsH({ method: "GET", url: "/api/comments", query: {}, headers: { "x-forwarded-for": "3.3.3.3" }, socket: {} }, res);
            });
            const saveIds = db.list["cm:ids"], saveC = db.kv["cm:c:c9"];
            db.list["cm:ids"] = ["c9"];
            db.kv["cm:c:c9"] = JSON.stringify({ id: "c9", t: Date.now(), name: "Pro", text: "love it", uid: "uid-3" });
            let cm = await getComments();
            ok(cm.comments.length === 1 && cm.comments[0].premium === false, "no badge without premium");
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premium", id: pk, days: 5 } });
            cm = await getComments();
            ok(cm.comments[0].premium === true, "premium badge on the comment");
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premiumOff", id: pk } });
            cm = await getComments();
            ok(cm.comments[0].premium === false, "badge gone after premium ends");
            db.list["cm:ids"] = saveIds; if (saveC) { db.kv["cm:c:c9"] = saveC; } else { delete db.kv["cm:c:c9"]; }
            await call("POST", "/api/stats?user=1", { headers: { authorization: "Bearer tok-pro" }, body: { platform: "android" } });
            const ov = (await call("GET", "/api/stats?admin=1", { headers: AK })).body.users.find(u => u.email === "p@example.com");
            ok(ov && ov.premium === 0, "admin list shows the account without premium after it was ended");
        }

        // ---- profile + my translations ----
        {
            const H = tok => ({ authorization: "Bearer " + tok });
            ok((await call("GET", "/api/stats?profile=1")).code === 401, "profile needs sign-in");
            ok((await call("POST", "/api/stats?profile=1", { headers: H("tok-pro"), body: { nick: "x" } })).code === 400, "1-letter name refused");
            ok((await call("POST", "/api/stats?profile=1", { headers: H("tok-pro"), body: { nick: "visit www.spam.com" } })).code === 400, "link in name refused");
            ok((await call("POST", "/api/stats?profile=1", { headers: H("tok-pro"), body: { pic: "data:image/png;base64,AAAA" } })).code === 400, "non-jpeg picture refused");
            const pic = "data:image/jpeg;base64," + "A".repeat(200);
            const sv = await call("POST", "/api/stats?profile=1", { headers: H("tok-pro"), body: { nick: "Kasun K", pic } });
            ok(sv.code === 200 && sv.body.nick === "Kasun K", "profile saved");
            const mm = await call("GET", "/api/stats?me=1", { headers: H("tok-pro") });
            ok(mm.body.nick === "Kasun K" && mm.body.pic === pic, "me returns nickname + picture");

            const srt = "1\n00:00:01,000 --> 00:00:02,000\nආයුබෝවන්\n\n2\n00:00:03,000 --> 00:00:04,000\nහරි\n";
            const bad = await call("POST", "/api/stats?mytr=save", { headers: H("tok-pro"), body: { title: "X", srt: "nope" } });
            ok(bad.code === 400, "bad subtitle refused");
            const sv2 = await call("POST", "/api/stats?mytr=save", { headers: H("tok-pro"), body: { title: "Verity", year: "2026", type: "movie", poster: "https://image.tmdb.org/t/p/w342/x.jpg", srt, filename: "Verity.2026.Sinhala.SinSubz.srt" } });
            ok(sv2.code === 200 && /^[0-9a-f]{12}$/.test(sv2.body.id), "translation saved");
            await call("POST", "/api/stats?mytr=save", { headers: H("tok-pro"), body: { title: "Verity", year: "2026", srt, filename: "Verity.2026.Sinhala.SinSubz.srt" } });
            let ls = await call("GET", "/api/stats?mytr=list", { headers: H("tok-pro") });
            ok(ls.body.items.length === 1 && ls.body.items[0].title === "Verity" && ls.body.items[0].poster.startsWith("https://"), "list shows it once: " + JSON.stringify(ls.body).slice(0, 200));
            ok((await call("GET", "/api/stats?mytr=list", { headers: H("tok-nimal") })).body.items.length === 0, "other account sees nothing");
            const id = sv2.body.id;
            ok((await call("GET", "/api/stats?mytr=get&id=" + id, { headers: H("tok-pro") })).code === 403, "free user cannot download (PREMIUM_ONLY)");
            const pk2 = require("crypto").createHash("sha256").update("uid-3").digest("hex").slice(0, 24);
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premium", id: pk2, days: 3 } });
            const gt = await call("GET", "/api/stats?mytr=get&id=" + id, { headers: H("tok-pro") });
            ok(gt.code === 200 && gt.body.srt === srt && gt.body.filename === "Verity.2026.Sinhala.SinSubz.srt", "premium user downloads the exact file");
            ok((await call("GET", "/api/stats?mytr=get&id=" + id, { headers: H("tok-nimal") })).code === 403, "other account cannot read it");
            ok((await call("POST", "/api/stats?mytr=del&id=" + id, { headers: H("tok-pro") })).code === 200, "delete");
            ls = await call("GET", "/api/stats?mytr=list", { headers: H("tok-pro") });
            ok(ls.body.items.length === 0, "list empty after delete");
            await call("POST", "/api/stats?admin=1", { headers: AK, body: { action: "premiumOff", id: pk2 } });
        }
        // ---- vercel cron -> GitHub workflow ----
        {
            ok((await call("GET", "/api/stats?cron=runner")).code === 401, "runner cron refuses callers without the secret");
            ok((await call("POST", "/api/stats?cron=runner&act=start")).code === 401, "runner start/stop need the admin key");
            process.env.CRON_SECRET = "cron-secret-123";
            ok((await call("GET", "/api/stats?cron=runner", { headers: { authorization: "Bearer cron-secret-123" } })).code === 503, "runner cron: no GitHub token yet -> 503");
            delete process.env.CRON_SECRET;
        }

        // ---- ready translations (auto-runner) ----
        {
            const cue = i => i + "\n00:00:0" + (i % 9) + ",000 --> 00:00:0" + (i % 9) + ",900\nසිංහල පේළිය " + i + "\n\n";
            const srt = Array.from({ length: 30 }, (_, i) => cue(i + 1)).join("");
            const put = b => call("POST", "/api/stats?ready=put", { headers: b.headers || AK, body: b.body });
            ok((await call("GET", "/api/stats?ready=list")).body.items.length === 0, "ready list starts empty");
            ok((await put({ headers: { "x-admin-key": "wrong" }, body: { imdb: "tt0944947", title: "GoT", type: "tv", season: 1, episode: 1, srt } })).code === 401, "ready put needs the admin key");
            ok((await put({ body: { imdb: "bad", title: "GoT", srt } })).code === 400, "ready put checks the imdb id");
            ok((await put({ body: { imdb: "tt0944947", title: "GoT", type: "tv", srt } })).code === 400, "tv episode needs season + episode");
            ok((await put({ body: { imdb: "tt0944947", title: "Game of Thrones", year: "2011", poster: "https://img.example/p.jpg", type: "tv", season: 1, episode: 2, filename: "GoT.S01E02.Sinhala.SinSubz.srt", srt } })).code === 200, "ready put e2");
            ok((await put({ body: { imdb: "tt0944947", title: "Game of Thrones", year: "2011", type: "tv", season: 1, episode: 1, srt } })).code === 200, "ready put e1");
            const rl = await call("GET", "/api/stats?ready=list");
            ok(rl.body.items.length === 1 && rl.body.items[0].eps.length === 2 && rl.body.items[0].eps[0].e === 1, "ready list groups episodes, sorted");
            ok(rl.body.items[0].p === "https://img.example/p.jpg", "poster kept when a later put has none");
            const g = await call("GET", "/api/stats?ready=get&id=tt0944947&s=1&e=2");
            ok(g.code === 401 && g.body.needLogin === true, "ready get needs a Google sign-in");
            ok((await call("GET", "/api/stats?ready=get&id=tt0944947&s=9&e=9")).code === 401, "ready get without sign-in is 401 for any file");
            ok(rl.body.items[0].slug === "game-of-thrones-sinhala-subtitles", "title gets a slug (public form ends with -sinhala-subtitles)");
            const tj = await call("GET", "/api/stats?ready=title&slug=game-of-thrones");
            ok(tj.code === 200 && tj.body.seasons[1].length === 2 && tj.body.seasons[1][1].ready === true, "title json lists the season episodes");
            const pg = await call("GET", "/api/stats?ready=page&slug=game-of-thrones-sinhala-subtitles");
            const pgOld = await call("GET", "/api/stats?ready=page&slug=game-of-thrones");
            ok(pgOld.code === 301 && /\/tv\/game-of-thrones-sinhala-subtitles$/.test(String(pgOld.headers && (pgOld.headers.location || pgOld.headers.Location) || "")) || pgOld.code === 301, "old title address redirects (301) to the new one");
            ok(pg.code === 200 && /<title>Game of Thrones \(2011\) Sinhala Subtitles/.test(pg.body) && /id="tp-data"/.test(pg.body) && /rel="canonical" href="https:\/\/sinsubs.site\/tv\/game-of-thrones-sinhala-subtitles"/.test(pg.body), "title page html has SEO tags + data");
            ok((await call("GET", "/api/stats?ready=page&slug=nope")).code === 404, "unknown slug 404");
            const hs = await call("GET", "/api/stats?ready=has&ids=tt0944947,tt9999999,bad");
            ok(hs.code === 200 && hs.body.has["tt0944947"] === "/tv/game-of-thrones-sinhala-subtitles" && !hs.body.has["tt9999999"] && !("bad" in hs.body.has), "search box: which results are Ready (relative page address, unknown and bad ids left out)");
            // admin: replace / read one ready subtitle
            const rsrt = Array.from({ length: 5 }, (_, i) => (i + 1) + "\n00:00:0" + (i + 1) + ",000 --> 00:00:0" + (i + 1) + ",900\nඅලුත් පේළිය " + (i + 1) + "\n\n").join("");
            const rep = b => call("POST", "/api/stats?ready=replace", { headers: b.headers || AK, body: b.body });
            ok((await rep({ headers: { "x-admin-key": "wrong" }, body: { imdb: "tt0944947", season: 1, episode: 2, srt: rsrt } })).code === 401, "replace needs the admin key");
            ok((await rep({ body: { imdb: "tt0944947", season: 1, episode: 2, srt: "hello" } })).code === 400, "replace refuses a file that is not an srt");
            ok((await rep({ body: { imdb: "tt0944947", season: 7, episode: 7, srt: rsrt } })).code === 404, "replace only works on an existing episode");
            const rr = await rep({ body: { imdb: "tt0944947", season: 1, episode: 2, srt: "\uFEFF" + rsrt } });
            ok(rr.code === 200 && rr.body.n === 5, "replace swaps one episode");
            const ag = await call("GET", "/api/stats?ready=aget&id=tt0944947&s=1&e=2", { headers: AK });
            ok(ag.code === 200 && ag.body.srt.indexOf("අලුත් පේළිය 3") >= 0 && ag.body.srt.charCodeAt(0) !== 0xFEFF, "admin can read the replaced subtitle");
            ok((await call("GET", "/api/stats?ready=aget&id=tt0944947&s=1&e=2")).code === 401, "admin read needs the key");
            const ag1 = await call("GET", "/api/stats?ready=aget&id=tt0944947&s=1&e=1", { headers: AK });
            ok(ag1.code === 200 && ag1.body.srt.indexOf("අලුත් පේළිය") < 0, "the other episode is untouched");
            const rl2 = await call("GET", "/api/stats?ready=list");
            ok(rl2.body.items[0].eps.length === 2 && rl2.body.items[0].eps[1].n === 5, "replace keeps the episode list and updates the line count");
            // Telegram group search menu: results -> season -> episode -> banner
            {
                const env0 = { b: process.env.TG_BOT_TOKEN, g: process.env.TG_GROUP_ID, c: process.env.TG_FORCE_CHANNEL, o: process.env.OMDB_API_KEY, t: process.env.TMDB_API_KEY };
                process.env.TG_BOT_TOKEN = "123:abc"; process.env.TG_GROUP_ID = "@grp"; process.env.TG_FORCE_CHANNEL = "@chan"; process.env.OMDB_API_KEY = "o"; process.env.TMDB_API_KEY = "t";
                const sec = require("crypto").createHash("sha256").update("hook:123:abc").digest("hex").slice(0, 40);
                const tgc = [], pf = global.fetch;
                global.fetch = async (u, o) => {
                    u = String(u);
                    if (u.indexOf("api.telegram.org") >= 0) {
                        const meth = u.split("/").pop(), body = o && o.body ? JSON.parse(o.body) : {};
                        tgc.push({ meth, body });
                        const r = meth === "getChat" ? { ok: true, result: { id: -100 } } : meth === "getChatMember" ? { ok: true, result: { status: body.user_id === 50 && body.chat_id === "@chan" ? "left" : body.user_id === 7 ? "administrator" : body.user_id === 51 && body.chat_id === -100 ? "restricted" : "member" } } : { ok: true, result: {} };
                        return { ok: true, json: async () => r };
                    }
                    if (u.indexOf("omdbapi.com") >= 0) { return { ok: true, json: async () => ({ Response: "True", Search: [{ Title: "Breaking Bad", Year: "2008", imdbID: "tt0903747", Type: "series", Poster: "https://x.example/p.jpg" }, { Title: "Breaking Bad Movie", Year: "2019", imdbID: "tt9999991", Type: "movie", Poster: "N/A" }] }) }; }
                    if (u.indexOf("themoviedb.org/3/find/") >= 0) { return { ok: true, json: async () => ({ tv_results: [{ id: 1396 }] }) }; }
                    if (u.indexOf("themoviedb.org/3/tv/1396") >= 0) { return { ok: true, json: async () => ({ seasons: [{ season_number: 0, episode_count: 3 }, { season_number: 1, episode_count: 7 }, { season_number: 2, episode_count: 13 }] }) }; }
                    return pf(u, o);
                };
                const H = { headers: { "x-telegram-bot-api-secret-token": sec } };
                const hook = body => call("POST", "/api/stats?tg=hook", Object.assign({ body }, H));
                const last = m => tgc.filter(x => x.meth === m).pop();
                await hook({ message: { message_id: 10, text: "/sub breaking bad", chat: { id: -100, type: "supergroup" }, from: { id: 5, first_name: "A" } } });
                const lm = last("sendMessage");
                const kb = lm && lm.body.reply_markup.inline_keyboard;
                ok(kb && kb[0].length === 2 && /Movies/.test(kb[0][0].text) && /Series/.test(kb[0][1].text) && kb.length === 3, "group search: results message has Movies / Series row and one button per title");
                const tok = kb ? kb[1][0].callback_data.split(":")[2] : "";
                const cb = (data, uid) => hook({ callback_query: { id: "q" + Math.random(), data, from: { id: uid || 5 }, message: { message_id: 11, chat: { id: -100 } } } });
                await cb("gs:l:" + tok + ":t:0");
                ok(last("editMessageText").body.reply_markup.inline_keyboard.length === 3, "group search: Series filter keeps only series (+ filter row + show all)");
                await cb("gs:p:" + tok + ":0");
                const sk = last("editMessageText").body.reply_markup.inline_keyboard;
                ok(sk[0].length === 2 && sk[0][0].text === "S1" && sk[0][1].text === "S2" && !/S0/.test(JSON.stringify(sk)), "group search: series shows its seasons (no specials)");
                await cb("gs:n:" + tok + ":0:1:0");
                const ek = last("editMessageText").body.reply_markup.inline_keyboard;
                ok(ek[0].length === 5 && ek[0][0].text === "E1" && ek[1][1].text === "E7", "group search: season shows its episodes");
                await cb("gs:e:" + tok + ":0:1:2");
                const ph = last("sendPhoto");
                ok(ph && /Get Sinhala sub/.test(JSON.stringify(ph.body.reply_markup)) && /pick=tt0903747/.test(JSON.stringify(ph.body.reply_markup)) && /s=1&e=2/.test(JSON.stringify(ph.body.reply_markup)), "group search: episode banner opens the translator on that episode when not ready");
                const nSend = tgc.filter(x => x.meth === "sendPhoto" || x.meth === "sendMessage").length;
                await cb("gs:p:" + tok + ":0", 77);
                ok(last("answerCallbackQuery").body.show_alert === true && tgc.filter(x => x.meth === "sendPhoto" || x.meth === "sendMessage").length === nSend, "group search: another member cannot use this menu");
                await cb("gs:p:" + tok + ":1");
                ok(last("sendMessage") && /Get Sinhala sub/.test(JSON.stringify(last("sendMessage").body.reply_markup)) || /Get Sinhala sub/.test(JSON.stringify((last("sendPhoto") || {}).body)), "group search: a movie goes straight to its banner");
                // a private chat with the bot: /start gives the app button, any name gives the same menu
                await hook({ message: { message_id: 20, text: "/start", chat: { id: 900, type: "private" }, from: { id: 9, first_name: "P" } } });
                ok(/web_app/.test(JSON.stringify(last("sendMessage").body.reply_markup)) && /sinsubs\.site\/tg/.test(JSON.stringify(last("sendMessage").body.reply_markup)), "bot chat: /start offers the Mini App button");
                await hook({ message: { message_id: 21, text: "breaking bad", chat: { id: 900, type: "private" }, from: { id: 9, first_name: "P" } } });
                const pk = last("sendMessage").body.reply_markup.inline_keyboard;
                ok(last("sendMessage").body.chat_id === 900 && pk[0].length === 2 && pk.length === 3, "bot chat: a typed name gives the results menu");
                const ptok = pk[1][0].callback_data.split(":")[2];
                await hook({ callback_query: { id: "pq1", data: "gs:p:" + ptok + ":0", from: { id: 9 }, message: { message_id: 22, chat: { id: 900, type: "private" } } } });
                ok(/S1/.test(JSON.stringify(last("editMessageText").body.reply_markup)), "bot chat: the menu buttons work in the private chat too");
                // /users: only the linked admin chat; counts the people who used the bot
                await hook({ message: { message_id: 30, text: "/users", chat: { id: 900, type: "private" }, from: { id: 9, first_name: "P" } } });
                ok(/site owner/.test(last("sendMessage").body.text), "/users is refused for anybody but the linked admin chat");
                db.kv["tg:admin"] = "900";
                await hook({ message: { message_id: 31, text: "/users", chat: { id: 900, type: "private" }, from: { id: 9, first_name: "P" } } });
                const ur = last("sendMessage").body.text;
                ok(/Total: <b>2<\/b>/.test(ur) && /bot chat 1/.test(ur) && /group 1/.test(ur) && /Searches today: 2/.test(ur) && /Top searchers/.test(ur), "/users shows total (bot chat + group), searches and top searchers");
                // somebody in the group who has NOT joined the channel: message deleted (commands too), join prompt with both buttons
                const n0 = tgc.length;
                await hook({ message: { message_id: 40, text: "/sub inception", chat: { id: -100, type: "supergroup" }, from: { id: 50, first_name: "Newbie" } } });
                const after = tgc.slice(n0);
                const wmsg = after.filter(x => x.meth === "sendMessage").pop();
                ok(after.some(x => x.meth === "deleteMessage") && wmsg && /I have joined/.test(JSON.stringify(wmsg.body.reply_markup)) && /Join the channel/.test(JSON.stringify(wmsg.body.reply_markup)) && !after.some(x => x.meth === "sendPhoto"), "group: a member who has not joined the channel gets the message deleted + the join / I have joined prompt (no search)");
                ok(!after.some(x => x.meth === "restrictChatMember"), "group: nobody is muted any more");
                // /unmute: only a group admin, replying to the bot's welcome message (user link inside)
                const unm = (uid) => hook({ message: { message_id: 60, text: "/unmute", chat: { id: -100, type: "supergroup" }, from: { id: uid, first_name: "X" }, reply_to_message: { message_id: 59, from: { id: 1, is_bot: true }, entities: [{ type: "text_link", offset: 10, length: 5, url: "tg://user?id=51" }] } } });
                const n1 = tgc.length; await unm(8);
                ok(!tgc.slice(n1).some(x => x.meth === "restrictChatMember"), "/unmute does nothing for a normal member");
                const n2 = tgc.length; await unm(7);
                const rc = tgc.slice(n2).find(x => x.meth === "restrictChatMember");
                ok(rc && rc.body.user_id === 51 && rc.body.permissions.can_send_messages === true, "/unmute by an admin lifts the mute of the person named in the welcome message");
                global.fetch = pf;
                Object.keys(env0).forEach(k => { const n = { b: "TG_BOT_TOKEN", g: "TG_GROUP_ID", c: "TG_FORCE_CHANNEL", o: "OMDB_API_KEY", t: "TMDB_API_KEY" }[k]; if (env0[k] === undefined) { delete process.env[n]; } else { process.env[n] = env0[k]; } });
            }
            const sm = await call("GET", "/api/stats?ready=sitemap");
            ok(sm.code === 200 && /sinsubs.site\/tv\/game-of-thrones/.test(sm.body), "titles sitemap");
            ok((await call("POST", "/api/stats?ready=del", { headers: AK, body: { imdb: "tt0944947", season: 1, episode: 1 } })).code === 200, "ready delete one episode");
            ok((await call("GET", "/api/stats?ready=list")).body.items[0].eps.length === 1, "one episode left");
            await call("POST", "/api/stats?ready=del", { headers: AK, body: { imdb: "tt0944947" } });
            ok((await call("GET", "/api/stats?ready=list")).body.items.length === 0, "whole title removed");
        }
        // ---- sign-in required ----
        const nolog = (headers, ua) => new Promise(resolve => {
            const res = { code: 200, setHeader() {}, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } };
            translate({ method: "POST", url: "/api/translate", headers: Object.assign({ "x-forwarded-for": "4.4.4." + (++ipN) }, ua ? { "user-agent": ua } : {}, headers), body: { subtitles: [{ number: 1, timestamp: "00:00:01,000 --> 00:00:02,000", text: "Hi" }], job: "Login.Test" }, socket: {} }, res);
        });
        let r1 = await nolog({});
        ok(r1.code === 401 && r1.body.code === "LOGIN_REQUIRED", "no token -> 401 LOGIN_REQUIRED");
        r1 = await nolog({ authorization: "Bearer garbage" });
        ok(r1.code === 401 && r1.body.code === "LOGIN_REQUIRED", "invalid token -> 401");
        r1 = await nolog({}, "Mozilla/5.0 SinSubz Electron/30.0.0");
        ok(r1.code !== 401, "Windows (Electron) app is let through");
        ok((await nolog({}, "node")).code !== 401, "Windows app main-process fetch (UA 'node') is let through");
        ok((await nolog({}, "SinSubzDesktop/1.1.34 Electron/33.0.0")).code !== 401, "new Windows app UA is let through");
        ok((await nolog({ authorization: "Bearer tok-visal" })).code !== 401, "signed-in user passes");
        const wv = "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UP1A; wv) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36";
        ok((await nolog({}, wv)).code !== 401, "old Android app (WebView) is let through for now");
        process.env.LOGIN_EXEMPT_ANDROID = "0";
        ok((await nolog({}, wv)).code === 401, "LOGIN_EXEMPT_ANDROID=0 requires login in the app too");
        delete process.env.LOGIN_EXEMPT_ANDROID;
        process.env.REQUIRE_LOGIN = "0";
        ok((await nolog({})).code !== 401, "REQUIRE_LOGIN=0 turns it off");
        delete process.env.REQUIRE_LOGIN;
        process.env.LIMIT_MOVIES_PER_DAY = "0";
        ok(!lim(await t("Movie.Nine")), "0 = no limit");
        delete process.env.LIMIT_MOVIES_PER_DAY;
    }

    // ---- Premium purchase by bank transfer ----
    {
        const A = { "x-admin-key": "secret-key-123" };
        const act = body => call("POST", "/api/stats?admin=1", { headers: A, body });
        const slip = "data:image/jpeg;base64," + Buffer.from("fake-slip").toString("base64");
        let pl = (await call("GET", "/api/stats?plan=1")).body;
        ok(pl.enabled === false, "buy page closed until the owner saves bank details");
        ok((await act({ action: "planConfig", config: { price: "Rs. 500 / month", holder: "A B", bankName: "Bank X", branch: "Town", account: "Acc 123", bank: "", enabled: true } })).code === 200, "config saved");
        pl = (await call("GET", "/api/stats?plan=1")).body;
        ok(pl.enabled && pl.price === "Rs. 500 / month" && pl.account === "Acc 123" && pl.holder === "A B" && pl.bankName === "Bank X" && pl.branch === "Town" && pl.signedIn === false && pl.movies === 10, "public plan " + JSON.stringify(pl));
        ok((await call("POST", "/api/stats?plan=1", { body: { ref: "abc", slip } })).code === 401, "must sign in to send a slip");
        const H = { authorization: "Bearer tok-nimal" };
        ok((await call("POST", "/api/stats?plan=1", { headers: H, body: { ref: "a", slip } })).code === 400, "reference too short");
        ok((await call("POST", "/api/stats?plan=1", { headers: H, body: { ref: "NIMAL 1234", slip: "not an image" } })).code === 400, "slip must be an image");
        ok((await call("POST", "/api/stats?plan=1", { headers: H, body: { ref: "NIMAL 1234", slip } })).code === 200, "request sent");
        ok((await call("POST", "/api/stats?plan=1", { headers: H, body: { ref: "NIMAL 1234", slip } })).code === 409, "second request while one is pending");
        pl = (await call("GET", "/api/stats?plan=1", { headers: H })).body;
        ok(pl.request && pl.request.status === "pending" && pl.until === 0, "user sees pending");
        let ov = (await call("GET", "/api/stats?admin=1", { headers: A })).body;
        ok(ov.plan.pending === 1 && ov.plan.requests[0].email === "n@example.com" && !JSON.stringify(ov.plan).includes("fake-slip"), "admin sees the request, no photo in the list");
        const id = ov.plan.requests[0].id;
        ok((await act({ action: "planSlip", id })).body.slip === slip, "admin can view the slip");
        ok((await act({ action: "planApprove", id: "zz" })).code === 400, "bad id refused");
        ok((await act({ action: "planApprove", id, days: 30 })).code === 200, "approved");
        ok((await act({ action: "planApprove", id })).code === 409, "cannot approve twice");
        pl = (await call("GET", "/api/stats?plan=1", { headers: H })).body;
        ok(pl.until > Date.now() + 29 * 86400e3 && pl.request.status === "approved", "user is premium for 30 days");
        ok((await act({ action: "planSlip", id })).body.slip === "", "slip photo deleted after approval");
        ov = (await call("GET", "/api/stats?admin=1", { headers: A })).body;
        ok(ov.users.find(u => u.email === "n@example.com").premium > Date.now(), "panel shows the account as premium");
        // rejection path
        await call("POST", "/api/stats?plan=1", { headers: { authorization: "Bearer tok-visal" }, body: { ref: "VISAL 99", slip } });
        const rid = (await call("GET", "/api/stats?admin=1", { headers: A })).body.plan.requests.find(x => x.status === "pending").id;
        ok((await act({ action: "planReject", id: rid })).code === 200, "rejected");
        ok((await call("GET", "/api/stats?plan=1", { headers: { authorization: "Bearer tok-visal" } })).body.request.status === "rejected", "user sees rejected");
        // crypto option: hidden until a wallet is saved; several networks; a TxID and / or a screenshot
        ok((await call("GET", "/api/stats?plan=1")).body.cryptoOn === false, "crypto hidden without an address");
        await act({ action: "planConfig", config: { price: "Rs. 500 / month", account: "Acc 123", cryptoNets: [{ net: "USDT TRC20", addr: "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb", amount: "2 USDT" }, { net: "USDT BEP20", addr: "0x1111111111111111111111111111111111111111", amount: "2 USDT" }, { net: "", addr: "ignored" }, { net: "Binance Pay", addr: "", amount: "2 USDT" }], enabled: true } });
        pl = (await call("GET", "/api/stats?plan=1")).body;
        ok(pl.cryptoOn === true && pl.cryptoNets.length === 3 && pl.cryptoNets[0].net === "USDT TRC20" && pl.cryptoNets[1].net === "USDT BEP20", "public plan lists the crypto networks, first is the default");
        const HV = { authorization: "Bearer tok-visal" };
        ok((await call("POST", "/api/stats?plan=1", { headers: HV, body: { method: "crypto", ref: "short" } })).code === 400, "crypto TxID too short");
        ok((await call("POST", "/api/stats?plan=1", { headers: HV, body: { method: "crypto", ref: "" } })).code === 400, "crypto needs a TxID or a screenshot");
        const TX = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
        ok((await call("POST", "/api/stats?plan=1", { headers: HV, body: { method: "crypto", ref: TX, net: "USDT BEP20" } })).code === 200, "crypto request sent with a TxID");
        const cq = (await call("GET", "/api/stats?admin=1", { headers: A })).body.plan.requests.find(x => x.status === "pending" && x.method === "crypto");
        ok(cq && cq.ref === TX && cq.net === "USDT BEP20", "admin sees the crypto request with its TxID and network");
        await act({ action: "planReject", id: cq.id });
        ok((await call("POST", "/api/stats?plan=1", { headers: { authorization: "Bearer tok-nimal" }, body: { method: "crypto", ref: TX } })).code === 409, "the same TxID cannot be used twice");
        const shot = "data:image/jpeg;base64," + Buffer.from("fake-shot").toString("base64");
        ok((await call("POST", "/api/stats?plan=1", { headers: { authorization: "Bearer tok-nimal" }, body: { method: "crypto", ref: "", slip: shot, net: "nope" } })).code === 200, "a screenshot alone is enough (unknown network falls back to the first)");
        const sq = (await call("GET", "/api/stats?admin=1", { headers: A })).body.plan.requests.find(x => x.status === "pending" && x.method === "crypto");
        ok(sq && sq.net === "USDT TRC20" && (await act({ action: "planSlip", id: sq.id })).body.slip === shot, "admin can view the screenshot");
        await act({ action: "planReject", id: sq.id });
    }

    // ---- e-mail to the owner on a new Premium request ----
    {
        global.__mails = [];
        const slip = "data:image/jpeg;base64," + Buffer.from("fake-slip-2").toString("base64");
        const send = () => call("POST", "/api/stats?plan=1", { headers: { authorization: "Bearer tok-base" }, body: { ref: "BASE REF 77", slip } });
        ok((await send()).code === 200 && global.__mails.length === 0, "no RESEND_API_KEY: request works, no mail");
        // clear the pending request so we can send another
        const A2 = { "x-admin-key": "secret-key-123" };
        let pend = (await call("GET", "/api/stats?admin=1", { headers: A2 })).body.plan.requests.find(x => x.status === "pending");
        await call("POST", "/api/stats?admin=1", { headers: A2, body: { action: "planReject", id: pend.id } });
        process.env.RESEND_API_KEY = "re_test_key";
        ok((await send()).code === 200 && global.__mails.length === 1, "mail sent on a new request");
        const m = global.__mails[0];
        ok(m.url === "https://api.resend.com/emails" && m.headers.Authorization === "Bearer re_test_key", "Resend call");
        ok(m.body.to[0] === "visaludyogi2002@gmail.com" && /BASE REF 77/.test(m.body.text) && /b@example.com/.test(m.body.text) && !/fake-slip/.test(JSON.stringify(m.body)), "mail goes to the owner, has the reference, no slip photo");
        pend = (await call("GET", "/api/stats?admin=1", { headers: A2 })).body.plan.requests.find(x => x.status === "pending");
        await call("POST", "/api/stats?admin=1", { headers: A2, body: { action: "planReject", id: pend.id } });
        process.env.NOTIFY_EMAIL = "other@example.com";
        await send();
        ok(global.__mails[1].body.to[0] === "other@example.com", "NOTIFY_EMAIL overrides the address");
        delete process.env.NOTIFY_EMAIL; delete process.env.RESEND_API_KEY;
    }

    // brute force
    let blocked = false;
    for (let i = 0; i < 40; i++) { const x = await (async () => { ipN = 5000; return call("GET", "/api/stats?admin=1", { headers: { "x-forwarded-for": "7.7.7.7", "x-admin-key": "guess" + i } }); })(); if (x.code === 429) blocked = true; }
    ok(blocked, "many wrong keys from one address get 429");

    // ADMIN_KEY missing
    delete process.env.ADMIN_KEY;
    ok((await call("GET", "/api/stats?admin=1", { headers: { "x-forwarded-for": "8.8.8.8", "x-admin-key": "x" } })).code === 503, "no ADMIN_KEY -> 503");

    console.log(pass + " passed, " + fail + " failed");
    process.exit(fail ? 1 : 0);
})();
