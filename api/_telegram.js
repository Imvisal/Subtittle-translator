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
//   - on the Ready list  -> "Download Sinhala subtitle" (the title page)
//   - not ready yet      -> "Get Sinhala sub" (opens the SinSubz translator on that title)
// Commands always answer (/sub <name>, /search <name>, /find <name>). A plain short message answers only when it IS a Ready title
// (so ordinary chat gets no reply). One answer per person every 8 seconds.
// ---------------------------------------------------------------------------------------------------------------
const normT = t => String(t || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
async function findTitle(q) {
    const out = [];
    const key = process.env.OMDB_API_KEY;
    if (key) {
        try {
            const r = await fetch("https://www.omdbapi.com/?apikey=" + encodeURIComponent(key) + "&s=" + encodeURIComponent(q) + "&page=1", { signal: AbortSignal.timeout(5000) });
            const j = await r.json();
            if (j && j.Response === "True") { (j.Search || []).filter(x => x.Type === "movie" || x.Type === "series").forEach(x => out.push({ id: x.imdbID, t: x.Title, y: String(x.Year || "").slice(0, 4), type: x.Type === "series" ? "tv" : "movie", p: x.Poster && x.Poster !== "N/A" ? x.Poster : "" })); }
        } catch (e) { /* TMDB below */ }
    }
    if (!out.length) {
        try {
            const alt = await require("./search.js").tmdbSearch(q);
            (alt || []).forEach(x => out.push({ id: x.imdbID, t: x.title, y: String(x.year || "").slice(0, 4), type: x.type === "series" ? "tv" : "movie", p: x.poster || "" }));
        } catch (e) { /* nothing */ }
    }
    const nq = normT(q);
    out.sort((a, b) => (normT(b.t) === nq) - (normT(a.t) === nq));       // an exact title first
    return out;
}
async function groupSearch(m) {
    try {
        let text = String(m.text || m.caption || "").replace(/\s+/g, " ").trim();
        if (!text || text.length > 80 || /https?:|www\.|t\.me\//i.test(text)) { return; }
        const cmd = text.match(/^\/(?:sub|search|find|s)(?:@\w+)?(?:\s+(.+))?$/i);
        let q = text, forced = false;
        if (cmd) { forced = true; q = (cmd[1] || "").trim(); if (!q) { await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "🔎 Film / TV series / anime නමක් එක්ක: /sub Inception" }); return; } }
        else if (text.charAt(0) === "/" || text.length < 3 || text.split(" ").length > 6 || !/[A-Za-z]{3}/.test(text)) { return; }
        if (hasRedis()) { const [ok] = await redis([["SET", "tg:gs:" + m.from.id, "1", "EX", "8", "NX"]]); if (ok !== "OK") { return; } }
        const hits = await findTitle(q);
        if (!hits.length) { if (forced) { await tg("sendMessage", { chat_id: m.chat.id, reply_to_message_id: m.message_id, text: "😕 \"" + q + "\" හොයාගන්න බැරි වුණා. නම හරියට ඉංග්‍රීසියෙන් ලියන්න.\n" + SITE }); } return; }
        const hit = hits[0];
        if (!forced && normT(hit.t) !== normT(q) && !(normT(q).length >= 5 && normT(hit.t).indexOf(normT(q)) === 0)) { return; }       // plain chat: only a clear title match
        const [raw] = hasRedis() ? await redis([["HGET", "rdy:idx", hit.id]]) : [null];
        let rm = null; try { rm = raw ? JSON.parse(raw) : null; } catch (e) { rm = null; }
        const poster = (rm && rm.p) || hit.p;
        const tv = (rm ? rm.type : hit.type) === "tv";
        let caption, markup;
        if (rm) {
            const slug = rm.slug || String(rm.t || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
            const url = SITE + (tv ? "/tv/" : "/film/") + slug + "-sinhala-subtitles";
            const eps = Object.keys(rm.eps || {}).length;
            caption = "🎬 <b>" + esc(rm.t) + (rm.y ? " (" + esc(rm.y) + ")" : "") + "</b>\n" + (tv ? "📺 TV series" + (eps ? " · " + eps + " episodes ready" : "") : "🎥 Movie") + "\n\n✅ Sinhala subtitle ready\n\n⬇️ " + url;
            markup = { inline_keyboard: [[{ text: "Download Sinhala subtitle", url }], [{ text: "IMDb", url: "https://www.imdb.com/title/" + hit.id + "/" }]] };
        } else {
            const url = SITE + "/?pick=" + hit.id + "&t=" + encodeURIComponent(hit.t) + "&y=" + encodeURIComponent(hit.y) + "&ty=" + (tv ? "series" : "movie") + (/^https:\/\//.test(hit.p) ? "&p=" + encodeURIComponent(hit.p) : "");
            caption = "🎬 <b>" + esc(hit.t) + (hit.y ? " (" + esc(hit.y) + ")" : "") + "</b>\n" + (tv ? "📺 TV series" : "🎥 Movie") + "\n\n⏳ තාම Ready list එකේ නෑ.\nSinSubz එකෙන් සිංහලට පරිවර්තනය කරගන්න පුළුවන් (විනාඩි කීපයක් යනවා):\n\n⬇️ " + url;
            markup = { inline_keyboard: [[{ text: "Get Sinhala sub", url }], [{ text: "IMDb", url: "https://www.imdb.com/title/" + hit.id + "/" }]] };
        }
        const base = { chat_id: m.chat.id, parse_mode: "HTML", reply_to_message_id: m.message_id, reply_markup: markup };
        if (/^https:\/\//.test(poster || "")) {
            const r = await tg("sendPhoto", Object.assign({}, base, { photo: poster, caption }));
            if (r.ok) { return; }
        }
        await tg("sendMessage", Object.assign({}, base, { text: caption, disable_web_page_preview: false }));
    } catch (e) { /* the group search must never break the bot */ }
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
            await tg("restrictChatMember", { chat_id: cq.message.chat.id, user_id: want, permissions: FULL });
            await tg("answerCallbackQuery", { callback_query_id: cq.id, text: "✅ Done! You can chat now." });
            await tg("deleteMessage", { chat_id: cq.message.chat.id, message_id: cq.message.message_id });
            return res.status(200).json({ ok: true });
        }

        // 2) somebody just joined the group: no chat permission until they have joined the channel
        if (m && m.new_chat_members && group && channel && /group/.test(String(m.chat && m.chat.type))) {
            if (groupNumericId === null) { const g = await tg("getChat", { chat_id: group }); groupNumericId = g.ok ? String(g.result.id) : ""; }
            if (groupNumericId && String(m.chat.id) === groupNumericId) {
                for (const u of m.new_chat_members) {
                    if (u.is_bot) { continue; }
                    if ((await inChannel(u.id)) !== false) { continue; }
                    await tg("restrictChatMember", { chat_id: m.chat.id, user_id: u.id, permissions: { can_send_messages: false } });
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
            return res.status(200).json({ ok: true });
        }
        if (!m || !m.from || !group || !channel || m.from.is_bot || m.sender_chat || m.new_chat_members || m.left_chat_member) { return res.status(200).json({ ok: true }); }
        if (!/group/.test(String(m.chat && m.chat.type))) { return res.status(200).json({ ok: true }); }
        if (groupNumericId === null) { const g = await tg("getChat", { chat_id: group }); groupNumericId = g.ok ? String(g.result.id) : ""; }
        if (!groupNumericId || String(m.chat.id) !== groupNumericId) { return res.status(200).json({ ok: true }); }       // another chat: leave alone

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
        if (hasRedis()) { const [ok] = await redis([["SET", "tg:w:" + uid, "1", "EX", "300", "NX"]]); warn = ok === "OK"; }       // one reminder per 5 minutes
        if (warn) {
            const link = /^@/.test(channel) ? "https://t.me/" + channel.slice(1) : "";
            const name = esc([m.from.first_name, m.from.last_name].filter(Boolean).join(" ") || "friend");
            await tg("sendMessage", Object.assign({
                chat_id: m.chat.id,
                text: "👋 <a href=\"tg://user?id=" + uid + "\">" + name + "</a>, ඔයාගේ message එක අයින් කළා.\nමේ group එකේ chat කරන්න කලින් අපේ channel එකට join වෙන්න, ඊට පස්සේ ආයෙත් message එක යවන්න. 🙏",
                parse_mode: "HTML"
            }, link ? { reply_markup: { inline_keyboard: [[{ text: "📢 Join the channel", url: link }]] } } : {}));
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
