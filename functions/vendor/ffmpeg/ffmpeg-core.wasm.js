// The 31 MB ffmpeg wasm is over the 25 MB per-file limit of Cloudflare Pages, so it is fetched from jsDelivr
// (same address for the browser, so no CSP change) and kept in the edge cache for a year.
export async function onRequest(ctx) {
    const cache = caches.default;
    const key = new Request(new URL(ctx.request.url).origin + "/vendor/ffmpeg/ffmpeg-core.wasm");
    let r = await cache.match(key);
    if (r) { return r; }
    const up = await fetch("https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/ffmpeg-core.wasm");
    if (!up.ok) { return new Response("ffmpeg engine not available", { status: 502 }); }
    r = new Response(up.body, { status: 200, headers: { "content-type": "application/wasm", "cache-control": "public, max-age=31536000, immutable" } });
    ctx.waitUntil(cache.put(key, r.clone()));
    return r;
}
