/* SinSubz -> Telegram channel: posts a title's poster + link when its Sinhala subtitle becomes ready.
   Needs two Vercel env vars:  TG_BOT_TOKEN (from @BotFather)  and  TG_CHAT_ID (the channel, e.g. @mychannel or -100123..., the bot must be an admin there).
   Without them nothing happens. One post per title (movie) or per title + season (TV). Never throws.
   Admin test:  POST /api/stats?tg=test  (x-admin-key)  -> sends a test post. */
"use strict";

const { hasRedis, redis } = require("./_google");
const SITE = "https://sinsubs.site";
const esc = s => String(s == null ? "" : s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const ready = () => !!(process.env.TG_BOT_TOKEN && process.env.TG_CHAT_ID);

async function call(method, body) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    try {
        const r = await fetch("https://api.telegram.org/bot" + process.env.TG_BOT_TOKEN + "/" + method, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal
        });
        const j = await r.json().catch(() => ({}));
        return { ok: !!j.ok, desc: j.description || "" };
    } catch (e) { return { ok: false, desc: String(e && e.message || e) }; }
    finally { clearTimeout(t); }
}

async function send(m, s, e, info, head) {
    const tv = m.type === "tv";
    const url = SITE + (tv ? "/tv/" : "/film/") + (m.slug ? m.slug + "-sinhala-subtitles" : m.id);
    info = info || {};
    const rating = info.imdb ? "IMDb " + info.imdb + "/10" : (info.rating ? "TMDB " + info.rating + "/10" : "");
    const facts = [
        rating ? "⭐ " + esc(rating) + (info.rated ? " · " + esc(info.rated) : "") : "",
        (info.countries || []).length ? "🌍 " + esc(info.countries.join(", ")) : "",
        (info.genres || []).length ? "🎭 " + esc(info.genres.join(", ")) : "",
        info.runtime ? "⏱ " + info.runtime + " min" : ""
    ].filter(Boolean);
    const caption = head ? head + "\n\n⬇️ " + url : ("🎬 <b>" + esc(m.t) + (m.y ? " (" + esc(m.y) + ")" : "") + "</b>\n" +
        (tv ? "📺 TV series\n" : "🎥 Movie\n") +
        (facts.length ? facts.join("\n") + "\n" : "") +
        "\n✅ Sinhala subtitle ready" + (tv && s ? " — Season " + s + (e ? ", Episode " + e : "") : "") +
        "\n\n⬇️ " + url);
    const ids = String(process.env.TG_CHAT_ID || "").split(",").map(x => x.trim()).filter(Boolean);   // group and channel: TG_CHAT_ID=-100123...,@my_channel
    const row = [{ text: "Download Sinhala subtitle", url }];
    if (/^tt\d+$/.test(m.id) && m.id !== "tt0000000") { row.push({ text: "IMDb", url: "https://www.imdb.com/title/" + m.id + "/" }); }
    const markup = { inline_keyboard: [row] };
    const one = async id => {
        const common = { chat_id: id, parse_mode: "HTML" };
        if (/^https:\/\/image\.tmdb\.org\//.test(m.p || "")) {
            const r = await call("sendPhoto", Object.assign({}, common, { photo: m.p, caption, reply_markup: markup }));
            if (r.ok) { return r; }
        }
        return call("sendMessage", Object.assign({}, common, { text: caption, reply_markup: markup, disable_web_page_preview: false }));
    };
    const all = await Promise.all(ids.map(one));
    return all.find(r => r.ok) || all[0] || { ok: false, desc: "no chat id" };      // ok when at least one chat got it
}

async function postNew(m, s, e) {
    try {
        if (!ready() || !hasRedis() || !m || !m.id || !m.t) { return; }
        if (m.type === "tv") { return; }      // a series is posted only when a season / the whole series is complete (postSeasonDone)
        const key = "tg:p:" + m.id + ":" + (m.type === "tv" ? (Number(s) || 0) : 0);
        const [ok] = await redis([["SET", key, "1", "EX", String(60 * 86400), "NX"]]);
        if (ok !== "OK") { return; }
        let info = null;
        try { info = await Promise.race([require("./_ready.js").tmdbInfo(m), new Promise(r => setTimeout(() => r(null), 6000))]); } catch (err) { /* post without the extra facts */ }
        const r = await send(m, s, e, info);
        if (!r.ok) { await redis([["DEL", key]]); }           // not posted: allow a later try
    } catch (err) { /* never breaks the caller */ }
}

// One summary post per (title, key) ever: used for "season complete" and "whole series complete".
async function announce(tag, m, s, head) {
    const key = "tg:" + tag;
    const [ok] = await redis([["SET", key, "1", "EX", String(365 * 86400), "NX"]]);
    if (ok !== "OK") { return; }
    const r = await send(m, s, 0, null, head);
    if (!r.ok) { await redis([["DEL", key]]); }
}

