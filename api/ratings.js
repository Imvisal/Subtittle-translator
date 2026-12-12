"use strict";

/*
 * GET /api/ratings?ids=tt0111161,tt0068646
 *
 * IMDb ratings (read from OMDb) for up to 24 titles at once. The website and both apps
 * call this after a list of movies is shown and put a small "IMDb 7.4" label on each poster.
 *
 * Response: { success, ratings: { tt0111161: { rating: "9.3", votes: "3,100,000" } }, unknown: [] }
 *   - titles that have no IMDb rating are simply left out of "ratings"
 *   - "unknown" = ids we could not check right now (OMDb down / daily limit reached);
 *     the page asks again later instead of remembering "no rating".
 *
 * OMDb's free key allows ~1000 requests a day, so answers are remembered:
 *   - in memory on the server (12 h when a rating exists, 1 h when it does not)
 *   - by Vercel's CDN (the response is cached for 6 h)
 * and when OMDb says "Request limit reached" we stop calling it for 30 minutes.
 */

const OMDB = "https://www.omdbapi.com/";
const MAX_IDS = 24;
const PARALLEL = 6;
const TTL_FOUND = 12 * 60 * 60 * 1000;
const TTL_MISSING = 60 * 60 * 1000;
const BLOCK_MS = 30 * 60 * 1000;
const MAX_CACHE = 3000;

const cache = new Map();      // imdbID -> { value: {rating, votes} | null, exp }
let blockedUntil = 0;

function remember(id, value, ttl) {
    if (cache.size >= MAX_CACHE) {
        cache.delete(cache.keys().next().value);        // drop the oldest
    }
    cache.set(id, { value, exp: Date.now() + ttl });
}

// -> { rating, votes }  |  null (no rating)  |  undefined (could not check)
async function lookup(id, apiKey) {
    const hit = cache.get(id);
    if (hit && hit.exp > Date.now()) {
        return hit.value;
    }
    if (Date.now() < blockedUntil) {
        return undefined;
    }

    try {
        const url = new URL(OMDB);
        url.searchParams.set("apikey", apiKey);
        url.searchParams.set("i", id);

        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        const data = await response.json();

        if (data.Response === "False") {
            if (/limit/i.test(String(data.Error || ""))) {
                blockedUntil = Date.now() + BLOCK_MS;
                return undefined;
            }
            remember(id, null, TTL_MISSING);            // unknown / removed id
            return null;
        }

        const rating = String(data.imdbRating || "");
        const ok = rating && rating !== "N/A" && !Number.isNaN(parseFloat(rating));
        const votes = data.imdbVotes && data.imdbVotes !== "N/A" ? String(data.imdbVotes) : "";
        const value = ok ? { rating, votes } : null;

        remember(id, value, ok ? TTL_FOUND : TTL_MISSING);
        return value;

    } catch (error) {
        return undefined;
    }
}

const titleInfo = require("./_title-info");

module.exports = async function handler(req, res) {
    // /api/ratings?info=1&id=tt..&type=movie|series  -> short title info + trailer.
    // Lives here because the free Vercel plan allows only 12 serverless functions.
    if (req.query && req.query.info) {
        return titleInfo(req, res);
    }

    try {
        if (req.method !== "GET") {
            return res.status(405).json({ error: "Method not allowed" });
        }

        const apiKey = process.env.OMDB_API_KEY;
        if (!apiKey) {
            return res.status(500).json({ error: "OMDB_API_KEY is missing" });
        }

        const ids = Array.from(new Set(
            String(req.query.ids || "")
                .split(",")
                .map((s) => s.trim())
                .filter((s) => /^tt\d{5,10}$/.test(s))
        )).slice(0, MAX_IDS);

        if (!ids.length) {
            return res.status(400).json({ error: "ids is required (IMDb ids like tt0111161)" });
        }

        const ratings = {};
        const unknown = [];
        let next = 0;

        // Shared memory (Redis): a rating found once is kept for 30 days, so OMDb's free daily limit is not used up
        // (on Cloudflare the response itself is no longer cached by a CDN, and every Worker start has an empty memory).
        let R = null;
        try { const g = require("./_google"); if (g.hasRedis && g.hasRedis()) { R = g; } } catch (e) { R = null; }
        let todo = ids;
        if (R) {
            try {
                const got = ((await R.redis([["MGET"].concat(ids.map((i) => "imdb:r:" + i))]))[0]) || [];
                todo = [];
                ids.forEach((id, i) => {
                    const v = got[i];
                    if (v == null) { todo.push(id); return; }
                    if (v === "-") { return; }
                    try { const o = JSON.parse(v); if (o && o.rating) { ratings[id] = o; } else { todo.push(id); } } catch (e) { todo.push(id); }
                });
            } catch (e) { todo = ids; }
        }

        async function worker() {
            while (next < todo.length) {
                const id = todo[next++];
                const value = await lookup(id, apiKey);
                if (value === undefined) {
                    unknown.push(id);
                } else if (value) {
                    ratings[id] = value;
                }
            }
        }

        await Promise.all(
            Array.from({ length: Math.min(PARALLEL, todo.length) }, worker)
        );

        // OMDb out of requests (its free key allows ~1000 a day): use the TMDB score for those titles instead, labelled TMDB
        const tmdbKey = process.env.TMDB_API_KEY;
        if (unknown.length && tmdbKey) {
            const left = unknown.slice();
            async function tmdbWorker() {
                while (left.length) {
                    const id = left.shift();
                    try {
                        const r = await fetch("https://api.themoviedb.org/3/find/" + id + "?external_source=imdb_id&api_key=" + encodeURIComponent(tmdbKey), { signal: AbortSignal.timeout(5000) });
                        const d = await r.json();
                        const hit = ((d.movie_results || [])[0]) || ((d.tv_results || [])[0]);
                        if (hit && Number(hit.vote_count) >= 10 && Number(hit.vote_average) > 0) {
                            ratings[id] = { rating: Number(hit.vote_average).toFixed(1), votes: String(hit.vote_count), src: "tmdb" };
                            unknown.splice(unknown.indexOf(id), 1);
                        }
                    } catch (e) { /* stays unknown */ }
                }
            }
            await Promise.all(Array.from({ length: Math.min(PARALLEL, left.length) }, tmdbWorker));
        }

        if (R && todo.length) {
            try {
                const cmds = [];
                todo.forEach((id) => {
                    if (ratings[id]) { cmds.push(["SET", "imdb:r:" + id, JSON.stringify(ratings[id]), "EX", (ratings[id].src === "tmdb" ? 2 : 30) * 86400]); }
                    else if (unknown.indexOf(id) === -1) { cmds.push(["SET", "imdb:r:" + id, "-", "EX", 2 * 86400]); }
                });
                if (cmds.length) { await Promise.race([R.redis(cmds), new Promise((r) => setTimeout(r, 1500))]); }
            } catch (e) { /* the cache is only a saving */ }
        }

        res.setHeader(
            "Cache-Control",
            unknown.length
                ? "public, s-maxage=60"
                : "public, s-maxage=21600, stale-while-revalidate=86400"
        );

        return res.status(200).json({ success: true, ratings, unknown });

    } catch (error) {
        console.error("RATINGS API ERROR:", error);
        return res.status(500).json({
            success: false,
            error: error.message || "Failed to load ratings"
        });
    }
};
