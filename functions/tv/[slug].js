import { run } from "../../cf/adapt.js";
import stats from "../../api/stats.js";
export async function onRequest(ctx) {
    const u = new URL(ctx.request.url); u.search = "?ready=page&slug=" + encodeURIComponent(ctx.params.slug || "");
    return run(stats.default || stats, new Request(u, ctx.request));
}