// Called after an episode is saved: when every episode of its TV season is ready, post a season summary;
// when every season is ready, also post a whole-series summary. Season episode counts come from TMDB.
async function postSeasonDone(m, s) {
    try {
        if (!ready() || !hasRedis() || !m || m.type !== "tv" || !m.id || !(Number(s) > 0) || !m.t) { return; }
        const sn0 = Number(s);
        const { tmdbRaw } = require("./_ready.js");
        const found = await tmdbRaw("/find/" + m.id + "?external_source=imdb_id");
        const pick = (found.tv_results || [])[0];
        if (!pick) { return; }
        const d = await tmdbRaw("/tv/" + pick.id);
        const seasons = (d.seasons || []).filter(x => x.season_number >= 1 && x.episode_count > 0);
        const have = {};
        Object.values(m.eps || {}).forEach(x => { if (x && x.s) { have[x.s] = (have[x.s] || 0) + 1; } });
        const done = n => { const sn = seasons.find(x => x.season_number === n); return !!sn && (have[n] || 0) >= sn.episode_count; };
        if (!done(sn0)) { return; }
        const season = seasons.find(x => x.season_number === sn0);
        const title = "<b>" + esc(m.t) + "</b>" + (m.y ? " (" + esc(m.y) + ")" : "");
        const sm = season.poster_path ? Object.assign({}, m, { p: "https://image.tmdb.org/t/p/w500" + season.poster_path }) : m;   // that season's own poster
        await announce("sd:" + m.id + ":" + sn0, sm, sn0,
            "✅ " + title + "\n📺 Season " + sn0 + " complete — all " + season.episode_count + " episodes have Sinhala subtitles");
        if (seasons.every(x => done(x.season_number))) {
            const total = seasons.reduce((a, x) => a + x.episode_count, 0);
            await announce("sc:" + m.id, m, 0,
                "🎉 " + title + "\n📺 Full series complete — " + seasons.length + " seasons, " + total + " episodes with Sinhala subtitles");
        }
    } catch (err) { /* never breaks the caller */ }
}

async function test(req, res) {
    if (!require("./_admin.js").isAdmin(req)) { return res.status(401).json({ error: "Admin key needed" }); }
    if (!ready()) { return res.status(200).json({ ok: false, error: "Set TG_BOT_TOKEN and TG_CHAT_ID in Vercel (then redeploy)." }); }
    const r = await send({ id: "tt0000000", t: "SinSubz test post", y: String(new Date().getFullYear()), type: "movie", slug: "", p: "" }, 0, 0);
    return res.status(200).json({ ok: r.ok, error: r.ok ? "" : (r.desc || "Telegram refused it") });
}

// ---------------------------------------------------------------------------------------------------------------
// "Join the channel before you can chat in the group": the bot (admin of the group with "Delete messages", and admin of the
// channel) deletes the messages of people who are not in the channel and tells them how to join.
// Group = first id in TG_CHAT_ID (or TG_GROUP_ID), channel = second id (or TG_FORCE_CHANNEL).
// ---------------------------------------------------------------------------------------------------------------
const crypto = require("crypto");
const hookSecret = () => crypto.createHash("sha256").update("hook:" + (process.env.TG_BOT_TOKEN || "")).digest("hex").slice(0, 40);
const chatIds = () => String(process.env.TG_CHAT_ID || "").split(",").map(x => x.trim()).filter(Boolean);
const groupRef = () => process.env.TG_GROUP_ID || chatIds()[0] || "";
const channelRef = () => process.env.TG_FORCE_CHANNEL || chatIds()[1] || "";

async function tg(method, body) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 6000);
    try {
        const r = await fetch("https://api.telegram.org/bot" + process.env.TG_BOT_TOKEN + "/" + method, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: ctl.signal
        });
        return await r.json().catch(() => ({ ok: false }));
    } catch (e) { return { ok: false, description: String(e && e.message || e) }; }
    finally { clearTimeout(t); }
}


