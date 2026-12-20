// Cloudflare (Workers + static assets) build: copies the website into dist/ (without api/, apps, scripts), shrinks the .js/.css files,
// and writes _headers and _redirects from vercel.json so both hosts behave the same.
// Cloudflare settings: Build command  node scripts/build-cf.js   |   Deploy command  npx wrangler deploy
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

const root = path.join(__dirname, "..");
const out = path.join(root, "dist");
const cfg = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const skipDir = new Set(["api", "android", "desktop", "node_modules", "scripts", "runner-workflows", "www", "functions", "cf", "dist", ".git", ".github"]);
const skipFile = /^(package(-lock)?\.json|vercel\.json|wrangler\.toml|server\.js|capacitor\.config\.json|firestore\.rules|\.gitignore)$|\.md$/i;
const MAX = 25 * 1024 * 1024 - 1;   // Cloudflare Pages: 25 MiB per file

function copy(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, e.name), d = path.join(dst, e.name);
        if (e.isDirectory()) { if (src === root && skipDir.has(e.name)) { continue; } copy(s, d); }
        else if (!(src === root && skipFile.test(e.name))) {
            if (fs.statSync(s).size > MAX) { console.log("skipped (over 25 MiB, served by a Function instead): " + path.relative(root, s)); continue; }
            fs.copyFileSync(s, d);
        }
    }
}
copy(root, out);

try { cp.execFileSync("node", [path.join(__dirname, "minify.js"), out], { stdio: "inherit" }); } catch (e) { console.log("minify skipped: " + e.message); }

// ---- one address per page: Cloudflare answers /about.html with a redirect to /about, so every address we declare to search engines
// (canonical, og:url, JSON-LD, sitemap, links between pages) must already be the extensionless one, or Google sees only redirects
const pageNames = fs.readdirSync(out).filter(f => /\.html$/.test(f) && !/^google/.test(f)).map(f => f.slice(0, -5));
const nameRe = pageNames.map(n => n.replace(/[^a-z0-9-]/gi, "\\$&")).join("|");
const absRe = new RegExp("(https://sinsubs\\.site/)(" + nameRe + ")\\.html(?![a-z0-9-])", "gi");
const relRe = new RegExp("(href=[\"'])/?(" + nameRe + ")\\.html(?=[\"'?#])", "gi");
const clean = (txt, isXml) => {
    let t = txt.replace(absRe, (m, host, n) => host + (n === "index" ? "" : n));
    if (!isXml) { t = t.replace(relRe, (m, a, n) => a + (n === "index" ? "/" : "/" + n)); }
    return t;
};
let cleaned = 0;
fs.readdirSync(out).forEach(f => {
    if (!/\.(html|xml)$/.test(f) || /^google/.test(f)) { return; }
    const fp = path.join(out, f), a = fs.readFileSync(fp, "utf8"), b = clean(a, /\.xml$/.test(f));
    if (a !== b) { fs.writeFileSync(fp, b); cleaned++; }
});
console.log("build-cf: extensionless addresses written in " + cleaned + " files");

// ---- visitor counter: a tiny inline script on every public page (not admin / inbox / tg / ad frames); counts only on the real domain
const VIS = '<script>try{var h=location.hostname;if((h==="sinsubs.site"||h==="www.sinsubs.site")&&!navigator.webdriver&&!sessionStorage.getItem("sinsubz-admin-key")){var i=localStorage.getItem("sz-vid");if(!i){i=(crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36)).replace(/[^a-z0-9]/gi,"").slice(0,32);localStorage.setItem("sz-vid",i)}fetch("/api/stats?ready=vhit&id="+i+"&p="+((location.pathname.split("/")[1]||"home").toLowerCase().replace(/\\.html$/,"").replace(/[^a-z0-9-]/g,"").slice(0,24)||"home"),{method:"POST",keepalive:true})}}catch(e){}</script>';
let counted = 0;
fs.readdirSync(out).forEach(f => {
    if (!/\.html$/.test(f) || /^(admin|inbox|tg|ad-box|google)/.test(f)) { return; }
    const fp = path.join(out, f), a = fs.readFileSync(fp, "utf8");
    if (a.indexOf("ready=vhit") >= 0 || a.indexOf("</body>") < 0) { return; }
    fs.writeFileSync(fp, a.replace("</body>", VIS + "</body>")); counted++;
});
console.log("build-cf: visitor counter added to " + counted + " pages");

// ---- _headers
const KEEP_AD = /ad-box/;
const global = (cfg.headers || []).find(h => /\(\?!ad-box/.test(h.source));
const adRule = (cfg.headers || []).find(h => /ad-box/.test(h.source) && !/\(\?!/.test(h.source));
let hd = "";
const block = (pat, list, detach) => { hd += pat + "\n"; (detach || []).forEach(k => { hd += "  ! " + k + "\n"; }); list.forEach(h => { hd += "  " + h.key + ": " + h.value + "\n"; }); hd += "\n"; };
if (global) { block("/*", global.headers); }
// the Telegram Mini App page (/tg): Telegram may frame it (Telegram Web) and its script is allowed
if (global) {
    const csp = global.headers.find(h => h.key === "Content-Security-Policy");
    if (csp) {
        const tgCsp = csp.value.replace("script-src 'self'", "script-src 'self' https://telegram.org").replace("frame-ancestors 'none'", "frame-ancestors https://web.telegram.org https://webk.telegram.org https://webz.telegram.org https://*.telegram.org");
        ["/tg", "/tg.html"].forEach(pth => { hd += pth + "\n  ! X-Frame-Options\n  ! Content-Security-Policy\n  Content-Security-Policy: " + tgCsp + "\n\n"; });
    }
}
if (adRule) {
    const own = new Set(adRule.headers.map(h => h.key.toLowerCase()));
    const gone = global ? global.headers.map(h => h.key).filter(k => !own.has(k.toLowerCase())) : [];
    ["/ad-box.html", "/ad-box-320.html", "/ad-box-native.html", "/ad-box", "/ad-box-320", "/ad-box-native"].forEach(p => block(p, adRule.headers, global ? global.headers.map(h => h.key) : []));
}
(cfg.headers || []).forEach(h => {
    if (h === global || h === adRule) { return; }
    if (h.source === "/vendor/(.*)") { block("/vendor/*", h.headers); }
    else if (/png\|svg\|ico\|webp/.test(h.source)) { ["png", "svg", "ico", "webp"].forEach(x => block("/*." + x, h.headers)); }
});
fs.writeFileSync(path.join(out, "_headers"), hd);

// ---- _redirects (the host-based Vercel one is not needed here)
let rd = "";
(cfg.redirects || []).forEach(r => { if (r.has || /\(\?!/.test(r.source)) { return; } rd += r.source + " " + r.destination + " " + (r.permanent ? 301 : 302) + "\n"; });
fs.writeFileSync(path.join(out, "_redirects"), rd);

console.log("build-cf: dist/ ready (" + fs.readdirSync(out).length + " entries)");
