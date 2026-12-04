// Runs on Vercel before minify: copies the browser ffmpeg (ffmpeg.wasm, single-thread) from node_modules into vendor/ffmpeg/
// so merge.html can load it from the site itself (same origin, no CDN). Never fails the deploy: without the files
// merge.html simply shows "Merging is not available right now".
const fs = require("fs");
const path = require("path");
try {
    const root = path.join(__dirname, "..");
    const out = path.join(root, "vendor", "ffmpeg");
    const ffDir = path.join(root, "node_modules", "@ffmpeg", "ffmpeg", "dist", "umd");
    const coreDir = path.join(root, "node_modules", "@ffmpeg", "core", "dist", "umd");
    if (!fs.existsSync(ffDir) || !fs.existsSync(coreDir)) { console.log("vendor-ffmpeg: packages not installed, skipping."); process.exit(0); }
    fs.mkdirSync(out, { recursive: true });
    let worker = "";
    for (const f of fs.readdirSync(ffDir)) {
        if (!/\.js$/.test(f)) { continue; }
        fs.copyFileSync(path.join(ffDir, f), path.join(out, f));
        if (/^\d+\.ffmpeg\.js$/.test(f)) { worker = f; }
    }
    for (const f of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) { fs.copyFileSync(path.join(coreDir, f), path.join(out, f)); }
    fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify({ worker, ok: fs.existsSync(path.join(out, "ffmpeg.js")) }));
    console.log("vendor-ffmpeg: copied (worker chunk: " + (worker || "none") + ")");
} catch (e) { console.log("vendor-ffmpeg: skipped (" + e.message + ")"); }