// ---------------------------------------------------------------------------------------------------------------
// GROUP SEARCH: a member types a film / series / anime name in the group -> a card with the poster:
//   A button menu: results (Movies / Series filter) -> title -> (series) season -> episode -> a banner with
//   - on the Ready list  -> "Download Sinhala sub" (the title page)
//   - not ready yet      -> "Get Sinhala sub" (opens the SinSubz translator on that title / episode)
// Commands always answer (/sub <name>, /search <name>, /find <name>). A plain short message answers only when it IS a Ready title
// (so ordinary chat gets no reply). One answer per person every 8 seconds.
// ---------------------------------------------------------------------------------------------------------------
const normT = t => String(t || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
async function findTitle(q) {
    const out = [];
    const key = process.env.OMDB_API_KEY;
    if (key) {
        try {
            const pages = await Promise.all([1, 2].map(pg => fetch("https://www.omdbapi.com/?apikey=" + encodeURIComponent(key) + "&s=" + encodeURIComponent(q) + "&page=" + pg, { signal: AbortSignal.timeout(5000) }).then(r => r.json()).catch(() => null)));
            pages.forEach(j => { if (j && j.Response === "True") { (j.Search || []).filter(x => x.Type === "movie" || x.Type === "series").forEach(x => { if (!out.some(o => o.id === x.imdbID)) { out.push({ id: x.imdbID, t: x.Title, y: String(x.Year || "").slice(0, 4), type: x.Type === "series" ? "tv" : "movie", p: x.Poster !== "N/A" ? x.Poster : "" }); } }); } });
        } catch (e) { /* TMDB below */ }
    }
    if (out.length < 10) {                      // few matches: top up (or fill) from TMDB so there are similar titles to pick from
        try {
            const alt = await require("./search.js").tmdbSearch(q);
            const seen = new Set(out.map(x => x.id));
            (alt || []).forEach(x => { if (x.imdbID && !seen.has(x.imdbID)) { seen.add(x.imdbID); out.push({ id: x.imdbID, t: x.title, y: String(x.year || "").slice(0, 4), type: x.type === "series" ? "tv" : "movie", p: x.poster || "" }); } });
        } catch (e) { /* nothing */ }
    }
    const nq = normT(q);
    const rank = x => { const n = normT(x.t); return n === nq ? 0 : n.indexOf(nq) === 0 ? 1 : (" " + n + " ").indexOf(" " + nq + " ") >= 0 ? 2 : 3; };
    return out.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map(o => o.x);       // exact title, then titles that start with it, then the rest in search order
}
async function groupSearch(m) {
    try {
        let text = String(m.text || m.caption || "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 80 || /https?:|www\.|t\.me\//i.test(text)) { return; }
        if (/^\/app(?:@\w+)?$/i.test(text) && /^https:\/\/t\.me\//.test(process.env.TG_MINIAPP_URL || "")) {       // /app: the Mini App button (admins can pin this message in the group)
            if (hasRedis()) { const [ok] = await redis([["SET", "tg:app:" + m.chat.id, "1", "EX", "20", "NX"]]); if (ok !== "OK") { return; } }
            await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "📱 <b>SinSubz app</b>\nReady Sinhala subtitles: search, films and TV series.", parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: "Open", url: process.env.TG_MINIAPP_URL }]] } });
            return;
        }
        const priv = !!(m.chat && m.chat.type === "private");                 // a chat with the bot itself: whatever is typed is a search
        const cmd = text.match(/^\/(?:sub|search|find|s)(?:@\w+)?(?:\s+(.+))?$/i);
        let q = text, forced = priv;
        if (priv && !cmd && text.charAt(0) === "/") { return; }
        if (cmd) { forced = true; q = (cmd[1] || "").trim(); if (!q) { await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "🔎 Film / TV series / anime නමක් එක්ක: /sub Inception" }); return; } }
        else if (!priv && (text.charAt(0) === "/" || text.length < 3 || text.split(" ").length > 6 || !/[A-Za-z]{3}/.test(text))) { return; }
        if (hasRedis()) { const [ok] = await redis([["SET", "tg:gs:" + m.from.id, "1", "EX", "8", "NX"]]); if (ok !== "OK") { return; } }
        await trackUser(m, priv ? "p" : "g", true);
        const hits = await findTitle(q);
        if (!hits.length) { if (forced) { await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "😕 \"" + q + "\" හොයාගන්න බැරි වුණා. නම හරියට ඉංග්‍රීසියෙන් ලියන්න.\n" + SITE }); } return; }
        const hit = hits[0];
        if (!forced && normT(hit.t) !== normT(q) && !(normT(q).length >= 5 && normT(hit.t).indexOf(normT(q)) === 0)) { return; }       // plain chat: only a clear title match
        const st = { u: m.from.id, q, hits: hits.slice(0, 24).map(h => ({ id: h.id, t: String(h.t || "").slice(0, 80), y: h.y || "", type: h.type, p: /^https:\/\//.test(h.p || "") ? h.p : "" })) };
        const tok = crypto.randomBytes(4).toString("hex");
        if (hasRedis()) { await redis([["SET", "tg:gs:r:" + tok, JSON.stringify(st), "EX", "3600"]]); }
        const lv = await listView(tok, st, "");
        await tg("sendMessage", Object.assign({ chat_id: m.chat.id, parse_mode: "HTML", reply_to_message_id: m.message_id }, lv));
    } catch (e) { /* the group search must never break the bot */ }
}


// ---- the button menu: results (Movies / Series) -> title -> (series) season -> episode -> banner with "Download Sinhala sub" / "Get Sinhala sub" ----
const pickUrl = (hit, tv, sn, ep) => SITE + "/?pick=" + hit.id + "&t=" + encodeURIComponent(hit.t) + "&y=" + encodeURIComponent(hit.y || "") + "&ty=" + (tv ? "series" : "movie")
    + (tv && sn && ep ? "&s=" + sn + "&e=" + ep : "") + (/^https:\/\//.test(hit.p || "") ? "&p=" + encodeURIComponent(hit.p) : "");
const slugOfMeta = rm => rm.slug || String(rm.t || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
const readyUrl = rm => SITE + (rm.type === "tv" ? "/tv/" : "/film/") + slugOfMeta(rm) + "-sinhala-subtitles";
async function readyMeta(ids) {
    const out = {};
    if (!hasRedis() || !ids.length) { return out; }
    try { const [vals] = await redis([["HMGET", "rdy:idx", ...ids]]); ids.forEach((id, i) => { try { if (vals && vals[i]) { out[id] = JSON.parse(vals[i]); } } catch (e) { /* skip */ } }); } catch (e) { /* none ready */ }
    return out;
}
const btnTitle = (h, rd) => (rd ? "✅ " : "") + (h.type === "tv" ? "📺 " : "🎬 ") + h.t.slice(0, 44) + (h.y ? " (" + h.y + ")" : "");
const PAGE = 8;
async function listView(tok, st, kind, pg) {
    pg = Math.max(0, pg || 0);
    const rd = await readyMeta(st.hits.map(h => h.id));
    const rows = [[{ text: "🎬 Movies" + (kind === "m" ? " ✓" : ""), callback_data: "gs:l:" + tok + ":m:0" }, { text: "📺 Series" + (kind === "t" ? " ✓" : ""), callback_data: "gs:l:" + tok + ":t:0" }]];
    const shown = st.hits.map((h, i) => ({ h, i })).filter(o => !kind || (o.h.type === "tv") === (kind === "t"));
    if (pg * PAGE >= shown.length) { pg = 0; }
    shown.slice(pg * PAGE, (pg + 1) * PAGE).forEach(o => rows.push([{ text: btnTitle(o.h, !!rd[o.h.id]), callback_data: "gs:p:" + tok + ":" + o.i }]));
    const nav = [];
    if (pg > 0) { nav.push({ text: "‹ Prev", callback_data: "gs:l:" + tok + ":" + (kind || "a") + ":" + (pg - 1) }); }
    if ((pg + 1) * PAGE < shown.length) { nav.push({ text: "More ›", callback_data: "gs:l:" + tok + ":" + (kind || "a") + ":" + (pg + 1) }); }
    if (nav.length) { rows.push(nav); }
    if (kind) { rows.push([{ text: "🔁 Show all", callback_data: "gs:l:" + tok + ":a:0" }]); }
    if (/^https:\/\/t\.me\//.test(process.env.TG_MINIAPP_URL || "")) { rows.push([{ text: "📱 Open the SinSubz app", url: process.env.TG_MINIAPP_URL }]); }
    const text = "🔎 <b>" + esc(st.q) + "</b> · " + shown.length + " result" + (shown.length === 1 ? "" : "s") + "\n" + (shown.length ? "පහළින් ඔයාට ඕන එක තෝරන්න 👇 (✅ = Sinhala sub ready)" : "මේ වර්ගයේ results නෑ. \"Show all\" ඔබන්න.");
    return { text, reply_markup: { inline_keyboard: rows }, disable_web_page_preview: true };
}
async function tvSeasons(imdb) {
    const key = "tg:gs:tv:" + imdb;
    if (hasRedis()) { try { const [c] = await redis([["GET", key]]); if (c) { return JSON.parse(c); } } catch (e) { /* fetch */ } }
    try {
        const R = require("./_ready.js");
        const f = await R.tmdbRaw("/find/" + imdb + "?external_source=imdb_id");
        const tv = (f.tv_results || [])[0]; if (!tv) { return null; }
        const d = await R.tmdbRaw("/tv/" + tv.id);
        const seasons = (d.seasons || []).filter(x => x.season_number > 0 && x.episode_count > 0).map(x => ({ n: x.season_number, c: x.episode_count }));
        if (!seasons.length) { return null; }
        const out = { seasons };
        if (hasRedis()) { await redis([["SET", key, JSON.stringify(out), "EX", "86400"]]); }
        return out;
    } catch (e) { return null; }
}
async function sendCard(cq, hit, rm, sn, ep) {
    const tv = hit.type === "tv";
    const poster = (rm && rm.p) || hit.p;
    const ofEp = tv && sn && ep ? "\n📺 Season " + sn + " · Episode " + ep : (tv ? "\n📺 TV series" : "\n🎥 Movie");
    const epReady = rm && (!tv || !sn || !!(rm.eps || {})[sn + "x" + ep]);
    const head = "🎬 <b>" + esc(hit.t) + (hit.y ? " (" + esc(hit.y) + ")" : "") + "</b>" + ofEp;
    const caption = epReady ? head + "\n\n✅ Sinhala subtitle ready" : head + "\n\n⏳ තාම Ready list එකේ නෑ.\nSinSubz එකෙන් සිංහලට පරිවර්තනය කරගන්න පුළුවන් (විනාඩි කීපයක් යනවා).";
    const markup = { inline_keyboard: [[epReady ? { text: "Download Sinhala sub", url: readyUrl(rm) } : { text: "Get Sinhala sub", url: pickUrl(hit, tv, sn, ep) }], [{ text: "IMDb", url: "https://www.imdb.com/title/" + hit.id + "/" }]] };
    const base = { chat_id: cq.message.chat.id, parse_mode: "HTML", reply_to_message_id: cq.message.message_id, reply_markup: markup };
    if (/^https:\/\//.test(poster || "")) { const r = await tg("sendPhoto", Object.assign({}, base, { photo: poster, caption })); if (r.ok) { return; } }
    await tg("sendMessage", Object.assign({}, base, { text: caption }));
}
async function menuCallback(cq) {
    const a = String(cq.data || "").split(":");               // gs : act : tok : ...
    const act = a[1], tok = a[2];
    if (!/^[a-z]$/.test(act || "") || !/^[0-9a-f]{8}$/.test(tok || "") || !cq.message || !hasRedis()) { await tg("answerCallbackQuery", { callback_query_id: cq.id }); return; }
    const [raw] = await redis([["GET", "tg:gs:r:" + tok]]);
    let st = null; try { st = raw ? JSON.parse(raw) : null; } catch (e) { st = null; }
    if (!st) { await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "This menu has expired. Search again: /sub <name>", show_alert: true }); return; }
    if (cq.from.id !== st.u) { await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "මේ menu එක වෙන කෙනෙක්ගේ search එකක්. ඔයාගේ එක හොයන්න: /sub <name>", show_alert: true }); return; }
    await tg("answerCallbackQuery", { callback_query_id: cq.id });
    const edit = async v => { await tg("editMessageText", Object.assign({ chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: "HTML" }, v)); };
    if (act === "l") { const k = a[3] === "m" ? "m" : a[3] === "t" ? "t" : ""; await edit(await listView(tok, st, k, Number(a[4]) || 0)); return; }
    const hit = st.hits[Number(a[3])];
    if (!hit) { return; }
    const rd = await readyMeta([hit.id]), rm = rd[hit.id] || null;
    const back = [{ text: "‹ Back", callback_data: "gs:l:" + tok + ":a:0" }];
    if (act === "p") {
        if (hit.type !== "tv") { await sendCard(cq, hit, rm, 0, 0); return; }
        const sd = await tvSeasons(hit.id);
        if (!sd) { await sendCard(cq, hit, rm, 0, 0); return; }                  // no season list: show the title card
        const rows = []; let row = [];
        sd.seasons.forEach(x => {
            const have = rm ? Object.values(rm.eps || {}).filter(e => e.s === x.n).length : 0;
            row.push({ text: "S" + x.n + (have ? " ✅" : ""), callback_data: "gs:n:" + tok + ":" + a[3] + ":" + x.n + ":0" });
            if (row.length === 4) { rows.push(row); row = []; }
        });
        if (row.length) { rows.push(row); }
        rows.push(back);
        await edit({ text: "📺 <b>" + esc(hit.t) + (hit.y ? " (" + esc(hit.y) + ")" : "") + "</b>\nSeason එක තෝරන්න 👇", reply_markup: { inline_keyboard: rows }, disable_web_page_preview: true });
        return;
    }
    if (act === "n") {
        const sn = Number(a[4]) || 1, pg = Math.max(0, Number(a[5]) || 0), PER = 30;
        const sd = await tvSeasons(hit.id), cnt = ((sd && sd.seasons.find(x => x.n === sn)) || {}).c || 0;
        if (!cnt) { await sendCard(cq, hit, rm, 0, 0); return; }
        const rows = []; let row = [];
        for (let e = pg * PER + 1; e <= Math.min(cnt, (pg + 1) * PER); e++) {
            row.push({ text: "E" + e + (rm && (rm.eps || {})[sn + "x" + e] ? " ✅" : ""), callback_data: "gs:e:" + tok + ":" + a[3] + ":" + sn + ":" + e });
            if (row.length === 5) { rows.push(row); row = []; }
        }
        if (row.length) { rows.push(row); }
        const nav = [];
        if (pg > 0) { nav.push({ text: "‹ Prev", callback_data: "gs:n:" + tok + ":" + a[3] + ":" + sn + ":" + (pg - 1) }); }
        if ((pg + 1) * PER < cnt) { nav.push({ text: "Next ›", callback_data: "gs:n:" + tok + ":" + a[3] + ":" + sn + ":" + (pg + 1) }); }
        if (nav.length) { rows.push(nav); }
        rows.push([{ text: "‹ Seasons", callback_data: "gs:p:" + tok + ":" + a[3] }]);
        await edit({ text: "📺 <b>" + esc(hit.t) + "</b> · Season " + sn + "\nEpisode එක තෝරන්න 👇 (✅ = ready)", reply_markup: { inline_keyboard: rows }, disable_web_page_preview: true });
        return;
    }
    if (act === "e") { await sendCard(cq, hit, rm, Number(a[4]) || 1, Number(a[5]) || 1); }
}


// ---- bot users: who used the bot (private chat or group search). Counted from the day this was added; Telegram gives no history. ----
const lkDay = t => new Date((t || Date.now()) + 5.5 * 3600e3).toISOString().slice(0, 10);       // Sri Lanka day
async function trackUser(m, src, searched) {
    if (!hasRedis() || !m || !m.from || m.from.is_bot) { return; }
    try {
        const uid = String(m.from.id), now = Date.now(), day = lkDay(now);
        const name = ([m.from.first_name, m.from.last_name].filter(Boolean).join(" ") + (m.from.username ? " @" + m.from.username : "")).trim().slice(0, 60) || uid;
        const [isNew] = await redis([["SADD", "tg:u:all", uid]]);
        const cmds = [["SADD", src === "p" ? "tg:u:priv" : "tg:u:grp", uid], ["SADD", "tg:u:d:" + day, uid], ["EXPIRE", "tg:u:d:" + day, 45 * 86400], ["HSET", "tg:u:name", uid, name], ["HSET", "tg:u:last", uid, String(now)]];
        if (Number(isNew) === 1) { cmds.push(["HSET", "tg:u:first", uid, String(now)], ["INCR", "tg:u:new:" + day], ["EXPIRE", "tg:u:new:" + day, 45 * 86400]); }
        if (searched) { cmds.push(["INCR", "tg:u:s:" + day], ["EXPIRE", "tg:u:s:" + day, 45 * 86400], ["ZINCRBY", "tg:u:top", 1, uid]); }
        await redis(cmds);
    } catch (e) { /* counting must never break the bot */ }
}
async function usersReport() {
    const day = lkDay(), days = Array.from({ length: 30 }, (_, i) => lkDay(Date.now() - i * 86400e3));
    const r = await redis([["SCARD", "tg:u:all"], ["SCARD", "tg:u:priv"], ["SCARD", "tg:u:grp"], ["GET", "tg:u:new:" + day], ["GET", "tg:u:s:" + day],
        ["ZREVRANGE", "tg:u:top", 0, 4, "WITHSCORES"], ...days.map(d => ["SMEMBERS", "tg:u:d:" + d])]);
    const sets = r.slice(6).map(x => new Set(x || []));
    const union = n => { const u = new Set(); sets.slice(0, n).forEach(x => x.forEach(v => u.add(v))); return u.size; };
    const top = r[5] || [], names = top.length ? (await redis([["HMGET", "tg:u:name", ...top.filter((_, i) => i % 2 === 0)]]))[0] || [] : [];
    const lines = [];
    for (let i = 0; i < top.length; i += 2) { lines.push((i / 2 + 1) + ". " + esc(names[i / 2] || top[i]) + " (" + top[i + 1] + ")"); }
    return "📊 <b>SinSubz bot users</b>\n\n👥 Total: <b>" + (r[0] || 0) + "</b>  (bot chat " + (r[1] || 0) + " · group " + (r[2] || 0) + ")\n🆕 New today: " + (r[3] || 0)
        + "\n🟢 Active today: " + sets[0].size + " · 7 days: " + union(7) + " · 30 days: " + union(30) + "\n🔎 Searches today: " + (r[4] || 0)
        + (lines.length ? "\n\n🏆 Top searchers\n" + lines.join("\n") : "") + "\n\n<i>Counted since this feature was added.</i>";
}

let groupNumericId = null;
async function hook(req, res) {
    try {
        if (req.method !== "POST" || !process.env.TG_BOT_TOKEN) { return res.status(200).json({ ok: true }); }
        if (String(req.headers["x-telegram-bot-api-secret-token"] || "") !== hookSecret()) { return res.status(401).json({ error: "no" }); }
        const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
        const m = body.message || body.edited_message;
        const group = groupRef(), channel = channelRef();
        const inChannel = async uid => { const r = await tg("getChatMember", { chat_id: channel, user_id: uid }); if (!r.ok) { return null; } const st = r.result.status; return /^(creator|administrator|member)$/.test(st) || (st === "restricted" && !!r.result.is_member); };
        const FULL = { can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true, can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true, can_add_web_page_previews: true };
        const link = /^@/.test(channel) ? "https://t.me/" + channel.slice(1) : "";

        // 1) the "I have joined" button: open the chat for that person once they are in the channel
        const cq = body.callback_query;
        if (cq && /^chk:\d+$/.test(String(cq.data || "")) && group && channel) {
            const want = Number(String(cq.data).slice(4));
            if (cq.from.id !== want) { await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "This button is for the new member." }); return res.status(200).json({ ok: true }); }
            const ok = await inChannel(want);
            if (ok === false) { await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "Join the channel first, then press this button.", show_alert: true }); return res.status(200).json({ ok: true }); }
            const gmem = await tg("getChatMember", { chat_id: cq.message.chat.id, user_id: want });
            if (gmem.ok && gmem.result.status === "restricted") { await tg("restrictChatMember", { chat_id: cq.message.chat.id, user_id: want, permissions: FULL }); }       // only people muted by the older rule need this
            await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "✅ Done! You can chat now." });
            await tg("deleteMessage", { chat_id: cq.message.chat.id, message_id: cq.message.message_id });
            return res.status(200).json({ ok: true });
        }

        // 1b) the search menu buttons (results -> season -> episode)
        if (cq && /^gs:/.test(String(cq.data || "")) && cq.message && cq.message.chat && cq.message.chat.type === "private") {
            await menuCallback(cq).catch(() => {});
            return res.status(200).json({ ok: true });
        }
        if (cq && /^gs:/.test(String(cq.data || "")) && group && cq.message && cq.message.chat) {
            if (groupNumericId === null) { const g = await tg("getChat", { chat_id: group }); groupNumericId = g.ok ? String(g.result.id) : ""; }
            if (groupNumericId && String(cq.message.chat.id) === groupNumericId) { await menuCallback(cq).catch(() => {}); }
            else { await tg("answerCallbackQuery", { callback_query_id: cq.id }); }
            return res.status(200).json({ ok: true });
        }

        // 2) somebody just joined the group: no chat permission until they have joined the channel
        if (m && m.new_chat_members && group && channel && /group/.test(String(m.chat && m.chat.type))) {
            if (groupNumericId === null) { const g = await tg("getChat", { chat_id: group }); groupNumericId = g.ok ? String(g.result.id) : ""; }
            if (groupNumericId && String(m.chat.id) === groupNumericId) {
                for (const u of m.new_chat_members) {
                    if (u.is_bot) { continue; }
                    if ((await inChannel(u.id)) !== false) { continue; }
                    const name = esc([u.first_name, u.last_name].filter(Boolean).join(" ") || "friend");
                    const rows = [];
                    if (link) { rows.push([{ text: "📢 Join the channel", url: link }]); }
                    rows.push([{ text: "✅ I have joined", callback_data: "chk:" + u.id }]);
                    await tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", reply_markup: { inline_keyboard: rows },
                        text: "👋 Welcome <a href=\"tg://user?id=" + u.id + "\">" + name + "</a>!\nChat කරන්න කලින් අපේ channel එකට join වෙන්න, ඊට පස්සේ පහළ \"I have joined\" ඔබන්න. එතකොට chat කරන්න පුළුවන්. 🙏" });
                }
            }
            return res.status(200).json({ ok: true });
        }
        // private chat with the bot: "/link 123456" (code from the admin panel) saves this chat for the daily summary
        if (m && m.from && !m.from.is_bot && m.chat && m.chat.type === "private" && hasRedis()) {
            const mm = String(m.text || "").match(/^\/link(?:@\w+)?\s+(\d{6})\s*$/);
            if (mm) {
                const [code] = await redis([["GET", "tg:claim"]]);
                if (code && String(code) === mm[1]) {
                    await redis([["SET", "tg:admin", String(m.chat.id)], ["DEL", "tg:claim"]]);
                    await tg("sendMessage", { chat_id: m.chat.id, text: "✅ Linked. The daily SinSubz summary will come to this chat." });
                } else { await tg("sendMessage", { chat_id: m.chat.id, text: "That code is wrong or expired. Press \"Link my Telegram\" in the admin panel again." }); }
            }
            else if (body.message && /^\/users(?:@\w+)?\s*$/i.test(String(m.text || ""))) {
                const [adm] = await redis([["GET", "tg:admin"]]);
                if (adm && String(adm) === String(m.chat.id)) { await tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", text: await usersReport() }); }
                else { await tg("sendMessage", { chat_id: m.chat.id, text: "This command is for the site owner. Link your Telegram first: Admin panel, Link my Telegram." }); }
            }
            else if (body.message && /^\/start(?:@\w+)?(?:\s|$)/i.test(String(m.text || ""))) {
                await trackUser(m, "p", false);
                await tg("sendMessage", { chat_id: m.chat.id, parse_mode: "HTML", disable_web_page_preview: true,
                    text: "👋 <b>SinSubz</b>\nFilm / TV series නමක් ටයිප් කරන්න, ඒකට Sinhala subtitle එක හොයලා දෙන්නම්.\nඋදා: <code>Inception</code>\n\nReady subs ඔක්කොම බලන්න පහළ බොත්තම ඔබන්න 👇",
                    reply_markup: { inline_keyboard: [[{ text: "📱 Open the SinSubz app", web_app: { url: SITE + "/tg" } }]] } });
            }
            else if (body.message) { await groupSearch(m); }
            return res.status(200).json({ ok: true });
        }
        if (!m || !m.from || !group || !channel || m.from.is_bot || m.sender_chat || m.new_chat_members || m.left_chat_member) { return res.status(200).json({ ok: true }); }
        if (!/group/.test(String(m.chat && m.chat.type))) { return res.status(200).json({ ok: true }); }
        if (groupNumericId === null) { const g = await tg("getChat", { chat_id: group }); groupNumericId = g.ok ? String(g.result.id) : ""; }
        if (!groupNumericId || String(m.chat.id) !== groupNumericId) { return res.status(200).json({ ok: true }); }       // another chat: leave alone

        // admin tool: reply "/unmute" to the bot's welcome message (or to the person's message) to lift the old mute
        if (body.message && /^\/unmute(?:@\w+)?\s*$/i.test(String(m.text || "")) && m.reply_to_message) {
            const am = await tg("getChatMember", { chat_id: group, user_id: m.from.id });
            if (am.ok && /^(creator|administrator)$/.test(am.result.status)) {
                const rp = m.reply_to_message;
                const ent = (rp.entities || []).find(x => x.type === "text_link" && /^tg:\/\/user\?id=\d+$/.test(String(x.url || ""))) || (rp.entities || []).find(x => x.type === "text_mention" && x.user);
                const target = ent ? (ent.user ? ent.user.id : Number(String(ent.url).split("=")[1])) : (rp.from && !rp.from.is_bot ? rp.from.id : 0);
                if (target) {
                    const tm = await tg("getChatMember", { chat_id: m.chat.id, user_id: target });
                    if (tm.ok && tm.result.status === "restricted") { await tg("restrictChatMember", { chat_id: m.chat.id, user_id: target, permissions: FULL }); }
                    await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "✅ Unmuted." });
                }
            }
            return res.status(200).json({ ok: true });
        }
        const uid = m.from.id;
        if (hasRedis()) { const [seen] = await redis([["GET", "tg:in:" + uid]]); if (seen) { if (body.message) { await groupSearch(m); } return res.status(200).json({ ok: true }); } }
        const gm = await tg("getChatMember", { chat_id: group, user_id: uid });
        if (gm.ok && /^(creator|administrator)$/.test(gm.result.status)) { if (body.message) { await groupSearch(m); } return res.status(200).json({ ok: true }); }
        const cm = await tg("getChatMember", { chat_id: channel, user_id: uid });
        if (!cm.ok) { return res.status(200).json({ ok: true }); }                   // cannot tell (bot not admin in the channel?): never punish
        const st = cm.result.status;
        if (/^(creator|administrator|member)$/.test(st) || (st === "restricted" && cm.result.is_member)) {
            if (hasRedis()) { await redis([["SET", "tg:in:" + uid, "1", "EX", "600"]]); }
            if (body.message) { await groupSearch(m); }
            return res.status(200).json({ ok: true });
        }
        await tg("deleteMessage", { chat_id: m.chat.id, message_id: m.message_id });
        let warn = true;
        if (hasRedis()) { const [ok] = await redis([["SET", "tg:w:" + uid, "1", "EX", "20", "NX"]]); warn = ok === "OK"; }       // a reminder at most every 20 seconds per person
        if (warn) {
            const link = /^@/.test(channel) ? "https://t.me/" + channel.slice(1) : "";
            const name = esc([m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || "friend");
            await tg("sendMessage", Object.assign({
                chat_id: m.chat.id,
                text: "👋 <a href=\"tg://user?id=" + uid + "\">" + name + "</a>, ඔයාගේ message එක අයින් කළා.\nමේ group එකේ chat කරන්න සහ bot එක පාවිච්චි කරන්න කලින් අපේ channel එකට join වෙන්න, ඊට පස්සේ පහළ \"I have joined\" ඔබන්න. 🙏",
                parse_mode: "HTML",
                reply_markup: { inline_keyboard: (link ? [[{ text: "📢 Join the channel", url: link }]] : []).concat([[{ text: "✅ I have joined", callback_data: "chk:" + uid }]]) }
            }, {}));
        }
        return res.status(200).json({ ok: true });
    } catch (e) { return res.status(200).json({ ok: true }); }
}

