/* SinSubz — public comments (website only).

   GET    /api/comments?sort=new|old&offset=0&limit=4   -> { total, comments:[{ id,t,name,text,owner,film,mine,replies:[...] }] }
   POST   /api/comments   { text, parent?, film?, website? }   header Authorization: Bearer <Firebase ID token>
   DELETE /api/comments?id=<id>[&parent=<id>]                  author or owner only

   Posting needs Google sign-in; the displayed name comes from the Google account (checked on the
   server). The email is never stored with a comment or shown. The owner (OWNER_EMAIL, default the
   site owner's Gmail, email verified by Google) gets owner:true, shown as a green tick + "Owner".
   Redis: list cm:ids (newest 100), cm:c:<id> JSON, cm:r:<id> list of replies (oldest first, max 40). */
"use strict";

const { hasRedis, redis, verifyGoogleUser, clean, sha, crypto } = require("./_google");

const MAX_COMMENTS = 100;
const MAX_REPLIES = 40;
const MAX_PER_HOUR = 10;
const LINK = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|lk|xyz|info|ru|top|site|co|me|ly|tk|cc)\b)/i;

const parse = raw => { try { return JSON.parse(raw); } catch (e) { return null; } };

// who = the verified signed-in visitor (or null). can = may this visitor delete it (own comment, or the owner)
// Premium accounts get a badge next to their name. Looked up live (u:prem: uidKey -> expiry ms), so it ends with the plan.
const uidKey = uid => sha(String(uid)).toString("hex").slice(0, 24);
async function premiumSet(items) {
    const keys = [...new Set(items.filter(Boolean).map(c => uidKey(c.uid)))];
    const set = new Set();
    set.profiles = {};
    if (!keys.length) { return set; }
    try {
        const [vals, profs] = await redis([["HMGET", "u:prem", ...keys], ["HMGET", "u:prof", ...keys]]);
        (vals || []).forEach((v, i) => { if (Number(v) > Date.now()) { set.add(keys[i]); } });
        (profs || []).forEach((v, i) => { const p = v && parse(v); if (p) { set.profiles[keys[i]] = p; } });
    } catch (e) { /* no badge / nickname if the database hiccups */ }
    return set;
}

