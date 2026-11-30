/* OpenSubtitles (api.opensubtitles.com, REST v1) - third subtitle source, English files only, added to the search list.
   Env: OPENSUBTITLES_API_KEY (+ OPENSUBTITLES_USERNAME and OPENSUBTITLES_PASSWORD: a download needs a login token, kept in Redis ~20 h).
   Free accounts have a small download quota a day; when it is spent the files simply stop downloading (the list still shows). */
"use strict";
const BASE = "https://api.opensubtitles.com/api/v1";
const UA = "SinSubz v1.0";
const key = () => String(process.env.OPENSUBTITLES_API_KEY || "").trim();
const H = extra => Object.assign({ "Api-Key": key(), "User-Agent": UA, "Accept": "application/json", "Content-Type": "application/json" }, extra || {});

async function candidates(imdb, season, episode) {
    if (!key()) { return []; }
    const num = String(imdb).replace(/^tt/, "").replace(/^0+/, "");
    const tv = Number(season) > 0;
    const u = new URL(BASE + "/subtitles");
    if (tv) { u.searchParams.set("parent_imdb_id", num); u.searchParams.set("season_number", String(Number(season))); u.searchParams.set("episode_number", String(Number(episode))); }
    else { u.searchParams.set("imdb_id", num); }
    u.searchParams.set("languages", "en");
    u.searchParams.set("order_by", "download_count");
    const r = await fetch(u.toString(), { headers: H() });
    if (!r.ok) { throw new Error("OpenSubtitles " + r.status); }
    const j = await r.json();
    const out = [];
    (j.data || []).forEach(d => {
        const a = d.attributes || {}; const f = (a.files || [])[0];
        if (!f || !f.file_id) { return; }
        out.push({ downloadUrl: "https://opensubtitles.com/dl/" + f.file_id, fileName: String(f.file_name || a.release || ""), release: String(a.release || f.file_name || ""), language: "EN", languageName: "English", hearingImpaired: !!a.hearing_impaired, source: "opensubtitles" });
    });
    out.sort((a, b) => (a.hearingImpaired ? 1 : 0) - (b.hearingImpaired ? 1 : 0));
    return out.slice(0, 8);
}

async function token() {
    const g = require("./_google");
    try { if (g.hasRedis()) { const t = (await g.redis([["GET", "os:tok"]]))[0]; if (t) { return t; } } } catch (e) { /* login again */ }
    const user = process.env.OPENSUBTITLES_USERNAME, pass = process.env.OPENSUBTITLES_PASSWORD;
    if (!user || !pass) { throw new Error("OPENSUBTITLES_USERNAME / PASSWORD not set"); }
    const r = await fetch(BASE + "/login", { method: "POST", headers: H(), body: JSON.stringify({ username: user, password: pass }) });
    if (!r.ok) { throw new Error("OpenSubtitles login " + r.status); }
    const j = await r.json();
    if (!j.token) { throw new Error("OpenSubtitles login: no token"); }
    try { if (g.hasRedis()) { await g.redis([["SET", "os:tok", j.token, "EX", 72000]]); } } catch (e) { /* ignore */ }
    return j.token;
}

async function fetchSrt(fileId) {
    let tk = await token();
    let r = await fetch(BASE + "/download", { method: "POST", headers: H({ Authorization: "Bearer " + tk }), body: JSON.stringify({ file_id: Number(fileId), sub_format: "srt" }) });
    if (r.status === 401) {        // old token: log in again once
        try { const g = require("./_google"); if (g.hasRedis()) { await g.redis([["DEL", "os:tok"]]); } } catch (e) { /* ignore */ }
        tk = await token();
        r = await fetch(BASE + "/download", { method: "POST", headers: H({ Authorization: "Bearer " + tk }), body: JSON.stringify({ file_id: Number(fileId), sub_format: "srt" }) });
    }
    if (!r.ok) { const err = new Error("OpenSubtitles download " + r.status + (r.status === 406 ? " (daily download quota reached)" : "")); err.status = r.status === 406 ? 429 : r.status; throw err; }
    const j = await r.json();
    if (!j.link || !/^https:\/\//.test(j.link)) { throw new Error("OpenSubtitles: no download link"); }
    const f = await fetch(j.link, { headers: { "User-Agent": UA } });
    if (!f.ok) { throw new Error("OpenSubtitles file " + f.status); }
    const buf = Buffer.from(await f.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) { throw new Error("file too large"); }
    return buf;
}

module.exports = { key, candidates, fetchSrt };
