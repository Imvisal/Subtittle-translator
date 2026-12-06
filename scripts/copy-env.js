// One-off helper (run by .github/workflows/copy-env.yml): asks the running Vercel site for its own environment variables
// (a temporary admin-only endpoint) and writes them to env.json for "wrangler secret bulk". Values are masked in the log.
const fs = require("fs");
const site = (process.env.SITE_URL || "https://sinsubs.site").replace(/\/$/, ""), key = process.env.ADMIN_KEY;
if (!key) { console.error("ADMIN_KEY secret is missing"); process.exit(1); }

(async () => {
    const r = await fetch(site + "/api/stats?envcopy=1", { method: "POST", headers: { "x-admin-key": key, "content-type": "application/json" }, body: "{}" });
    if (!r.ok) { console.error("The site answered HTTP " + r.status + " (is the new Vercel deploy live, and is ADMIN_KEY right?)"); process.exit(1); }
    const j = await r.json();
    const out = j.vars || {};
    Object.keys(out).forEach(k => { out[k].split(/\r?\n/).forEach(line => { if (line.length > 3) { console.log("::add-mask::" + line); } }); });
    fs.writeFileSync("env.json", JSON.stringify(out));
    console.log("Copied " + Object.keys(out).length + " variables:\n" + Object.keys(out).sort().join("\n"));
})();