async function sethook(req, res) {
    if (!require("./_admin.js").isAdmin(req)) { return res.status(401).json({ error: "Admin key needed" }); }
    if (!process.env.TG_BOT_TOKEN) { return res.status(200).json({ ok: false, error: "TG_BOT_TOKEN is not set." }); }
    const off = /(?:^|[?&])off=1(?:&|$)/.test(String(req.url || ""));
    if (hasRedis()) { await redis([off ? ["SET", "tg:ruleoff", "1"] : ["DEL", "tg:ruleoff"]]); }       // "Turn off" is the only thing that keeps the rule off
    const r = off ? await tg("deleteWebhook", { drop_pending_updates: true })
        : await tg("setWebhook", { url: SITE + "/api/stats?tg=hook", secret_token: hookSecret(), allowed_updates: ["message", "edited_message", "callback_query"], drop_pending_updates: true });
    let note = "";
    if (!off && r.ok) {
        const c = channelRef();
        const me = await tg("getMe");
        const cm = c && me.ok ? await tg("getChatMember", { chat_id: c, user_id: me.result.id }) : { ok: false };
        if (!c) { note = " The channel is missing from TG_CHAT_ID (group first, then the channel)."; }
        else if (!cm.ok || !/^(administrator|creator)$/.test(cm.result.status)) { note = " But the bot is not an admin of the channel yet, so the rule will not work."; }
    }
    return res.status(200).json({ ok: !!r.ok, error: r.ok ? note.trim() : (r.description || "Telegram refused it") });
}

// The join-channel rule is ON by default and stays on: called by the daily cron, it puts the Telegram webhook back whenever it is
// missing, points somewhere else or keeps failing (Telegram drops it after errors, a new host, a changed token ...). Only
// "Turn off" in the admin panel (flag tg:ruleoff) stops this.
async function keepHook() {
    try {
        if (!ready() || !hasRedis() || !channelRef()) { return; }
        const [off] = await redis([["GET", "tg:ruleoff"]]);
        if (off) { return; }
        const want = SITE + "/api/stats?tg=hook";
        const info = await tg("getWebhookInfo");
        const w = (info && info.result) || {};
        const failing = w.last_error_date && (Date.now() / 1000 - w.last_error_date) < 3600;
        if (info.ok && w.url === want && !failing) { return; }
        await tg("setWebhook", { url: want, secret_token: hookSecret(), allowed_updates: ["message", "edited_message", "callback_query"] });
    } catch (e) { /* never blocks the cron */ }
}

module.exports = { postNew, postSeasonDone, test, ready, hook, sethook, keepHook };
