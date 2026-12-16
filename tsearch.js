/* SinSubz - search box on the film / TV pages (website only).
   The "Search" tab (and the round search button on phones) opens a window; typing shows films and series (same /api/search as the home page).
   Titles that are already Ready link to their page; the others go to the translator with that title selected (/?pick=...). */
(function () {
    "use strict";
    var root, input, list, timer, seq = 0, last = null;

    function el(tag, cls, text) { var n = document.createElement(tag); if (cls) { n.className = cls; } if (text != null) { n.textContent = text; } return n; }

    function pickUrl(it) {
        return "/?pick=" + encodeURIComponent(it.imdbID) + "&t=" + encodeURIComponent(String(it.title || "").slice(0, 150)) +
            "&y=" + encodeURIComponent(String(it.year || "").slice(0, 4)) + "&ty=" + (it.type === "series" ? "series" : "movie") +
            (/^https:\/\//.test(it.poster || "") ? "&p=" + encodeURIComponent(it.poster) : "");
    }

    function msg(t) { list.textContent = ""; list.appendChild(el("div", "ts-msg", t)); }

    function render(items) {
        list.textContent = "";
        var rows = {};
        items.slice(0, 10).forEach(function (it) {
            if (!/^tt\d{5,10}$/.test(it.imdbID || "")) { return; }
            var a = el("a", "ts-item"); a.href = pickUrl(it);
            if (/^https:\/\//.test(it.poster || "")) {
                var im = document.createElement("img"); im.src = it.poster; im.alt = ""; im.loading = "lazy"; im.referrerPolicy = "no-referrer";
                im.addEventListener("error", function () { im.style.visibility = "hidden"; });
                a.appendChild(im);
            } else { a.appendChild(el("span", "ts-noimg")); }
            var t = el("span", "ts-t"); t.appendChild(el("b", "", it.title || ""));
            t.appendChild(el("em", "", (String(it.year || "").slice(0, 4) || "") + (it.type === "series" ? " · TV series" : " · Film")));
            a.appendChild(t);
            var badge = el("span", "ts-badge"); a.appendChild(badge);
            list.appendChild(a); rows[it.imdbID] = { a: a, badge: badge };
        });
        var ids = Object.keys(rows);
        if (!ids.length) { msg("Nothing found. Try another name."); return; }
        fetch("/api/stats?ready=has&ids=" + ids.join(",")).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
            if (!d || !d.has) { return; }
            ids.forEach(function (id) {
                var p = d.has[id];
                if (p && /^\/(film|tv)\/[a-z0-9-]+$/.test(p)) { rows[id].a.href = p; rows[id].badge.textContent = "✓ Sinhala sub ready"; }
            });
        }).catch(function () { /* every row still opens the translator */ });
    }

    function search(q) {
        var my = ++seq;
        msg("Searching...");
        fetch("/api/search?query=" + encodeURIComponent(q)).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
            if (my !== seq) { return; }
            var items = (d && d.results) || [];
            if (!items.length) { msg("Nothing found. Try another name."); return; }
            render(items);
        }).catch(function () { if (my === seq) { msg("Search is not available right now. Try again."); } });
    }

    function build() {
        if (root) { return; }
        root = el("div", "ts-wrap"); root.hidden = true;
        var box = el("div", "ts-box"); box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Search");
        var row = el("div", "ts-in");
        var ic = el("i", "fa-solid fa-magnifying-glass"); ic.setAttribute("aria-hidden", "true"); row.appendChild(ic);
        input = document.createElement("input"); input.type = "search"; input.placeholder = "Search a film or TV series..."; input.autocomplete = "off"; input.setAttribute("aria-label", "Search films and TV series");
        input.maxLength = 100; row.appendChild(input);
        var x = el("button", "ts-x", "✕"); x.type = "button"; x.setAttribute("aria-label", "Close"); row.appendChild(x);
        list = el("div", "ts-list");
        box.appendChild(row); box.appendChild(list); root.appendChild(box); document.body.appendChild(root);
        input.addEventListener("input", function () {
            clearTimeout(timer);
            var q = input.value.replace(/\s+/g, " ").trim();
            if (q.length < 2) { seq++; list.textContent = ""; return; }
            timer = setTimeout(function () { search(q); }, 350);
        });
        input.addEventListener("keydown", function (e) {
            if (e.key === "Enter") { var f = list.querySelector(".ts-item"); if (f) { location.href = f.href; } }
            if (e.key === "ArrowDown") { var n = list.querySelector(".ts-item"); if (n) { e.preventDefault(); n.focus(); } }
        });
        list.addEventListener("keydown", function (e) {
            var cur = document.activeElement;
            if (e.key === "ArrowDown" && cur && cur.nextElementSibling) { e.preventDefault(); cur.nextElementSibling.focus(); }
            if (e.key === "ArrowUp" && cur) { e.preventDefault(); if (cur.previousElementSibling) { cur.previousElementSibling.focus(); } else { input.focus(); } }
        });
        x.addEventListener("click", close);
        root.addEventListener("click", function (e) { if (e.target === root) { close(); } });
        document.addEventListener("keydown", function (e) { if (e.key === "Escape" && root && !root.hidden) { close(); } });
    }

    function open() {
        build();
        last = document.activeElement;
        root.hidden = false;
        document.documentElement.style.overflow = "hidden";
        setTimeout(function () { input.focus(); }, 30);
    }
    function close() {
        if (!root) { return; }
        root.hidden = true;
        document.documentElement.style.overflow = "";
        if (last && last.focus) { try { last.focus(); } catch (e) { /* ignore */ } }
    }

    function hook(id) {
        var n = document.getElementById(id);
        if (n) { n.addEventListener("click", function (e) { e.preventDefault(); open(); }); }
    }
    hook("tpSearch"); hook("tpSearchBtn");
})();
