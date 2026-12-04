"use strict";
/* SinSubz - merge.html: puts a .srt into a video file in the browser (ffmpeg.wasm, single thread, no re-encoding).
   The video is mounted read-only (it is not copied into memory); only the new file is built in memory,
   so the limit is about 1.8 GB. ffmpeg is served from /vendor/ffmpeg/ (copied there at deploy by scripts/vendor-ffmpeg.js). */
(function () {
    var $ = function (id) { return document.getElementById(id); };
    var BASE = "/vendor/ffmpeg";
    var MAX = 1.8 * 1024 * 1024 * 1024;
    var video = null, srtText = "", ff = null, busy = false, urlOut = "";

    function msg(t, bad) { var m = $("mgMsg"); m.textContent = t || ""; m.className = "mg-msg" + (bad ? " bad" : ""); }
    function refresh() { $("mgGo").disabled = busy || !video || !srtText; }

    $("mgVideo").addEventListener("change", function () {
        var f = this.files && this.files[0];
        video = null; $("mgDone").hidden = true;
        if (!f) { $("mgVideoName").textContent = "No video chosen"; refresh(); return; }
        $("mgVideoName").textContent = f.name + " (" + (f.size / 1048576).toFixed(0) + " MB)";
        if (f.size > MAX) { msg("This video is too big to merge in the browser (limit about 1.8 GB). Use the Windows app instead.", true); refresh(); return; }
        msg(""); video = f; refresh();
    });

    $("mgSub").addEventListener("change", function () {
        var f = this.files && this.files[0];
        srtText = ""; $("mgDone").hidden = true;
        if (!f) { $("mgSubName").textContent = "No subtitle chosen"; refresh(); return; }
        var rd = new FileReader();
        rd.onload = function () {
            var t = String(rd.result || "").replace(/^﻿/, "");
            var n = (t.match(/\d+:\d{2}:\d{2}[,.]\d{1,3}\s*-->/g) || []).length;
            if (n < 1) { $("mgSubName").textContent = f.name; msg("That file has no subtitle lines. Choose an .srt file.", true); refresh(); return; }
            srtText = t; $("mgSubName").textContent = f.name + " (" + n + " lines)"; msg(""); refresh();
        };
        rd.readAsText(f, "utf-8");
    });

    function loadScript(src) {
        return new Promise(function (ok, no) {
            var s = document.createElement("script");
            s.src = src; s.onload = ok; s.onerror = function () { no(new Error("Could not load " + src)); };
            document.head.appendChild(s);
        });
    }

    async function getFfmpeg() {
        if (ff) { return ff; }
        var man = null;
        try { var r = await fetch(BASE + "/manifest.json", { cache: "no-store" }); if (r.ok) { man = await r.json(); } } catch (e) { /* below */ }
        if (!man || !man.ok) { throw new Error("Merging is not available right now. Please try again later."); }
        msg("Loading the merge engine (about 30 MB, only the first time)...");
        await loadScript(BASE + "/ffmpeg.js");
        if (!window.FFmpegWASM || !window.FFmpegWASM.FFmpeg) { throw new Error("The merge engine did not start in this browser."); }
        var f = new window.FFmpegWASM.FFmpeg();
        var logs = [];
        f.on("log", function (e) {
            logs.push(e.message); if (logs.length > 400) { logs.shift(); }
            f.__logs = logs;
        });
        f.on("progress", function (e) {
            var p = Math.max(0, Math.min(99, Math.round((e.progress || 0) * 100)));
            $("mgBar").style.width = p + "%"; msg("Merging... " + p + "%");
        });
        var cfg = { coreURL: BASE + "/ffmpeg-core.js", wasmURL: BASE + "/ffmpeg-core.wasm" };
        if (man.worker) { cfg.classWorkerURL = BASE + "/" + man.worker; }
        await f.load(cfg);
        ff = f;
        return f;
    }

    function ext(name) { var m = /\.([a-z0-9]+)$/i.exec(name || ""); return m ? m[1].toLowerCase() : ""; }

    async function merge() {
        if (busy || !video || !srtText) { return; }
        busy = true; refresh();
        $("mgDone").hidden = true; $("mgLog").hidden = true; $("mgBarBox").hidden = false; $("mgBar").style.width = "0%"; $("mgCancel").hidden = false;
        if (urlOut) { try { URL.revokeObjectURL(urlOut); } catch (e) { /* ignore */ } urlOut = ""; }
        var mounted = false, f = null;
        try {
            f = await getFfmpeg();
            var e0 = ext(video.name);
            var mp4 = e0 === "mp4" || e0 === "m4v" || e0 === "mov";
            var inName = "video." + (e0 || "mkv"), outName = "out." + (mp4 ? "mp4" : "mkv");
            // a plain, safe name for ffmpeg; File(blob parts) points at the same bytes, nothing is copied
            var renamed = new File([video], inName, { type: video.type });
            try { await f.createDir("/in"); } catch (e) { /* exists */ }
            await f.mount("WORKERFS", { files: [renamed] }, "/in");
            mounted = true;
            await f.writeFile("sub.srt", new TextEncoder().encode(srtText));

            // how many subtitle tracks the video already has (and its length)
            f.__logs = []; var probeLogs = [];
            var h = function (e) { probeLogs.push(e.message); };
            f.on("log", h);
            try { await f.exec(["-hide_banner", "-i", "/in/" + inName]); } catch (e) { /* no output file: ffmpeg reports an error, the info is in the log */ }
            f.off("log", h);
            var info = probeLogs.join("\n");
            if (!/Stream #0:/.test(info)) { throw new Error("This file does not look like a video the browser engine can read."); }
            var n = mp4 ? 0 : (info.match(/Stream #0:\d+[^\n]*: Subtitle/g) || []).length;

            var args = ["-hide_banner", "-nostdin", "-i", "/in/" + inName, "-sub_charenc", "UTF-8", "-i", "sub.srt"];
            if (mp4) {
                args.push("-map", "0:v", "-map", "0:a?", "-map", "1:0", "-c", "copy", "-c:s", "mov_text");
            } else {
                args.push("-map", "0:v", "-map", "0:a?", "-map", "0:s?", "-map", "0:t?", "-map", "1:0", "-c", "copy", "-c:s", "srt");
                for (var i = 0; i < n; i++) { args.push("-disposition:s:" + i, "0"); }
            }
            args.push("-metadata:s:s:" + n, "language=sin", "-metadata:s:s:" + n, "title=Sinhala", "-disposition:s:" + n, "default", "-y", outName);

            msg("Merging...");
            var code = await f.exec(args);
            if (code !== 0) { throw new Error("The merge failed (the video may use a format that cannot be copied). Try the Windows app."); }

            msg("Preparing the file...");
            var data = await f.readFile(outName);
            try { await f.deleteFile(outName); } catch (e) { /* ignore */ }
            var base = video.name.replace(/\.[^.]+$/, "");
            var blob = new Blob([data], { type: mp4 ? "video/mp4" : "video/x-matroska" });
            data = null;
            urlOut = URL.createObjectURL(blob);
            var a = $("mgLink"); a.href = urlOut; a.download = base + ".SinSubz." + (mp4 ? "mp4" : "mkv");
            $("mgBar").style.width = "100%";
            $("mgDone").hidden = false;
            msg("Done. Save the new video; your original file was not changed.");
        } catch (err) {
            var t = String(err && err.message || err);
            if (/memory|alloc|abort|OOM|out of/i.test(t)) { t = "The browser ran out of memory. Try a smaller video, close other tabs, or use the Windows app."; }
            if (/terminate|cancel/i.test(t)) { t = "Cancelled."; }
            msg(t, true);
            var lg = f && f.__logs ? f.__logs.slice(-12).join("\n") : "";
            if (lg) { $("mgLog").textContent = lg; $("mgLog").hidden = false; }
        }
        if (mounted && f) { try { await f.unmount("/in"); } catch (e) { /* ignore */ } try { await f.deleteFile("sub.srt"); } catch (e) { /* ignore */ } }
        busy = false; $("mgCancel").hidden = true; refresh();
    }

    $("mgGo").addEventListener("click", merge);
    $("mgCancel").addEventListener("click", function () {
        if (ff) { try { ff.terminate(); } catch (e) { /* ignore */ } ff = null; }
    });
})();
