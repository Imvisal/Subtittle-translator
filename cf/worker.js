// Cloudflare Worker entry: the website's files come from the static assets (dist/), and only the paths listed in
// wrangler.toml "run_worker_first" reach this code. It runs the Vercel-style handlers in api/ unchanged.
import { run } from "./adapt.js";
import cfg from "../vercel.json";
import h_categories from "../api/categories.js";
import h_comments from "../api/comments.js";
import h_contact from "../api/contact.js";
import h_hero_posters from "../api/hero-posters.js";
import h_new_releases from "../api/new-releases.js";
import h_ratings from "../api/ratings.js";
import h_search from "../api/search.js";
import h_sinhala_search from "../api/sinhala-search.js";
import h_stats from "../api/stats.js";
import h_subtitle_download from "../api/subtitle-download.js";
import h_subtitles from "../api/subtitles.js";
import h_translate from "../api/translate.js";

const HANDLERS = {"categories": h_categories, "comments": h_comments, "contact": h_contact, "hero-posters": h_hero_posters, "new-releases": h_new_releases, "ratings": h_ratings, "search": h_search, "sinhala-search": h_sinhala_search, "stats": h_stats, "subtitle-download": h_subtitle_download, "subtitles": h_subtitles, "translate": h_translate};
const STATS = HANDLERS["stats"];
const rules = (cfg.headers || []).map(h => ({ re: new RegExp("^" + h.source + "$"), headers: h.headers }));

function withHeaders(res, path) {
    const out = new Response(res.body, res);
    for (const r of rules) {
        if (!r.re.test(path)) { continue; }
        for (const h of r.headers) { if (!(h.key.toLowerCase() === "cache-control" && out.headers.has("cache-control"))) { out.headers.set(h.key, h.value); } }
    }
    return out;
}

function viaStats(request, query, ctx) {
    const u = new URL(request.url); u.search = query;
    return run(STATS.default || STATS, new Request(u, request), ctx);
}

async function wasm(request, ctx) {
    // the 31 MB ffmpeg wasm is over the 25 MB asset limit: fetched from jsDelivr, kept in the edge cache for a year
    const cache = caches.default;
    const key = new Request(new URL(request.url).origin + "/vendor/ffmpeg/ffmpeg-core.wasm");
    let r = await cache.match(key);
    if (r) { return r; }
    const up = await fetch("https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm");
    if (!up.ok) { return new Response("ffmpeg engine not available", { status: 502 }); }
    r = new Response(up.body, { status: 200, headers: { "content-type": "application/wasm", "cache-control": "public, max-age=31536000, immutable" } });
    ctx.waitUntil(cache.put(key, r.clone()));
    return r;
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        const p = url.pathname;
        let res;
        if (p.startsWith("/api/")) {
            const name = p.slice(5).replace(/\/.*$/, "");
            const h = Object.prototype.hasOwnProperty.call(HANDLERS, name) ? HANDLERS[name] : null;
            if (name === "search" && request.method === "GET" && h) {
                // film / series search: the same search by many people is answered from this data centre's cache for 30 minutes (no Redis, no OMDb call)
                const q = String(url.searchParams.get("query") || "").toLowerCase().replace(/\s+/g, " ").trim().slice(0, 100);
                if (q) {
                    const cache = caches.default, key = new Request("https://cache.sinsubz.internal/search?q=" + encodeURIComponent(q));
                    let hit = null;
                    try { hit = await cache.match(key); } catch (e) { /* no cache here (workers.dev): go on without it */ }
                    if (hit) {
                        try { if (h.logSearch) { ctx.waitUntil(h.logSearch({ query: { query: q } })); } } catch (e) { /* ignore */ }
                        return withHeaders(new Response(hit.body, hit), p);
                    }
                    res = await run(h.default || h, request, ctx);
                    if (res.status === 200) {
                        ctx.waitUntil((async () => {
                            try {
                                const txt = await res.clone().text();
                                const d = JSON.parse(txt);
                                if (d && Array.isArray(d.results) && d.results.length) {
                                    await cache.put(key, new Response(txt, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=1800" } }));
                                }
                            } catch (e) { /* not cached: the next search just asks again */ }
                        })());
                    }
                    return withHeaders(res, p);
                }
            }
            res = h ? await run(h.default || h, request, ctx) : new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "content-type": "application/json" } });
        } else if (/^\/(film|tv)\/[^/]+$/.test(p)) {
            const render = () => viaStats(request, "?ready=page&slug=" + encodeURIComponent(decodeURIComponent(p.split("/")[2])), ctx);
            if (request.method !== "GET") { res = await render(); return withHeaders(res, p); }
            // a title page is the same for everybody: kept in this data centre for 5 minutes, and for up to 1 hour more it is still shown at once while a fresh copy is made in the background
            const cache = caches.default, key = new Request("https://cache.sinsubz.internal/title?p=" + encodeURIComponent(p.toLowerCase()));
            let hit = null;
            try { hit = await cache.match(key); } catch (e) { /* no cache here (workers.dev): go on without it */ }
            const keep = async r => {
                try {
                    if (r.status !== 200 || r.headers.get("x-partial")) { return; }
                    const txt = await r.clone().text();
                    await cache.put(key, new Response(txt, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=86400", "x-sub-at": String(Date.now()) } }));
                } catch (e) { /* not cached: the next visitor just asks again */ }
            };
            if (hit) {
                const age = Date.now() - (Number(hit.headers.get("x-sub-at")) || 0);
                if (age > 300000) { ctx.waitUntil((async () => { try { await keep(await render()); } catch (e) { /* keep the old copy */ } })()); }
                return withHeaders(new Response(hit.body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } }), p);
            }
            res = await render();
            ctx.waitUntil(keep(res.clone()));
        } else if (p === "/announcement.json") {
            res = await viaStats(request, "?announcement=1", ctx);
        } else if (p === "/sitemap-titles.xml") {
            res = await viaStats(request, "?ready=sitemap", ctx);
        } else if (p === "/vendor/ffmpeg/ffmpeg-core.wasm") {
            res = await wasm(request, ctx);
        } else {
            return env.ASSETS.fetch(request);
        }
        return withHeaders(res, p);
    }
};
