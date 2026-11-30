/* Jimaku (jimaku.cc) - Japanese subtitle files for ANIME, a source added to the search list (Gemini translates Japanese to Sinhala).
   Env: JIMAKU_API_KEY (free: jimaku.cc -> account -> API key). Auth: header "Authorization: <key>".
   Flow: IMDb id -> TMDB (tv:ID / movie:ID, only when the original language is Japanese) -> GET /api/entries/search?tmdb_id= -> GET /api/entries/{id}/files?episode=N. */
"use strict";
const BASE = "https://jimaku.cc";
const UA = "SinSubz/1.0 (sinsubs.site)";
const key = () => String(process.env.JIMAKU_API_KEY || "").trim();
const H = () => ({ "Authorization": key(), "User-Agent": UA, "Accept": "application/json" });

async function tmdbFind(imdb) {
    const apiKey = process.env.TMDB_API_KEY; if (!apiKey) { return null; }
    const isToken = apiKey.length > 40;
    const r = await fetch("https://api.themoviedb.org/3/find/" + imdb + "?external_source=imdb_id" + (isToken ? "" : "&api_key=" + encodeURIComponent(apiKey)), { headers: isToken ? { Authorization: "Bearer " + apiKey } : {}, signal: AbortSignal.timeout(6000) });
    if (!r.ok) { return null; }
    const j = await r.json();
    const tv = (j.tv_results || [])[0], mv = (j.movie_results || [])[0];
    const hit = tv || mv; if (!hit) { return null; }
    return { id: (tv ? "tv:" : "movie:") + hit.id, ol: hit.original_language || "", tv: !!tv };
}

async function candidates(imdb, season, episode) {
    if (!key()) { return []; }
    const t = await tmdbFind(imdb);
    if (!t || t.ol !== "ja") { return []; }                      // Jimaku only has Japanese material: other titles never reach it
    const sr = await fetch(BASE + "/api/entries/search?tmdb_id=" + encodeURIComponent(t.id) + "&anime=true", { headers: H(), signal: AbortSignal.timeout(7000) });
    if (!sr.ok) { throw new Error("Jimaku search " + sr.status); }
    const entries = await sr.json();
    if (!Array.isArray(entries) || !entries.length) { return []; }
    const ep = t.tv && Number(episode) > 0 ? "?episode=" + Number(episode) : "";
    const fr = await fetch(BASE + "/api/entries/" + entries[0].id + "/files" + ep, { headers: H(), signal: AbortSignal.timeout(7000) });
    if (!fr.ok) { throw new Error("Jimaku files " + fr.status); }
    const files = await fr.json();
    const out = [];
    (Array.isArray(files) ? files : []).forEach(f => {
        if (!f || !f.url || !/\.(srt|ass|ssa|zip)$/i.test(String(f.name || ""))) { return; }
        let u = String(f.url); if (u.charAt(0) === "/") { u = BASE + u; }
        let p; try { p = new URL(u); } catch (e) { return; }
        if (p.hostname !== "jimaku.cc" || p.protocol !== "https:") { return; }
        out.push({ downloadUrl: p.toString(), fileName: String(f.name), release: String(f.name), language: "JA", languageName: "Japanese", fallback: true, hearingImpaired: false, source: "jimaku", _n: String(f.name) });
    });
    out.sort((a, b) => (/\.srt$/i.test(b._n) ? 1 : 0) - (/\.srt$/i.test(a._n) ? 1 : 0));
    return out.slice(0, 8).map(x => { delete x._n; return x; });
}

const okUrl = u => /^https:\/\/jimaku\.cc\/entry\/\d+\/download\/.+/.test(String(u || ""));

// the file as bytes (.srt / .ass, or the first of those out of a ZIP)
async function fetchFile(url) {
    if (!okUrl(url)) { throw new Error("bad Jimaku url"); }
    let r = await fetch(url, { headers: H(), redirect: "manual", signal: AbortSignal.timeout(10000) });
    for (let hop = 0; hop < 3 && r.status >= 300 && r.status < 400; hop++) {
        let next; try { next = new URL(r.headers.get("location") || "", url); } catch (e) { next = null; }
        if (!next || next.protocol !== "https:" || next.hostname !== "jimaku.cc") { throw new Error("blocked redirect"); }
        r = await fetch(next.toString(), { headers: H(), redirect: "manual", signal: AbortSignal.timeout(10000) });
    }
    if (!r.ok) { const e = new Error("Jimaku download " + r.status); e.status = r.status; throw e; }
    let buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) { throw new Error("file too large"); }
    if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
        const AdmZip = require("adm-zip");
        const ent = new AdmZip(buf).getEntries().filter(e => !e.isDirectory && /\.(srt|ass|ssa)$/i.test(e.entryName));
        ent.sort((a, b) => (/\.srt$/i.test(b.entryName) ? 1 : 0) - (/\.srt$/i.test(a.entryName) ? 1 : 0));
        if (!ent.length) { throw new Error("no subtitle inside the ZIP"); }
        buf = ent[0].getData();
    }
    return buf;
}

module.exports = { key, candidates, fetchFile, okUrl };
