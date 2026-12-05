"use strict";
/* SinSubz - merge.html: puts a .srt into a video file in the browser (ffmpeg.wasm, single thread, no re-encoding).
   The video is mounted read-only (it is not copied into memory); only the new file is built in memory,
   so the limit is about 1.8 GB. ffmpeg is served from /vendor/ffmpeg/ (copied there at deploy by scripts/vendor-ffmpeg.js). */
(function () {
    var $ = function (id) { return document.getElementById(id); };
    var BASE = "/vendor/ffmpeg";
    var MAX = 1.8 * 1024 * 1024 * 1024;
    var video = null, srtText = "", ff = null, busy = false, urlOut = "", mode = "si";
    function trackOpt() { return mode === "en" ? { lang: "eng", title: "English" } : { lang: "sin", title: "Sinhala" }; }

    function msg(t, bad) { var m = $("mgMsg"); m.textContent = t || ""; m.className = "mg-msg" + (bad ? " bad" : ""); }
    function refresh() { $("mgGo").disabled = busy || !video || !srtText; }

    $("mgVideo").addEventListener("change", function () {
        var f = this.files && this.files[0];
        video = null; $("mgDone").hidden = true;
        if (!f) { $("mgVideoName").textContent = "No video chosen"; refresh(); return; }
        $("mgVideoName").textContent = f.name + " (" + (f.size / 1048576).toFixed(0) + " MB)";
        var e1 = ext(f.name), isMp4 = e1 === "mp4" || e1 === "m4v" || e1 === "mov", isMkv = e1 === "mkv" || e1 === "webm";
        if (f.size > MAX && !((isMp4 && window.SinMp4) || (isMkv && window.SinMkv))) { msg("This video is too big to merge in the browser (limit about 1.8 GB). Use the Windows app instead.", true); refresh(); return; }
        msg(""); video = f; refresh(); if (mode === "en") { enDetect(f); } else if (!picked) { autoDetect(f); }
    });

    // ---------- subtitle: a Ready one from the site (found from the video file name, or searched), or the visitor's own .srt ----------
    var ready = null, picked = null;         // picked = { item, s, e } for a Ready subtitle

    function norm(t) { return String(t || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(the|a|an)\b/g, " ").replace(/\s+/g, " ").trim(); }

    // title / year / season / episode from a release file name: "The.Movie.2024.1080p.WEB-DL.mkv", "Show.Name.S02E05.720p.mkv"
    function parseName(file) {
        var n = String(file || "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[._]+/g, " ");
        var se = /\bS(\d{1,2})\s*E(\d{1,3})\b/i.exec(n) || /\b(\d{1,2})x(\d{2,3})\b/i.exec(n);
        var yr = null, m, re = /\b(19\d\d|20\d\d)\b/g;
        while ((m = re.exec(n))) { yr = m; }
        var cut = n.length;
        if (se) { cut = Math.min(cut, se.index); }
        if (yr && yr.index > 0) { cut = Math.min(cut, yr.index); }
        var tag = /\b(2160p|1080p|720p|480p|4k|uhd|bluray|blu ray|brrip|bdrip|web dl|webrip|web|hdrip|hdtv|dvdrip|x264|x265|h 264|h 265|hevc|remux|amzn|nf|dsnp|hmax)\b/i.exec(n);
        if (tag && tag.index > 0) { cut = Math.min(cut, tag.index); }
        return { title: n.slice(0, cut).replace(/[-(\[]\s*$/, "").trim(), year: yr ? Number(yr[1]) : 0, s: se ? Number(se[1]) : 0, e: se ? Number(se[2]) : 0 };
    }

    function loadReady() {
        if (ready) { return Promise.resolve(ready); }
        return fetch("/api/stats?ready=list").then(function (r) { if (!r.ok) { throw new Error("x"); } return r.json(); }).then(function (d) { ready = (d && d.items) || []; return ready; });
    }

    function rank(items, q) {
        var nq = norm(q.title);
        if (!nq) { return []; }
        var out = [];
        items.forEach(function (it) {
            var nt = norm(it.t), sc = 0;
            if (nt === nq) { sc = 100; } else if (nt.indexOf(nq) === 0 || nq.indexOf(nt) === 0) { sc = 70; } else if (nt.indexOf(nq) >= 0 || nq.indexOf(nt) >= 0) { sc = 50; } else {
                var a = nq.split(" "), b = nt.split(" "), hit = a.filter(function (w) { return w.length > 2 && b.indexOf(w) >= 0; }).length;
                if (a.length && hit / Math.max(a.length, b.length) >= 0.6) { sc = 40; }
            }
            if (!sc) { return; }
            if (q.year && it.y && Math.abs(Number(it.y) - q.year) <= 1) { sc += 10; } else if (q.year && it.y) { sc -= 15; }
            out.push({ it: it, sc: sc });
        });
        return out.sort(function (x, y) { return y.sc - x.sc; }).map(function (x) { return x.it; });
    }

    function subMsg(t, bad) { var m = $("mgSubMsg"); m.textContent = t || ""; m.className = "mg-msg" + (bad ? " bad" : ""); }

    function useReady(item, s, e) {
        picked = { item: item, s: s, e: e }; srtText = ""; $("mgDone").hidden = true;
        var isTv = item.type === "tv";
        // episode pickers for a series
        var box = $("mgEp");
        if (isTv) {
            var seasons = {}; (item.eps || []).forEach(function (x) { (seasons[x.s] = seasons[x.s] || []).push(x.e); });
            var sk = Object.keys(seasons).map(Number).sort(function (a, b) { return a - b; });
            if (!sk.length) { subMsg("No episode of this series is ready yet.", true); box.hidden = true; refresh(); return; }
            if (!seasons[s]) { s = sk[0]; }
            if (seasons[s].indexOf(e) < 0) { e = seasons[s].slice().sort(function (a, b) { return a - b; })[0]; }
            picked.s = s; picked.e = e;
            var ss = $("mgS"), ee = $("mgE");
            ss.innerHTML = sk.map(function (x) { return '<option value="' + x + '"' + (x === s ? " selected" : "") + ">" + x + "</option>"; }).join("");
            ee.innerHTML = seasons[s].slice().sort(function (a, b) { return a - b; }).map(function (x) { return '<option value="' + x + '"' + (x === e ? " selected" : "") + ">" + x + "</option>"; }).join("");
            ss.onchange = function () { useReady(item, Number(ss.value), 0); };
            ee.onchange = function () { useReady(item, Number(ss.value), Number(ee.value)); };
            box.hidden = false;
        } else { box.hidden = true; picked.s = 0; picked.e = 0; }
        $("mgSubName").textContent = item.t + (item.y ? " (" + item.y + ")" : "") + (isTv ? " S" + String(picked.s).padStart(2, "0") + "E" + String(picked.e).padStart(2, "0") : "") + " - Ready Sinhala subtitle";
        subMsg("Getting the subtitle...");
        fetchReady(item, picked.s, picked.e);
    }

    var fetchTok = 0;
    function fetchReady(item, s, e) {
        var tk0 = ++fetchTok;
        // wait until the sign-in state is known (web-account.js loads after this script), then read the token
        Promise.resolve(window.__sinsubzAuthReady ? window.__sinsubzAuthReady() : null).catch(function () { /* go on */ }).then(function () {
            return window.__sinsubzIdToken ? window.__sinsubzIdToken() : "";
        }).catch(function () { return ""; }).then(function (tk) {
            if (tk) { return tk; }
            return Promise.resolve(window.__sinsubzSignIn ? window.__sinsubzSignIn() : null).catch(function () { /* closed */ }).then(function () { return window.__sinsubzIdToken ? window.__sinsubzIdToken() : ""; });
        }).then(function (tk) {
            if (!tk) { throw new Error("login"); }
            return fetch("/api/stats?ready=get&id=" + encodeURIComponent(item.id) + "&s=" + s + "&e=" + e, { headers: { Authorization: "Bearer " + tk } });
        }).then(function (r) {
            if (r.status === 401) { throw new Error("login"); }
            if (r.status === 404) { throw new Error("none"); }
            if (!r.ok) { throw new Error("x"); }
            return r.text();
        }).then(function (t) {
            if (tk0 !== fetchTok) { return; }
            t = String(t || "").replace(/^﻿/, "");
            var n = (t.match(/\d+:\d{2}:\d{2}[,.]\d{1,3}\s*-->/g) || []).length;
            if (n < 1) { throw new Error("empty"); }
            srtText = t; subMsg(n + " lines ready."); refresh();
        }).catch(function (er) {
            if (tk0 !== fetchTok) { return; }
            var c = String(er && er.message || er);
            subMsg(c === "login" ? "Sign in with Google to use the Ready subtitles (the same as for downloads)." : c === "none" ? "That subtitle is not available any more." : c === "empty" ? "That subtitle file is empty." : "Could not get the subtitle. Check your connection and try again.", true);
            refresh();
        });
    }

    function showHits(items, q) {
        var box = $("mgHits"); box.innerHTML = "";
        items.slice(0, 8).forEach(function (it) {
            var b = document.createElement("button");
            b.type = "button"; b.className = "mg-hit";
            b.textContent = it.t + (it.y ? " (" + it.y + ")" : "") + (it.type === "tv" ? " - TV series" : " - Film");
            b.addEventListener("click", function () { useReady(it, q ? q.s : 0, q ? q.e : 0); box.innerHTML = ""; });
            box.appendChild(b);
        });
    }

    function autoDetect(file) {
        $("mgHits").innerHTML = ""; $("mgEp").hidden = true; $("mgToEn").hidden = true; picked = null; srtText = ""; subMsg("");
        var q = parseName(file.name);
        if (!q.title) { subMsg("Could not read a title from the file name. Search for it below, or choose your own .srt.", true); return; }
        subMsg('Looking for "' + q.title + '"' + (q.year ? " (" + q.year + ")" : "") + " in the Ready subtitles...");
        loadReady().then(function (items) {
            var hits = rank(items, q);
            if (!hits.length) { subMsg('No Ready Sinhala subtitle for "' + q.title + '" yet. Search with another name below, choose your own .srt, or use the English subtitle.', true); $("mgToEn").hidden = false; return; }
            var top = hits[0], second = hits[1];
            var sure = norm(top.t) === norm(q.title) && (!second || norm(second.t) !== norm(top.t) || (q.year && Math.abs(Number(top.y) - q.year) <= 1));
            if (sure) { useReady(top, q.s, q.e); if (hits.length > 1) { showHits(hits, q); } }
            else { subMsg("Is it one of these? Choose the right one."); showHits(hits, q); }
        }).catch(function () { subMsg("Could not load the Ready list. Search again in a moment, or choose your own .srt.", true); });
    }

    var findT = 0;
    $("mgFind").addEventListener("input", function () {
        var v = this.value.trim(), tk = ++findT;
        if (v.length < 2) { $("mgHits").innerHTML = ""; return; }
        loadReady().then(function (items) {
            if (tk !== findT) { return; }
            var q = parseName(v); if (!q.title) { q.title = v; }
            var hits = rank(items, { title: q.title, year: q.year, s: q.s, e: q.e });
            if (!hits.length) { $("mgHits").innerHTML = ""; subMsg('Nothing found for "' + v + '". Check the spelling, or choose your own .srt.', true); return; }
            subMsg(""); showHits(hits, q);
        }).catch(function () { subMsg("Search failed. Check your connection and try again.", true); });
    });

    $("mgSub").addEventListener("change", function () {
        var f = this.files && this.files[0];
        srtText = ""; picked = null; fetchTok++; enTok++; $("mgEnNext").hidden = true; $("mgEp").hidden = true; $("mgHits").innerHTML = ""; $("mgDone").hidden = true;
        if (!f) { $("mgSubName").textContent = "No subtitle chosen"; refresh(); return; }
        var rd = new FileReader();
        rd.onload = function () {
            var t = String(rd.result || "").replace(/^﻿/, "");
            var n = (t.match(/\d+:\d{2}:\d{2}[,.]\d{1,3}\s*-->/g) || []).length;
            if (n < 1) { $("mgSubName").textContent = f.name; subMsg("That file has no subtitle lines. Choose an .srt file.", true); refresh(); return; }
            srtText = t; $("mgSubName").textContent = f.name + " (" + n + " lines)"; subMsg(""); refresh();
        };
        rd.readAsText(f, "utf-8");
    });

    // ---------- English: found and downloaded from SubDL automatically ----------
    var enSel = null, enCands = [], enIdx = 0, enTok = 0;

    function setMode(m) {
        mode = m;
        $("mgTabSi").className = "mg-tab" + (m === "si" ? " on" : "");
        $("mgTabEn").className = "mg-tab" + (m === "en" ? " on" : "");
        $("mgSi").hidden = m !== "si"; $("mgEn").hidden = m !== "en"; $("mgToEn").hidden = true;
        srtText = ""; picked = null; enSel = null; fetchTok++; enTok++; $("mgDone").hidden = true; $("mgSubName").textContent = "No subtitle chosen"; subMsg("");
        $("mgHits").innerHTML = ""; $("mgEnHits").innerHTML = ""; $("mgEp").hidden = true; $("mgEnEp").hidden = true; $("mgEnNext").hidden = true;
        refresh();
        if (video) { if (m === "en") { enDetect(video); } else { autoDetect(video); } }
    }
    $("mgTabSi").addEventListener("click", function () { if (mode !== "si") { setMode("si"); } });
    $("mgTabEn").addEventListener("click", function () { if (mode !== "en") { setMode("en"); } });
    $("mgToEn").addEventListener("click", function () { setMode("en"); });

    function enHits(list, q) {
        var box = $("mgEnHits"); box.innerHTML = "";
        list.slice(0, 8).forEach(function (it) {
            var b = document.createElement("button");
            b.type = "button"; b.className = "mg-hit";
            b.textContent = it.title + (it.year ? " (" + it.year + ")" : "") + (it.type === "series" ? " - TV series" : " - Film");
            b.addEventListener("click", function () { box.innerHTML = ""; enPick(it, q ? q.s : 0, q ? q.e : 0); });
            box.appendChild(b);
        });
    }

    function enSearch(q) {
        return fetch("/api/search?query=" + encodeURIComponent(q.title)).then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error("x"); } return d; }); }).then(function (d) {
            var list = (d && d.results || []).filter(function (x) { return x && /^tt\d{5,10}$/.test(x.imdbID || ""); });
            var nq = norm(q.title);
            list.forEach(function (x) {
                var sc = norm(x.title) === nq ? 100 : (norm(x.title).indexOf(nq) >= 0 || nq.indexOf(norm(x.title)) >= 0) ? 50 : 0;
                if (q.year && x.year && Math.abs(Number(x.year) - q.year) <= 1) { sc += 20; }
                if (q.s && x.type === "series") { sc += 30; } else if (q.s && x.type === "movie") { sc -= 30; }
                x.__sc = sc;
            });
            list.sort(function (a, b) { return b.__sc - a.__sc; });
            return list;
        });
    }

    function enDetect(file) {
        $("mgEnHits").innerHTML = ""; $("mgEnEp").hidden = true; enSel = null; srtText = ""; subMsg("");
        var q = parseName(file.name);
        if (!q.title) { subMsg("Could not read a title from the file name. Search for it below, or choose your own .srt.", true); return; }
        subMsg('Looking for "' + q.title + '"' + (q.year ? " (" + q.year + ")" : "") + "...");
        var tk = ++enTok;
        enSearch(q).then(function (list) {
            if (tk !== enTok) { return; }
            if (!list.length) { subMsg('Nothing found for "' + q.title + '". Search with another name below, or choose your own .srt.', true); return; }
            var top = list[0], sure = top.__sc >= 120 || (top.__sc >= 100 && (!list[1] || list[1].__sc < 100));
            if (sure) { enPick(top, q.s, q.e); if (list.length > 1) { enHits(list, q); } }
            else { subMsg("Is it one of these? Choose the right one."); enHits(list, q); }
        }).catch(function () { if (tk === enTok) { subMsg("Search failed. Check your connection and try again.", true); } });
    }

    var enFindT = 0, enFindD = 0;
    $("mgEnFind").addEventListener("input", function () {
        var v = this.value.trim(), tk = ++enFindT;
        clearTimeout(enFindD);
        if (v.length < 2) { $("mgEnHits").innerHTML = ""; return; }
        enFindD = setTimeout(function () {
            var q = parseName(v); if (!q.title) { q.title = v; }
            enSearch(q).then(function (list) {
                if (tk !== enFindT) { return; }
                if (!list.length) { $("mgEnHits").innerHTML = ""; subMsg('Nothing found for "' + v + '". Check the spelling.', true); return; }
                subMsg(""); enHits(list, q);
            }).catch(function () { subMsg("Search failed. Check your connection and try again.", true); });
        }, 450);
    });

    function enPick(it, s, e) {
        enSel = it; srtText = ""; $("mgDone").hidden = true;
        var tv = it.type === "series";
        $("mgEnEp").hidden = !tv;
        if (tv) { $("mgEnS").value = s || Number($("mgEnS").value) || 1; $("mgEnE").value = e || Number($("mgEnE").value) || 1; }
        enFetch();
    }
    var enFetchD = 0;
    function enEpChange() { clearTimeout(enFetchD); enFetchD = setTimeout(function () { if (enSel) { srtText = ""; refresh(); enFetch(); } }, 500); }
    $("mgEnS").addEventListener("input", enEpChange); $("mgEnE").addEventListener("input", enEpChange);

    function decodeBytes(bytes) {
        try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch (e) { return new TextDecoder("windows-1252").decode(bytes); }
    }

    function enFetch() {
        var it = enSel, tk = ++enTok, tv = it.type === "series";
        var s = tv ? Math.max(1, Number($("mgEnS").value) || 1) : 0, e = tv ? Math.max(1, Number($("mgEnE").value) || 1) : 0;
        var title = it.title + (it.year ? " (" + it.year + ")" : "") + (tv ? " S" + String(s).padStart(2, "0") + "E" + String(e).padStart(2, "0") : "");
        $("mgSubName").textContent = title + " - English subtitle"; $("mgEnNext").hidden = true; enCands = []; enIdx = 0;
        subMsg("Searching for the English subtitle...");
        var qs = "imdb_id=" + encodeURIComponent(it.imdbID) + "&type=" + (tv ? "episode&season=" + s + "&episode=" + e : "movie");
        fetch("/api/subtitles?" + qs).then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error(d.error || "x"); } return d; }); }).then(function (d) {
            if (tk !== enTok) { return; }
            var list = (d.results || []).filter(function (x) { return x && x.downloadUrl && !/^(ass|ssa|sub)$/i.test(x.format || "") && String(x.language || "EN").toUpperCase() === "EN"; });
            if (d.fallback || !list.length) { subMsg("No English subtitle was found for " + title + ". Try another title, or choose your own .srt.", true); return; }
            list.sort(function (a, b) { return (a.hearingImpaired ? 1 : 0) - (b.hearingImpaired ? 1 : 0); });
            enCands = list; enIdx = 0; enTry(tk);
        }).catch(function () { if (tk === enTok) { subMsg("Could not search for subtitles. Check your connection and try again.", true); } });
    }

    function enTry(tk) {
        if (tk !== enTok) { return; }
        if (enIdx >= enCands.length) { subMsg("No more English subtitles for this one. Choose your own .srt.", true); $("mgEnNext").hidden = true; return; }
        var c = enCands[enIdx++];
        subMsg("Downloading the English subtitle (" + enIdx + " of " + enCands.length + ")...");
        var u = String(c.downloadUrl || "");
        fetch("/api/subtitle-download?url=" + encodeURIComponent(u)).then(function (r) { return r.json().then(function (d) { if (!r.ok || !d.data) { throw new Error("x"); } return d; }); }).then(function (d) {
            if (tk !== enTok) { return; }
            var bin = atob(d.data), bytes = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
            if (bytes[0] === 0x50 && bytes[1] === 0x4b) { throw new Error("zip"); }
            var t = decodeBytes(bytes).replace(/^﻿/, "");
            var n = (t.match(/\d+:\d{2}:\d{2}[,.]\d{1,3}\s*-->/g) || []).length;
            if (n < 20) { throw new Error("small"); }
            srtText = t; subMsg(n + " lines ready (" + (c.release || c.fileName || "English") + ")."); $("mgEnNext").hidden = enIdx >= enCands.length; refresh();
        }).catch(function () { if (tk === enTok) { enTry(tk); } });
    }
    $("mgEnNext").addEventListener("click", function () { srtText = ""; refresh(); enTry(enTok); });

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
        var why = "";
        try { var r = await fetch(BASE + "/manifest.json", { cache: "no-store" }); if (r.ok) { man = await r.json(); } else { why = " (engine files: HTTP " + r.status + ")"; } } catch (e) { why = " (engine files: network)"; }
        if (!man || !man.ok) { throw new Error("Merging is not available right now. Please try again later." + why); }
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
        // absolute URLs: the library resolves a relative one against file:/// inside its own bundle
        var abs = location.origin + BASE;
        var cfg = { coreURL: abs + "/ffmpeg-core.js?v=2", wasmURL: abs + "/ffmpeg-core.wasm" };
        if (man.worker) { cfg.classWorkerURL = abs + "/" + man.worker; }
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
        var e0 = ext(video.name);
        var mp4 = e0 === "mp4" || e0 === "m4v" || e0 === "mov";
        // MP4 / MKV: add the subtitle track by rewriting only the small index parts; the video is never loaded into memory
        var mkv = e0 === "mkv" || e0 === "webm";
        var quick = mp4 ? window.SinMp4 : (mkv ? window.SinMkv : null);
        if (quick) {
            try {
                msg("Merging... 0%");
                $("mgBar").style.width = "0%";
                var fast = await quick.merge(video, srtText, trackOpt(), function (fr) {
                    var pc = Math.round(fr * 100);
                    $("mgBar").style.width = pc + "%"; msg("Merging... " + pc + "%");
                });
                var baseName = video.name.replace(/\.[^.]+$/, "");
                urlOut = URL.createObjectURL(fast);
                var la = $("mgLink"); la.href = urlOut; la.download = baseName + ".SinSubz." + (mp4 ? "mp4" : "mkv");
                $("mgBar").style.width = "100%";
                $("mgDone").hidden = false;
                msg("Done. Save the new video; your original file was not changed.");
                busy = false; $("mgCancel").hidden = true; refresh();
                return;
            } catch (e) {
                if (video.size > MAX) { msg("This video could not be merged here (" + String(e && e.message || e) + "). Use the Windows app.", true); busy = false; $("mgCancel").hidden = true; refresh(); return; }
                $("mgBar").style.width = "0%";           // not a plain MP4: use the ffmpeg method below
            }
        }
        try {
            f = await getFfmpeg();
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
            args.push("-metadata:s:s:" + n, "language=" + trackOpt().lang, "-metadata:s:s:" + n, "title=" + trackOpt().title, "-disposition:s:" + n, "default", "-y", outName);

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

    // opened from a title page ("Merge into my video"): /merge.html?id=<title id>&s=&e= preselects that Ready subtitle
    (function fromLink() {
        var p = new URLSearchParams(location.search), id = p.get("id");
        if (!id) { return; }
        loadReady().then(function (items) {
            var it = items.filter(function (x) { return x.id === id; })[0];
            if (it) { useReady(it, Number(p.get("s")) || 0, Number(p.get("e")) || 0); }
        }).catch(function () { /* the visitor can still search */ });
    })();

    $("mgGo").addEventListener("click", merge);
    $("mgCancel").addEventListener("click", function () {
        if (ff) { try { ff.terminate(); } catch (e) { /* ignore */ } ff = null; }
    });
})();