function publicView(c, who, prem) {
    const mine = !!who && c.uid === who.uid;
    const prof = (prem && prem.profiles && prem.profiles[uidKey(c.uid)]) || {};
    return {
        id: c.id, t: c.t, name: prof.n || c.name, pic: prof.p || (/^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s"<>]{1,400}$/i.test(c.ph || "") ? c.ph : ""), text: c.text,
        owner: !!c.owner, film: c.film || "", premium: !!(prem && prem.has(uidKey(c.uid))),
        mine, can: mine || !!(who && who.owner)
    };
}

module.exports = async function handler(req, res) {

    if (!hasRedis()) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(200).json({ enabled: false, total: 0, comments: [] });
    }

    try {
        // ------------------------------------------------ read
        if (req.method === "GET") {
            const q = req.query || {};
            const sort = q.sort === "old" ? "old" : "new";
            const offset = Math.max(0, Math.min(MAX_COMMENTS, parseInt(q.offset, 10) || 0));
            const limit = Math.max(1, Math.min(20, parseInt(q.limit, 10) || 4));

            let who = null;
            if (req.headers.authorization) {
                who = await verifyGoogleUser(req).catch(() => null);
                res.setHeader("Cache-Control", "no-store");
            } else {
                res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=300");
            }

            const tId = /^tt\d{5,10}$/.test(String(q.t || "")) ? String(q.t) : "";
            let total, ids;
            if (tId) {                                              // one title's own comments
                const LIST = "cm:t:" + tId;
                total = Number((await redis([["LLEN", LIST]]))[0]) || 0;
                if (!total || offset >= total) return res.status(200).json({ enabled: true, total, comments: [] });
                let from, to;
                if (sort === "new") { from = offset; to = offset + limit - 1; }
                else { from = Math.max(0, total - offset - limit); to = total - offset - 1; }
                ids = (await redis([["LRANGE", LIST, from, to]]))[0] || [];
                if (sort === "old") ids = ids.reverse();
            } else {                                                // the home list: general comments only (not the ones written on film / TV pages)
                const every = (await redis([["LRANGE", "cm:ids", 0, -1]]))[0] || [];
                let kept = [];
                if (every.length) {
                    const vals = (await redis([["MGET", ...every.map(id => "cm:c:" + id)]]))[0] || [];
                    kept = every.filter((id, i) => { const c = parse(vals[i]); return c && !c.imdb; });
                }
                total = kept.length;
                if (!total || offset >= total) return res.status(200).json({ enabled: true, total, comments: [] });
                ids = (sort === "new" ? kept : kept.slice().reverse()).slice(offset, offset + limit);
            }
            if (!ids.length) return res.status(200).json({ enabled: true, total, comments: [] });

            const rows = await redis([
                ["MGET", ...ids.map(id => "cm:c:" + id)],
                ...ids.map(id => ["LRANGE", "cm:r:" + id, 0, MAX_REPLIES - 1])
            ]);

            const all = [];
            ids.forEach((id, i) => {
                all.push(parse((rows[0] || [])[i]));
                (rows[i + 1] || []).forEach(r => all.push(parse(r)));
            });
            const prem = await premiumSet(all);

            const comments = [];
            ids.forEach((id, i) => {
                const c = parse((rows[0] || [])[i]);
                if (!c) return;
                const view = publicView(c, who, prem);
                view.replies = (rows[i + 1] || []).map(parse).filter(Boolean).map(r => publicView(r, who, prem));
                comments.push(view);
            });

            return res.status(200).json({ enabled: true, total, comments });
        }

        // ------------------------------------------------ write / delete (signed in)
        const who = await verifyGoogleUser(req).catch(() => null);
        if (!who) return res.status(401).json({ error: "Please sign in with Google first." });
        res.setHeader("Cache-Control", "no-store");

        if (req.method === "POST") {
            const body = req.body && typeof req.body === "object" ? req.body : {};

            // hidden field: real people leave it empty, bots fill it. Pretend it worked.
            if (clean(body.website, 10)) return res.status(200).json({ ok: true });

            // accounts blocked from the admin panel cannot post
            const blockedRes = await redis([["SISMEMBER", "u:blocked", sha(who.uid).toString("hex").slice(0, 24)]]);
            if (Number(blockedRes[0]) === 1) return res.status(403).json({ error: "You cannot post comments." });

            const text = clean(body.text, 600);
            if (text.length < 2) return res.status(400).json({ error: "Please write a little more." });
            if (!who.owner && LINK.test(text)) return res.status(400).json({ error: "Links are not allowed in comments." });

            const parent = clean(body.parent, 40);
            const film = clean(body.film, 80);
            let imdb = /^tt\d{5,10}$/.test(String(body.imdb || "")) ? String(body.imdb) : "";
            // the popup after a translation on the home page only knows the file name: match it to a Ready title so
            // the comment shows on that film / TV page too
            if (!imdb && !parent && film) {
                try {
                    const norm = v => String(v || "").toLowerCase().replace(/[^a-z0-9]+/g, "");
                    const f = norm(film);
                    const [flat] = await redis([["HGETALL", "rdy:idx"]]);
                    let best = null;
                    for (let i = 0; flat && i + 1 < flat.length; i += 2) {
                        let m; try { m = JSON.parse(flat[i + 1]); } catch (e) { continue; }
                        const t = norm(m && m.t);
                        if (t.length < 3 || !f.startsWith(t)) continue;
                        const rest = f.slice(t.length);
                        if (m.y && /^(19|20)\d\d/.test(rest) && rest.slice(0, 4) !== String(m.y)) continue;
                        if (!best || t.length > best.len) best = { id: flat[i], len: t.length };
                    }
                    if (best && /^tt\d{5,10}$/.test(best.id)) imdb = best.id;
                } catch (e) { /* stays a general comment */ }
            }

            const uk = uidKey(who.uid);
            const [count] = await redis([["INCR", "cm:rl:" + uk], ["EXPIRE", "cm:rl:" + uk, 3600]]);
            if (Number(count) > MAX_PER_HOUR) return res.status(429).json({ error: "Too many comments. Please try again later." });

            // the exact same text twice in a row is almost always a double click or a bot
            const hash = sha(text).toString("hex").slice(0, 16);
            const last = (await redis([["GET", "cm:last:" + uk]]))[0];
            if (last === hash) return res.status(200).json({ ok: true });
            await redis([["SET", "cm:last:" + uk, hash, "EX", 600]]);

            const item = {
                id: crypto.randomBytes(7).toString("hex"),
                t: new Date().toISOString(),
                uid: who.uid,
                name: clean(who.name, 60) || "Google user",
                text,
                owner: who.owner,
                ph: /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[^\s"<>]{1,400}$/i.test(who.photo || "") ? who.photo : "",
                film: parent ? "" : film,
                imdb: parent ? "" : imdb
            };

            if (parent) {
                const p = (await redis([["GET", "cm:c:" + parent]]))[0];
                if (!p) return res.status(404).json({ error: "That comment no longer exists." });
                const n = Number((await redis([["LLEN", "cm:r:" + parent]]))[0]) || 0;
                if (n >= MAX_REPLIES) return res.status(400).json({ error: "This conversation is full." });
                await redis([["RPUSH", "cm:r:" + parent, JSON.stringify(item)]]);
                try {         // tell the person who wrote the comment (not when they answer themselves)
                    const parentItem = JSON.parse(p);
                    if (parentItem && parentItem.uid && String(parentItem.uid) !== String(who.uid)) {
                        await require("./_admin.js").pushNotif(uidKey(parentItem.uid), {
                            type: "reply",
                            title: (item.owner ? "SinSubz replied to your comment" : clean(item.name, 40) + " replied to your comment"),
                            body: clean(item.text, 140),
                            quote: clean(parentItem.text, 90)
                        });
                    }
                } catch (e) { /* the reply is saved anyway */ }
                await require("./_admin.js").logActivity("comment", "Reply: " + String(item.text || item.t || item.body || "").slice(0, 70));
                return res.status(200).json({ ok: true, comment: publicView(item, who, await premiumSet([item])) });
            }

            await redis([
                ["SET", "cm:c:" + item.id, JSON.stringify(item)]
            ].concat(imdb ? [] : [["LPUSH", "cm:ids", item.id]]).concat(imdb ? [["LPUSH", "cm:t:" + imdb, item.id], ["LTRIM", "cm:t:" + imdb, 0, MAX_COMMENTS - 1]] : []));
            await require("./_admin.js").logActivity("comment", "Comment: " + String(item.text || item.t || item.body || "").slice(0, 70));

            // keep the newest 100 only; drop the rest with their replies
            const old = (await redis([["LRANGE", "cm:ids", MAX_COMMENTS, MAX_COMMENTS + 20]]))[0] || [];
            if (old.length) {
                await redis([
                    ["LTRIM", "cm:ids", 0, MAX_COMMENTS - 1],
                    ...old.map(id => ["DEL", "cm:c:" + id, "cm:r:" + id])
                ]);
            }

            return res.status(200).json({ ok: true, comment: publicView(item, who, await premiumSet([item])) });
        }

        if (req.method === "DELETE") {
            const q = req.query || {};
            const id = clean(q.id, 40);
            const parent = clean(q.parent, 40);
            if (!id) return res.status(400).json({ error: "Missing id" });

            if (parent) {
                const list = (await redis([["LRANGE", "cm:r:" + parent, 0, MAX_REPLIES - 1]]))[0] || [];
                const raw = list.find(r => { const o = parse(r); return o && o.id === id; });
                const o = raw && parse(raw);
                if (!o) return res.status(404).json({ error: "Not found" });
                if (!who.owner && o.uid !== who.uid) return res.status(403).json({ error: "Not allowed" });
                await redis([["LREM", "cm:r:" + parent, 1, raw]]);
                return res.status(200).json({ ok: true });
            }

            const c = parse((await redis([["GET", "cm:c:" + id]]))[0]);
            if (!c) return res.status(404).json({ error: "Not found" });
            if (!who.owner && c.uid !== who.uid) return res.status(403).json({ error: "Not allowed" });
            await redis([["DEL", "cm:c:" + id, "cm:r:" + id], ["LREM", "cm:ids", 1, id]].concat(c.imdb ? [["LREM", "cm:t:" + c.imdb, 1, id]] : []));
            return res.status(200).json({ ok: true });
        }

        return res.status(405).json({ error: "Method not allowed" });

    } catch (e) {
        return res.status(500).json({ error: "Something went wrong. Please try again." });
    }
};
