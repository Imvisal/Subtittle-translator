// One-off helper (run by .github/workflows/copy-env.yml): reads the Production environment variables of the Vercel project
// and writes them to env.json for "wrangler secret bulk". Values are masked in the log; only the names are printed.
const fs = require("fs");
const token = process.env.VERCEL_TOKEN, project = process.env.VERCEL_PROJECT || "subtittle-translator", team = process.env.VERCEL_TEAM_ID || "";
if (!token) { console.error("VERCEL_TOKEN is missing"); process.exit(1); }

(async () => {
    const url = "https://api.vercel.com/v9/projects/" + encodeURIComponent(project) + "/env?decrypt=true" + (team ? "&teamId=" + encodeURIComponent(team) : "");
    const r = await fetch(url, { headers: { Authorization: "Bearer " + token } });
    if (!r.ok) { console.error("Vercel answered HTTP " + r.status + ": " + (await r.text()).slice(0, 300)); process.exit(1); }
    const j = await r.json();
    const out = {}, empty = [], skipped = [];
    for (const e of j.envs || []) {
        if (!e.key || /^(VERCEL|NX_|TURBO_)/.test(e.key)) { skipped.push(e.key); continue; }
        if (e.target && !([].concat(e.target)).includes("production")) { skipped.push(e.key); continue; }
        if (typeof e.value !== "string" || !e.value) { empty.push(e.key + " (" + e.type + ")"); continue; }
        console.log("::add-mask::" + e.value.split(/\r?\n/)[0]);
        out[e.key] = e.value;
    }
    fs.writeFileSync("env.json", JSON.stringify(out));
    console.log("Copied " + Object.keys(out).length + " variables:\n" + Object.keys(out).sort().join("\n"));
    if (empty.length) { console.log("\nNOT readable (type sensitive/empty: add these by hand in Cloudflare):\n" + empty.sort().join("\n")); }
})();
