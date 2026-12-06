// Security headers for everything a Function answers (static files get theirs from the generated _headers file).
import cfg from "../vercel.json";

const rules = (cfg.headers || []).map(h => ({ re: new RegExp("^" + h.source + "$"), headers: h.headers }));

export async function onRequest(ctx) {
    const res = await ctx.next();
    const path = new URL(ctx.request.url).pathname;
    const out = new Response(res.body, res);
    for (const r of rules) {
        if (!r.re.test(path)) { continue; }
        for (const h of r.headers) { if (!(h.key.toLowerCase() === "cache-control" && out.headers.has("cache-control"))) { out.headers.set(h.key, h.value); } }
    }
    return out;
}
