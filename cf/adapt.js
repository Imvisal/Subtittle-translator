// Runs the Vercel-style handlers (req, res) unchanged inside a Cloudflare Worker.
// req: method, url, headers, query, body, socket.remoteAddress.  res: status/json/send/end/setHeader/getHeader/...
function parseQuery(sp) {
    const q = {};
    for (const [k, v] of sp.entries()) {
        if (k in q) { q[k] = [].concat(q[k], v); } else { q[k] = v; }
    }
    return q;
}

async function buildReq(request) {
    const url = new URL(request.url);
    const headers = {};
    request.headers.forEach((v, k) => { headers[k] = v; });
    const ip = headers["cf-connecting-ip"] || "";
    if (ip && !headers["x-forwarded-for"]) { headers["x-forwarded-for"] = ip; }
    let body;
    if (request.method !== "GET" && request.method !== "HEAD") {
        const ct = String(headers["content-type"] || "").toLowerCase();
        const buf = await request.arrayBuffer();
        if (buf.byteLength) {
            if (ct.includes("application/json")) { try { body = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { body = {}; } }
            else if (ct.includes("application/x-www-form-urlencoded")) { body = parseQuery(new URLSearchParams(new TextDecoder().decode(buf))); }
            else if (ct.startsWith("text/")) { body = new TextDecoder().decode(buf); }
            else { body = Buffer.from(buf); }
        }
    }
    return { method: request.method, url: url.pathname + url.search, headers, query: parseQuery(url.searchParams), body, socket: { remoteAddress: ip || "unknown" }, cookies: {} };
}

function makeRes() {
    let done, status = 200, sent = false;
    const headers = new Headers();
    const promise = new Promise(r => { done = r; });
    const finish = (payload) => {
        if (sent) { return; }
        sent = true;
        const nobody = status === 204 || status === 304 || payload === undefined || payload === null;
        done(new Response(nobody ? null : payload, { status, headers }));
    };
    const res = {
        statusCode: 200,
        status(n) { status = n; res.statusCode = n; return res; },
        setHeader(k, v) { if (Array.isArray(v)) { headers.delete(k); v.forEach(x => headers.append(k, String(x))); } else { headers.set(k, String(v)); } return res; },
        getHeader(k) { const v = headers.get(k); return v === null ? undefined : v; },
        removeHeader(k) { headers.delete(k); return res; },
        writeHead(n, h) { status = n; if (h) { Object.keys(h).forEach(k => res.setHeader(k, h[k])); } return res; },
        json(o) { if (!headers.has("content-type")) { headers.set("content-type", "application/json; charset=utf-8"); } finish(JSON.stringify(o)); return res; },
        send(x) {
            if (x && typeof x === "object" && !(x instanceof Uint8Array) && !(x instanceof ArrayBuffer)) { return res.json(x); }
            finish(x); return res;
        },
        end(x) { finish(x); return res; },
        write(x) { res._chunks = (res._chunks || []).concat([typeof x === "string" ? Buffer.from(x) : Buffer.from(x)]); return true; },
        redirect(a, b) { const code = typeof a === "number" ? a : 302; const to = typeof a === "number" ? b : a; status = code; headers.set("location", to); finish(null); return res; },
        sendStatus(n) { status = n; finish(String(n)); return res; }
    };
    const origEnd = res.end;
    res.end = function (x) { if (res._chunks) { x = Buffer.concat(res._chunks.concat(x ? [Buffer.from(x)] : [])); } return origEnd(x); };
    return { res, promise, isSent: () => sent, finish };
}

export async function run(handler, request, ctx) {
    const req = await buildReq(request);
    const { res, promise, isSent, finish } = makeRes();
    try {
        const out = handler(req, res);
        // Workers stop work as soon as the response is sent; Vercel handlers sometimes finish things (Telegram post, mail,
        // counters) after res.json(), so keep the invocation alive until the handler has really finished
        if (ctx && ctx.waitUntil) { ctx.waitUntil(Promise.resolve(out).catch(() => {})); }
        Promise.resolve(out).then(() => { if (!isSent()) { finish(res._chunks ? Buffer.concat(res._chunks) : null); } }, (e) => {
            if (!isSent()) { res.status(500).json({ error: "Server error" }); }
            console.error("handler error", e && e.stack || e);
        });
    } catch (e) { res.status(500).json({ error: "Server error" }); }
    return promise;
}
