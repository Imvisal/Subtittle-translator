/* SubSource (api.subsource.net) - a second subtitle source, used ONLY by the auto runner's gap filler when SubDL has nothing.
   Key: env SUBSOURCE_API_KEY (free key: 60/min, 1,800/hour, 7,200/day). Admin-only endpoints (the runner sends the admin key):
   GET /api/subtitles?ss=1&imdb_id=tt..&season=2&episode=4   -> { results: [ { downloadUrl: "subsource:<id>", release, language } ] }
   GET /api/subtitle-download?ss=<id>                          -> { data: base64 srt }
   GET /api/subtitles?ss=probe&path=/movies/search&searchType=imdb&imdb=tt..   -> the raw SubSource answer (to check parameter names)
   The parameter names / answer shapes are read defensively, because they could not be tested without a key. */
"use strict";
const AdmZip = require("adm-zip");
const BASE = "https://api.subsource.net/api/v1";
const key = () => String(process.env.SUBSOURCE_API_KEY || "").trim();

async function call(path, params, raw) {
    if (!key()) { throw new Error("SUBSOURCE_API_KEY is not set"); }
    const u = new URL(BASE + path);
    Object.keys(params || {}).forEach(k => { if (params[k] != null && params[k] !== "") { u.searchParams.set(k, String(params[k])); } });
    const r = await fetch(u.toString(), { headers: { "X-API-Key": key(), "Accept": "application/json", "User-Agent": "SinSubz" }, redirect: "follow" });
    if (raw) { return r; }
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { /* not json */ }
    if (!r.ok) { const err = new Error("SubSource " + r.status + " " + text.slice(0, 120)); err.status = r.status; throw err; }
    return json;
}

// the first array found in an answer (root, data, results, movies, subtitles ...)
function listOf(j) {
    if (Array.isArray(j)) { return j; }
    if (!j || typeof j !== "object") { return []; }
    for (const k of ["data", "results", "movies", "subtitles", "items"]) {
        if (Array.isArray(j[k])) { return j[k]; }
        if (j[k] && typeof j[k] === "object") { const x = listOf(j[k]); if (x.length) { return x; } }
    }
    return [];
}
const pick = (o, names) => { for (const n of names) { if (o && o[n] != null && o[n] !== "") { return o[n]; } } return null; };
const idOf = o => pick(o, ["movieId", "movie_id", "subtitleId", "subtitle_id", "id"]);
const relOf = o => String(pick(o, ["releaseInfo", "release_info", "release", "releaseName", "release_name", "name", "title", "fileName"]) || "");
const langOf = o => String(pick(o, ["language", "lang", "languageName", "language_name"]) || "").toLowerCase();
const hiOf = o => !!pick(o, ["hearingImpaired", "hearing_impaired", "hi"]);

async function findMovie(imdb) {
    const tries = [{ searchType: "imdb", imdb }, { searchType: "imdb", q: imdb }, { searchType: "imdb", query: imdb }, { imdb }];
    let lastErr = null;
    for (const p of tries) {
        try {
            const j = await call("/movies/search", p);
            const l = listOf(j);
            const hit = l.find(m => String(pick(m, ["imdbId", "imdb_id", "imdb"]) || "").replace(/^tt/, "") === String(imdb).replace(/^tt/, "")) || l[0];
            if (hit && idOf(hit) != null) { return { id: idOf(hit), raw: hit }; }
        } catch (e) { lastErr = e; if (e.status === 401 || e.status === 403 || e.status === 429) { throw e; } }
    }
    if (lastErr) { throw lastErr; }
    return null;
}

// English subtitle entries for one episode (TV: the release name carries SxxExx) or one film
async function candidates(imdb, season, episode) {
    const mv = await findMovie(imdb);
    if (!mv) { return []; }
    const tv = Number(season) > 0;
    const tag = tv ? new RegExp("s0*" + Number(season) + "[\\s._-]*e0*" + Number(episode) + "(?!\\d)|\\b0*" + Number(season) + "x0*" + Number(episode) + "(?!\\d)", "i") : null;
    const out = []; const seen = new Set();
    const tries = [{ movieId: mv.id, language: "english", limit: 100 }, { movieId: mv.id, language: "english", page: 1 }, { movie_id: mv.id, language: "english" }];
    let all = [];
    for (const p of tries) {
        try { all = listOf(await call("/subtitles", p)); if (all.length) { break; } } catch (e) { if (e.status === 401 || e.status === 403 || e.status === 429) { throw e; } }
    }
    for (const s of all) {
        const lang = langOf(s); if (lang && !/^en/.test(lang)) { continue; }
        const rel = relOf(s);
        if (tv && !tag.test(rel)) { continue; }
        const id = idOf(s); if (id == null || seen.has(id)) { continue; }
        seen.add(id);
        out.push({ downloadUrl: "https://subsource.net/dl/" + id, release: rel, language: "english", hearingImpaired: hiOf(s), source: "subsource" });
    }
    out.sort((a, b) => (a.hearingImpaired ? 1 : 0) - (b.hearingImpaired ? 1 : 0));
    return out.slice(0, 12);
}

// the subtitle as bytes (the .srt out of the ZIP)
async function fetchSrt(id) {
    const r = await call("/subtitles/" + encodeURIComponent(id) + "/download", {}, true);
    if (!r.ok) { const err = new Error("SubSource download " + r.status); err.status = r.status; throw err; }
    let buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) { throw new Error("file too large"); }
    if (buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
        const ent = new AdmZip(buf).getEntries().filter(e => !e.isDirectory && /\.(srt|ass|ssa)$/i.test(e.entryName));
        ent.sort((a, b) => (/\.srt$/i.test(b.entryName) ? 1 : 0) - (/\.srt$/i.test(a.entryName) ? 1 : 0));
        if (!ent.length) { throw new Error("no subtitle file inside the ZIP"); }
        buf = ent[0].getData();
    }
    return buf;
}

module.exports = { key, call, candidates, fetchSrt };
