/* SinSubz: "Ready Sinhala subtitles" - titles the owner's auto-runner already translated.
   Cards with the poster; tapping one opens its episodes with a Download button each.
   Data: /api/stats?ready=list   file: /api/stats?ready=get&id=tt..&s=1&e=2   (api/_ready.js). Hidden when there are none. */
(function () {
    "use strict";
    var host = document.getElementById("readyTitles");
    if (!host) { return; }

    // IMDb rating tag (r = "i:8.1" from IMDb, or "t:7.8" from TMDB); nothing when unknown
    function rate(it) {
        var m = /^([it]):(\d{1,2}(?:\.\d)?)$/.exec(it && it.r || "");
        return m ? '<span class="rd-rate' + (m[1] === "i" ? " is-imdb" : "") + '">' + (m[1] === "i" ? "IMDb " : "\u2605 ") + m[2] + '</span>' : "";
    }
    function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
    function pad(n) { return String(n).padStart(2, "0"); }
    function posterOk(u) { return /^https:\/\//.test(String(u || "")); }

    var items = [];
    var openId = "";
    var F = { q: "", t: "", g: "" };       // the small filter bar: words, Movies / TV, genre
    var LIMIT = 36, shown = LIMIT;         // when a filter is on, the row becomes a grid of up to 36 (then "Show more")
    var tools = document.getElementById("rdTools"), qBox = document.getElementById("rdQ"), gSel = document.getElementById("rdG"),
        seg = document.getElementById("rdSeg"), moreBox = document.getElementById("rdMore"), emptyBox = document.getElementById("rdEmpty");
    var PAGE = host.getAttribute("data-page") === "all";   // ready.html: everything, with the filter bar. Home: the newest few + "See all".
    var HOME_N = 6;
    function filtering() { return PAGE || !!(F.q || F.t || F.g); }
    function visible() {
        var q = F.q.toLowerCase();
        return items.filter(function (it) {
            if (F.t && it.type !== F.t) { return false; }
            if (F.g && (it.g || []).indexOf(F.g) < 0) { return false; }
            if (q && (String(it.t || "") + " " + String(it.y || "")).toLowerCase().indexOf(q) < 0) { return false; }
            return true;
        });
    }
    function fillGenres() {
        if (!gSel) { return; }
        var count = {};
        items.forEach(function (it) { (it.g || []).forEach(function (g) { count[g] = (count[g] || 0) + 1; }); });
        var names = Object.keys(count).sort(function (a, b) { return count[b] - count[a] || (a < b ? -1 : 1); });
        var keep = gSel.value;
        gSel.innerHTML = '<option value="">All genres</option>' + names.map(function (g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join("");
        gSel.value = names.indexOf(keep) >= 0 ? keep : "";
        F.g = gSel.value;
    }

    function dl(it, ep) {
        return "/api/stats?ready=get&id=" + encodeURIComponent(it.id) + "&s=" + (ep ? ep.s : 0) + "&e=" + (ep ? ep.e : 0);
    }
    function mg(it, ep) { return "/merge.html?id=" + encodeURIComponent(it.id) + "&s=" + (ep ? ep.s : 0) + "&e=" + (ep ? ep.e : 0); }

    // TV posters: a red "S01-S08" badge (the seasons that have a Sinhala subtitle)
    function seasonBadge(it) {
        if (it.type !== "tv" || !it.eps || !it.eps.length) { return ""; }
        var seen = {}, list = [];
        it.eps.forEach(function (ep) { if (ep.s > 0 && !seen[ep.s]) { seen[ep.s] = 1; list.push(ep.s); } });
        if (!list.length) { return ""; }
        list.sort(function (a, b) { return a - b; });
        function z(n) { return (n < 10 ? "0" : "") + n; }
        var t = list.length === 1 ? "S" + z(list[0]) : "S" + z(list[0]) + "-S" + z(list[list.length - 1]);
        return '<span class="rd-seasons">' + t + '</span>';
    }
    function render() {
        var grid = host.querySelector(".rd-grid");
        var list = visible();
        var on = filtering();
        grid.classList.toggle("is-filtered", on);
        if (emptyBox) { emptyBox.hidden = !(on && !list.length); }
        if (PAGE) { if (moreBox) { moreBox.hidden = list.length <= shown; } list = list.slice(0, shown); }
        else { list = list.slice(0, HOME_N); }
        grid.innerHTML = list.map(function (it) {
            var n = it.eps.length;
            var tag = it.type === "tv" ? n + (n === 1 ? " episode" : " episodes") : "Film";
            return '<a class="rd-card" href="' + (it.type === "tv" ? "/tv/" : "/film/") + esc(it.slug || it.id) + '">' +
                '<span class="rd-poster">' + (posterOk(it.p) ? '<img src="' + esc(it.p) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<i>🎬</i>') +
                '<span class="rd-tag">' + esc(tag) + '</span>' + seasonBadge(it) + rate(it) + '</span>' +
                '<span class="rd-name">' + esc(it.t) + '</span>' +
                (it.y ? '<span class="rd-year">' + esc(it.y) + '</span>' : '') + '</a>';
        }).join("");

        var panel = host.querySelector(".rd-panel");
        var it = items.filter(function (x) { return x.id === openId; })[0];
        if (!it) { panel.hidden = true; panel.innerHTML = ""; return; }
        panel.hidden = false;
        var seasons = {};
        it.eps.forEach(function (ep) { (seasons[ep.s] = seasons[ep.s] || []).push(ep); });
        var body;
        if (it.type !== "tv") {
            body = '<a class="rd-dl rd-dl-big" href="' + dl(it, null) + '" download>⬇ Download Sinhala Subtitle</a><a class="rd-dl rd-dl-big rd-mgb" href="' + mg(it, null) + '" title="Put this subtitle inside your video file">Merge into my video</a>';
        } else {
            body = Object.keys(seasons).map(function (s) {
                return (Object.keys(seasons).length > 1 ? '<div class="rd-season">Season ' + s + '</div>' : '') +
                    '<div class="rd-eps">' + seasons[s].map(function (ep) {
                        return '<div class="rd-epw"><a class="rd-ep" href="' + dl(it, ep) + '" download title="Download S' + pad(ep.s) + 'E' + pad(ep.e) + '">' +
                            '<b>E' + pad(ep.e) + '</b><span>⬇ Download</span></a><a class="rd-mg" href="' + mg(it, ep) + '" title="Merge S' + pad(ep.s) + 'E' + pad(ep.e) + ' into my video">Merge into video</a></div>';
                    }).join("") + '</div>';
            }).join("");
        }
        panel.innerHTML = '<div class="rd-ph"><strong>' + esc(it.t) + (it.y ? " <small>" + esc(it.y) + "</small>" : "") + '</strong>' +
            '<button type="button" class="rd-x" aria-label="Close">✕</button></div>' + body;
        panel.querySelector(".rd-x").addEventListener("click", function () { openId = ""; render(); });
    }

    // file links need a Google sign-in now: fetch with the token and save
    host.addEventListener("click", function (ev) {
        var a = ev.target.closest && ev.target.closest('a[href^="/api/stats?ready=get"]');
        if (!a || !window.__sinsubzGetReady) { return; }
        ev.preventDefault();
        window.__sinsubzGetReady(a.getAttribute("href")).then(function (r) {
            if (r.status === 401) { alert("Free downloads for today are used up. Sign in with Google to download more."); return; }
            if (!r.ok) { throw new Error("x"); }
            var m = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") || "");
            return r.blob().then(function (b) { var u = URL.createObjectURL(b), l = document.createElement("a"); l.href = u; l.download = m ? m[1] : "Sinhala.SinSubz.srt"; document.body.appendChild(l); l.click(); l.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 4000); });
        }).catch(function () { alert("Could not download. Please try again."); });
    });
    host.addEventListener("click", function (ev) {
        var c = ev.target.closest && ev.target.closest(".rd-card");
        if (!c) { return; }
        openId = openId === c.getAttribute("data-id") ? "" : c.getAttribute("data-id");
        render();
        if (openId) { var p = host.querySelector(".rd-panel"); if (p && p.scrollIntoView) { p.scrollIntoView({ block: "nearest", behavior: "smooth" }); } }
    });

    if (qBox) { qBox.addEventListener("input", function () { F.q = qBox.value.trim(); shown = LIMIT; render(); }); }
    var findForm = document.getElementById("rdFind");
    if (findForm) { findForm.addEventListener("submit", function (e) { e.preventDefault(); F.q = qBox.value.trim(); shown = LIMIT; render(); }); }
    if (gSel) { gSel.addEventListener("change", function () { F.g = gSel.value; shown = LIMIT; render(); }); }
    if (seg) {
        seg.addEventListener("click", function (e) {
            var b = e.target.closest && e.target.closest("button[data-t]");
            if (!b) { return; }
            F.t = b.getAttribute("data-t");
            Array.prototype.forEach.call(seg.querySelectorAll("button"), function (x) { x.classList.toggle("on", x === b); });
            shown = LIMIT; render();
        });
    }
    if (moreBox) { moreBox.addEventListener("click", function () { shown += LIMIT; render(); }); }

    // The big search box on the home page: when the typed name is already translated, show it first.
    var hitsP = null;
    function allItems() {
        if (items.length) { return Promise.resolve(items); }
        if (!hitsP) { hitsP = fetch("/api/stats?ready=list").then(function (r) { return r.ok ? r.json() : { items: [] }; }).then(function (d) { return Array.isArray(d.items) ? d.items : []; }).catch(function () { return []; }); }
        return hitsP;
    }
    // a searched title that already has a ready page: the search result opens that page instead of the subtitle list
    window.__sinsubzReadyUrl = function (imdb) {
        if (!/^tt\d{5,10}$/.test(String(imdb || ""))) { return Promise.resolve(""); }
        return Promise.race([allItems(), new Promise(function (r) { setTimeout(function () { r([]); }, 2500); })]).then(function (list) {
            var it = list.filter(function (x) { return x.id === imdb && x.slug; })[0];
            return it ? (it.type === "tv" ? "/tv/" : "/film/") + it.slug : "";
        }).catch(function () { return ""; });
    };
    window.__sinsubzReadyHits = function (query) {
        var anchor = document.getElementById("searchResults");
        if (!anchor || PAGE) { return; }
        var old = document.getElementById("readyHits");
        if (old && old.parentNode) { old.parentNode.removeChild(old); }
        var words = String(query || "").toLowerCase().split(/\s+/).filter(function (w) { return w.length > 1; });
        if (!words.length) { return; }
        allItems().then(function (list) {
            var found = list.filter(function (it) {
                var t = (String(it.t || "") + " " + String(it.y || "")).toLowerCase();
                return words.every(function (w) { return t.indexOf(w) >= 0; });
            }).slice(0, 6);
            var again = document.getElementById("readyHits");
            if (again && again.parentNode) { again.parentNode.removeChild(again); }
            if (!found.length) { return; }
            var box = document.createElement("div");
            box.id = "readyHits"; box.className = "rd-hits";
            box.innerHTML = '<div class="rd-hits-h">Already translated. Download now, no waiting</div><div class="rd-hits-row">' + found.map(function (it) {
                var n = (it.eps || []).length;
                return '<a class="rd-card" href="' + (it.type === "tv" ? "/tv/" : "/film/") + esc(it.slug || it.id) + '"><span class="rd-poster">' +
                    (posterOk(it.p) ? '<img src="' + esc(it.p) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<i>🎬</i>') +
                    '<span class="rd-tag">' + esc(it.type === "tv" ? n + (n === 1 ? " episode" : " episodes") : "Film") + '</span>' + seasonBadge(it) + rate(it) + '</span>' +
                    '<span class="rd-name">' + esc(it.t) + '</span>' + (it.y ? '<span class="rd-year">' + esc(it.y) + '</span>' : '') + '</a>';
            }).join("") + '</div>';
            anchor.parentNode.insertBefore(box, anchor);
        });
    };

    fetch("/api/stats?ready=list").then(function (r) { return r.ok ? r.json() : { items: [] }; }).then(function (d) {
        items = Array.isArray(d.items) ? d.items.filter(function (x) { return x && x.id && x.eps && x.eps.length; }) : [];
        if (!items.length) { return; }
        host.hidden = false;
        if (tools) { tools.hidden = false; }
        var seeAll = document.getElementById("rdSeeAll"), tot = document.getElementById("rdTotal");
        if (seeAll && !PAGE) { if (tot) { tot.textContent = String(items.length); } seeAll.hidden = items.length <= HOME_N; }
        fillGenres();
        render();
        window.__sinsubzReadyItems = items;
    }).catch(function () { /* section stays hidden */ });
})();
