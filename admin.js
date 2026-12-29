/* SinSubz admin panel. Shows the numbers from GET /api/stats?admin=1 (needs the ADMIN_KEY).
   Everything is written with textContent, so a name or title can never run code. */
(function () {
    "use strict";

    var KEYNAME = "sinsubz-admin-key";
    var KEY = "";
    var wantY = 0;      // where the visitor really scrolled to (see "keep the scroll position" at the end)
    var DATA = null;

    var $ = function (id) { return document.getElementById(id); };
    try { KEY = sessionStorage.getItem(KEYNAME) || ""; } catch (e) { /* ignore */ }

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) { n.className = cls; }
        if (text != null) { n.textContent = text; }
        return n;
    }
    function fmt(n) { return Number(n || 0).toLocaleString("en-US"); }
    function when(ms) {
        if (!ms) { return "-"; }
        var d = new Date(ms), diff = Date.now() - ms;
        if (diff < 60e3) { return "just now"; }
        if (diff < 3600e3) { return Math.floor(diff / 60e3) + " min ago"; }
        if (diff < 86400e3) { return Math.floor(diff / 3600e3) + " h ago"; }
        return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
    }

    function postAction(payload) {
        return fetch("/api/stats?admin=1", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(payload) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); });
    }
    var planFilled = false;
    function renderPlan(pl) {
        if (!pl) { return; }
        if (!window.__spLoaded) { window.__spLoaded = 1; try { loadSuggested(); } catch (e) { /* ignore */ } }
        var tn = $("tabnPrem"); if (tn) { tn.hidden = !pl.pending; tn.textContent = pl.pending || ""; }
        $("planState").textContent = pl.pending ? pl.pending + " waiting" : "no requests waiting";
        if (!planFilled) {
            planFilled = true;
            $("plPrice").value = pl.config.price || ""; $("plBank").value = pl.config.bank || "";
            $("plHolder").value = pl.config.holder || ""; $("plBankName").value = pl.config.bankName || ""; $("plBranch").value = pl.config.branch || ""; $("plAcc").value = pl.config.account || ""; (function () { var ns = pl.config.cryptoNets && pl.config.cryptoNets.length ? pl.config.cryptoNets : (pl.config.cryptoAddr ? [{ net: pl.config.cryptoNet || "", addr: pl.config.cryptoAddr, amount: pl.config.cryptoAmount || "" }] : []); for (var i = 0; i < 4; i++) { var n = ns[i] || {}; $("plCN" + i).value = n.net || ""; $("plCA" + i).value = n.addr || ""; $("plCM" + i).value = n.amount || ""; } })(); $("plCNote").value = pl.config.cryptoNote || ""; $("plOn").checked = pl.config.enabled !== false;
        }
        var host = $("plReqs"); host.textContent = "";
        if (!pl.requests.length) { host.appendChild(el("p", "empty", "No requests yet.")); }
        pl.requests.forEach(function (q) {
            var row = el("div"); row.style.cssText = "border-top:1px solid var(--line);padding:10px 0";
            row.appendChild(el("div", "", (q.name || "(no name)") + " · " + (q.email || "") + " · " + q.status + (q.until ? " until " + new Date(q.until).toISOString().slice(0, 10) : "")));
            row.appendChild(el("small", "", (q.method === "crypto" ? "Crypto " + (q.net || "") + " TxID: " : "Ref: ") + q.ref + " · " + when(q.t)));
            if (q.status === "pending") {
                var bar = el("div", "row"); bar.style.marginTop = "6px";
                var img = el("img"); img.style.cssText = "display:none;max-width:100%;max-height:420px;border-radius:10px;margin-top:8px";
                var view = el("button", "ghost mini", "View slip");
                view.type = "button";
                if (q.method === "crypto") { view.textContent = "View screenshot"; }
                view.addEventListener("click", function () {
                    view.disabled = true;
                    postAction({ action: "planSlip", id: q.id }).then(function (d) {
                        view.disabled = false;
                        if (/^data:image\//.test(d.slip)) { img.src = d.slip; img.style.display = "block"; } else { window.alert(q.method === "crypto" ? "No screenshot was sent. Check the TxID on the blockchain explorer." : "No slip photo found."); }
                    }).catch(function (e) { view.disabled = false; window.alert(e.message); });
                });
                var qDays = Number(q.days) || 30;
                var ok = el("button", "mini", "Approve " + qDays + " days" + (q.usd ? " ($" + q.usd + ")" : "")); ok.type = "button";
                ok.addEventListener("click", function () {
                    if (!window.confirm("Approve Premium for " + (q.email || q.name) + " for " + qDays + " days" + (q.usd ? " (they should have paid $" + q.usd + ")" : "") + "? Check that the money arrived.")) { return; }
                    ok.disabled = true;
                    postAction({ action: "planApprove", id: q.id, days: qDays }).then(load).catch(function (e) { ok.disabled = false; window.alert(e.message); });
                });
                var no = el("button", "ghost mini danger", "Reject"); no.type = "button";
                no.addEventListener("click", function () {
                    if (!window.confirm("Reject this request?")) { return; }
                    postAction({ action: "planReject", id: q.id }).then(load).catch(function (e) { window.alert(e.message); });
                });
                bar.appendChild(view); bar.appendChild(ok); bar.appendChild(no);
                row.appendChild(bar); row.appendChild(img);
            }
            if (q.status === "approved" && q.email) {
                var mb = el("button", "ghost mini", "Send email"); mb.type = "button"; mb.style.marginTop = "6px";
                mb.addEventListener("click", function () {
                    if (!window.confirm("Send the 'Premium is active' e-mail to " + q.email + "?")) { return; }
                    mb.disabled = true; mb.textContent = "Sending…";
                    postAction({ action: "planMail", id: q.id }).then(function () { mb.textContent = "Sent ✓"; })
                        .catch(function (e) { mb.disabled = false; mb.textContent = "Send email"; window.alert(e.message); });
                });
                row.appendChild(mb);
            }
            host.appendChild(row);
        });
    }

    var annFilled = false;
    function renderAnnouncement(a) {
        var live = a && a.enabled && (!a.expires || Date.now() <= Date.parse(a.expires) + 86400e3);
        $("annState").textContent = !a ? "none yet" : (live ? "live: " + a.id : "stopped: " + a.id);
        if (annFilled || !a) { return; }
        annFilled = true;
        $("anId").value = a.id || ""; $("anTitle").value = a.title || ""; $("anBody").value = a.body || "";
        $("anImg").value = a.image || ""; $("anUrl").value = a.url || ""; $("anOpen").value = a.openLabel || ""; $("anLater").value = a.laterLabel || "";
        $("anExp").value = a.expires || "";
        $("anAnd").checked = !a.platforms || a.platforms.indexOf("android") !== -1;
        $("anWin").checked = !a.platforms || a.platforms.indexOf("windows") !== -1;
        $("anWeb").checked = !!a.platforms && a.platforms.indexOf("web") !== -1;
    }

    function post(action, id, extra) {
        return fetch("/api/stats?admin=1", {
            method: "POST",
            headers: { "x-admin-key": KEY, "Content-Type": "application/json" },
            body: JSON.stringify(Object.assign({ action: action, id: id }, extra || {}))
        }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); });
    }
    // Policy update e-mail: counts, then sends in batches of 50 until everybody has it (or Resend's limit stops it)
    (function () {
        var bs = document.getElementById("polSend"), bc = document.getElementById("polCount"), msg = document.getElementById("polMsg");
        if (!bs || !bc || !msg) { return; }
        var dv = document.getElementById("polVer"); if (dv && !dv.value) { dv.value = new Date().toISOString().slice(0, 10); }
        function payload(dry) { return { what: document.getElementById("polWhat").value, ver: document.getElementById("polVer").value.trim(), note: document.getElementById("polNote").value, dry: !!dry }; }
        function line(d) { return d.total + " members with an e-mail address: " + d.sent + " already sent, " + d.left + " waiting."; }
        bc.addEventListener("click", function () {
            bc.disabled = true; msg.textContent = "Counting...";
            post("policyMail", "", payload(true)).then(function (d) { msg.textContent = line(d); }).catch(function (e) { msg.textContent = e.message; }).then(function () { bc.disabled = false; });
        });
        bs.addEventListener("click", function () {
            if (!window.confirm("E-mail the policy update to every member? Members who already got this update name are skipped.")) { return; }
            bs.disabled = bc.disabled = true;
            (function next() {
                msg.textContent = "Sending...";
                post("policyMail", "", payload(false)).then(function (d) {
                    msg.textContent = line(d) + (d.done ? " Finished." : " Sending the next batch...");
                    if (!d.done && d.left > 0) { setTimeout(next, 1200); } else { bs.disabled = bc.disabled = false; }
                }).catch(function (e) { msg.textContent = "Stopped: " + e.message + " Press Send again later to continue."; bs.disabled = bc.disabled = false; });
            })();
        });
    })();
    function simpleList(host, rows, emptyText) {
        host.textContent = "";
        if (!rows.length) { host.appendChild(el("li", "empty", emptyText)); return; }
        rows.forEach(function (x) {
            var li = el("li");
            li.appendChild(el("span", "", x[0]));
            li.appendChild(el("span", "", x[1]));
            host.appendChild(li);
        });
    }

    function stat(label, value, hi) {
        var s = el("div", "stat" + (hi ? " hi" : ""));
        s.appendChild(el("b", "", fmt(value)));
        s.appendChild(el("span", "", label));
        return s;
    }

    function chart(host, days, field) {
        host.textContent = "";
        var max = Math.max.apply(null, days.map(function (d) { return d[field]; }).concat([1]));
        days.forEach(function (d) {
            var c = el("div", "c");
            c.title = d.day + ": " + d[field];
            c.appendChild(el("div", "v", d[field] ? String(d[field]) : ""));
            var bar = el("div", "bar");
            bar.style.height = Math.max(2, Math.round((d[field] / max) * 90)) + "px";
            c.appendChild(bar);
            c.appendChild(el("div", "d", d.day.slice(8)));
            host.appendChild(c);
        });
    }

    // visitors (own anonymous counter: unique browsers per day, page views, countries, page types)
    function loadVisits() {
        fetch("/api/stats?ready=visits", { headers: { "x-admin-key": KEY }, cache: "no-store" })
            .then(function (r) { return r.json().catch(function () { return {}; }); })
            .then(function (v) {
                if (!v || !v.days) { $("visNote").textContent = "(not available)"; return; }
                var days = v.days, td = days[days.length - 1], yd = days[days.length - 2] || { uniq: 0, views: 0 };
                var w = days.slice(-7), w7u = 0, w7v = 0; w.forEach(function (d) { w7u += d.uniq; w7v += d.views; });
                var g = $("visToday"); g.textContent = "";
                g.appendChild(stat("Visitors today", td.uniq, true));
                g.appendChild(stat("Page views today", td.views));
                g.appendChild(stat("Visitors yesterday", yd.uniq));
                g.appendChild(stat("Visitors, last 7 days (added up per day)", w7u));
                g.appendChild(stat("Page views, last 7 days", w7v));
                chart($("chartV"), days, "uniq");
                $("visNote").textContent = "(one visitor = one browser per day; counting started when this update went live)";
                var cn = null; try { cn = new Intl.DisplayNames(["en"], { type: "region" }); } catch (e) { /* ignore */ }
                var nm = function (c) { if (c === "XX" || c === "T1") { return "unknown"; } try { return (cn && cn.of(c)) || c; } catch (e) { return c; } };
                $("visCountries").textContent = "Countries today: " + (v.countriesToday.length ? v.countriesToday.slice(0, 6).map(function (x) { return nm(x[0]) + " " + x[1]; }).join(", ") : "-") +
                    "   |   last 7 days: " + (v.countries7.length ? v.countries7.slice(0, 6).map(function (x) { return nm(x[0]) + " " + x[1]; }).join(", ") : "-");
                $("visPages").textContent = "Pages opened today (page type: views): " + (v.pagesToday.length ? v.pagesToday.slice(0, 8).map(function (x) { return x[0] + " " + x[1]; }).join(", ") : "-");
            })
            .catch(function () { $("visNote").textContent = "(could not load)"; });
    }

    function renderUsers() {
        var q = $("find").value.trim().toLowerCase();
        var body = $("users");
        body.textContent = "";
        var list = DATA.users.filter(function (u) {
            return !q || (u.name + " " + u.email).toLowerCase().indexOf(q) !== -1;
        });
        list.forEach(function (u) {
            var tr = el("tr");
            var td = el("td");
            var who = el("div", "who");
            if (/^https:\/\//i.test(u.photo)) {
                var img = el("img");
                img.src = u.photo;
                img.alt = "";
                img.referrerPolicy = "no-referrer";
                img.loading = "lazy";
                who.appendChild(img);
            } else {
                who.appendChild(el("div", "av", (u.name || u.email || "?").charAt(0).toUpperCase()));
            }
            var t = el("div");
            t.appendChild(el("div", "", u.name || "(no name)"));
            t.appendChild(el("small", "", u.email));
            who.appendChild(t);
            if (u.prov === "email") { var ic = el("span", "", "\u2709"); ic.title = "Signed up with email + password"; ic.style.cssText = "margin-left:auto;padding:2px 7px;border-radius:8px;background:rgba(95,240,216,.16);color:#5ff0d8;font-size:13px"; who.appendChild(ic); }
            td.appendChild(who);
            tr.appendChild(td);

            var tdp = el("td"); tdp.appendChild(el("span", "tag", u.platform)); tr.appendChild(tdp);
            tr.appendChild(el("td", "", when(u.first)));
            tr.appendChild(el("td", "", when(u.last)));
            tr.appendChild(el("td", "", u.translated ? fmt(u.translated) : "-"));

            var tda = el("td", "act");
            if (u.blocked) { tda.appendChild(el("span", "pill on", "blocked")); tda.appendChild(document.createTextNode(" ")); }
            if (u.premium) { tda.appendChild(el("span", "pill on", "Premium until " + new Date(u.premium).toISOString().slice(0, 10))); tda.appendChild(document.createTextNode(" ")); }
            var pb = el("button", "ghost mini", u.premium ? "Extend / end" : "Give premium");
            pb.type = "button";
            pb.addEventListener("click", function () {
                var who = u.email || u.name;
                var ans = window.prompt((u.premium ? "Add days to premium for " : "Premium for ") + who + ".\nHow many days? (30 = 1 month, 365 = 1 year)" + (u.premium ? "\nType 0 to end premium now." : ""), "30");
                if (ans === null) { return; }
                var n = Math.floor(Number(ans));
                if (u.premium && n === 0) { pb.disabled = true; post("premiumOff", u.k).then(load).catch(function (e) { pb.disabled = false; window.alert(e.message); }); return; }
                if (!(n >= 1 && n <= 3650)) { window.alert("Enter a number of days from 1 to 3650"); return; }
                pb.disabled = true;
                post("premium", u.k, { days: n }).then(load).catch(function (e) { pb.disabled = false; window.alert(e.message); });
            });
            tda.appendChild(pb);
            tda.appendChild(document.createTextNode(" "));
            var bb = el("button", "ghost mini" + (u.blocked ? "" : " danger"), u.blocked ? "Unblock" : "Block");
            bb.type = "button";
            bb.addEventListener("click", function () {
                if (!u.blocked && !window.confirm("Block " + (u.email || u.name) + " from comments and messages?")) { return; }
                bb.disabled = true;
                post(u.blocked ? "unblock" : "block", u.k).then(load).catch(function (e) { bb.disabled = false; window.alert(e.message); });
            });
            tda.appendChild(bb);
            tr.appendChild(tda);
            body.appendChild(tr);
        });
        $("usersNote").textContent = !DATA.users.length
            ? "No signed-in accounts recorded yet. They appear here after someone signs in with Google on the website."
            : (list.length + " shown" + (DATA.totals.users > DATA.usersShown ? " (newest " + DATA.usersShown + " of " + fmt(DATA.totals.users) + ")" : ""));
    }

    var mtFilled = false;
    function mtFmt(t) { try { return new Date(t).toLocaleString(); } catch (e) { return ""; } }
    function mtStatus(m) {
        // same rules as the server (api/_admin.js maintState)
        var mode = m && (m.mode || (m.on ? "full" : "off")) || "off";
        if (mode !== "translate" && mode !== "full") { mode = "off"; }
        var now = Date.now(), from = Number(m && m.from) || 0, until = Number(m && m.until) || 0;
        if (mode !== "off" && until && now >= until) { return { mode: "off", text: "OFF (it ended by itself at " + mtFmt(until) + ")" }; }
        if (mode !== "off" && from && now < from) { return { mode: "soon", text: "Starts at " + mtFmt(from) + " (" + (mode === "full" ? "whole website" : "translating only") + ")" }; }
        if (mode === "off") { return { mode: "off", text: "OFF - everything works." }; }
        return { mode: mode, text: (mode === "full" ? "ON - whole website is in maintenance" : "ON - translating is paused, the rest works") + (m.auto ? " (switched on by itself: the Gemini keys were rejected)" : "") + (until ? ". Ends at " + mtFmt(until) + "." : ". Stays on until you turn it off.") };
    }
    function renderMaint(m) {
        var st = mtStatus(m);
        $("mtState").textContent = st.mode === "off" ? "OFF" : st.mode === "soon" ? "SCHEDULED" : st.mode === "full" ? "ON - WEBSITE" : "ON - TRANSLATING";
        $("mtState").style.background = st.mode === "off" ? "" : "var(--bad)";
        $("mtNow").textContent = st.text;
        if (mtFilled || !m) { return; }
        mtFilled = true;
        $("mtMsg").value = m.msg || "";
        $("mtAuto").checked = m.autoPause !== false;
        var mode = m.mode || (m.on ? "full" : "translate");
        var r = document.querySelector('input[name="mtMode"][value="' + (mode === "full" ? "full" : "translate") + '"]');
        if (r) { r.checked = true; }
    }
    function mtSet(on) {
        var mode = (document.querySelector('input[name="mtMode"]:checked') || {}).value || "translate";
        if (on && mode === "full" && !window.confirm("Turn ON maintenance for the WHOLE website? Visitors will see the maintenance page.")) { return; }
        postAction({ action: "maintenance", mode: on ? mode : "off", message: $("mtMsg").value, minutes: Number($("mtMin").value) || 0, delay: Number($("mtDelay").value) || 0, autoPause: $("mtAuto").checked })
            .then(function () {
                var m = { mode: on ? mode : "off", msg: $("mtMsg").value, from: on && Number($("mtDelay").value) ? Date.now() + Number($("mtDelay").value) * 60000 : 0, autoPause: $("mtAuto").checked };
                m.until = on && Number($("mtMin").value) ? (m.from || Date.now()) + Number($("mtMin").value) * 60000 : 0;
                mtFilled = true; renderMaint(m);
                $("mtOut").textContent = on ? "Saved. Maintenance is set." : "Maintenance OFF.";
            })
            .catch(function (e) { $("mtOut").textContent = e.message; window.alert(e.message); });
    }
    $("mtOn").addEventListener("click", function () { mtSet(true); });
    $("mtOff").addEventListener("click", function () { mtSet(false); });
    Array.prototype.forEach.call(document.querySelectorAll(".mtPreset"), function (b) { b.addEventListener("click", function () { $("mtMsg").value = b.getAttribute("data-m"); }); });

    function render(d) {
        renderMaint(d.maintenance);
        renderAnnouncement(d.announcement);
        renderPlan(d.plan);
        DATA = d;
        var t = d.totals;

        var today = $("today"); today.textContent = "";
        today.appendChild(stat("Translated today", d.today.translated, true));
        today.appendChild(stat("Signed-in users active today", d.today.activeUsers, true));
        today.appendChild(stat("New accounts today", d.today.newUsers, true));

        var tot = $("totals"); tot.textContent = "";
        [["Subtitles translated", t.translated], ["Signed-in accounts", t.users], ["Movies", t.movies], ["TV series", t.series],
            ["Episodes", t.episodes], ["Synced", t.synced], ["Merged", t.merged], ["Saved in library (titles)", t.libraryTitles],
            ["Comments", t.comments], ["Messages", t.messages]].forEach(function (x) { tot.appendChild(stat(x[0], x[1])); });

        chart($("chartT"), d.daily, "translated");
        loadVisits();
        chart($("chartU"), d.daily, "users");

        var rec = $("recent"); rec.textContent = "";
        if (!d.recent.length) { rec.appendChild(el("li", "empty", "Nothing yet. Titles show here from now on.")); }
        d.recent.slice(0, 15).forEach(function (r) {
            var li = el("li");
            li.appendChild(el("span", "", r.n || ""));
            li.appendChild(el("span", "", when(r.t)));
            rec.appendChild(li);
        });

        // new accounts + where they use it
        chart($("chartN"), d.daily, "newUsers");
        (function () { var n = (d.users || []).filter(function (u) { return u.prov === "email"; }).length, b = $("emailUsers"), b2 = $("emailUsers2"); if (b) { b.textContent = fmt(n); } if (b2) { b2.textContent = fmt(n); } })();
        var pl = $("platforms"); pl.textContent = "";
        var pmax = Math.max(1, d.platforms.web || 0, d.platforms.android || 0, d.platforms.windows || 0);
        [["Web", d.platforms.web], ["Android", d.platforms.android], ["Windows", d.platforms.windows]].forEach(function (x) {
            var row = el("div", "b");
            row.appendChild(el("span", "", x[0]));
            var tr = el("div", "track"), f = el("div", "fill");
            f.style.width = Math.round(((x[1] || 0) / pmax) * 100) + "%";
            tr.appendChild(f); row.appendChild(tr);
            row.appendChild(el("span", "n", fmt(x[1] || 0)));
            pl.appendChild(row);
        });

        // estimated Gemini quota left today (per key, Pacific day)
        var qb = $("quotaBars"); qb.textContent = "";
        var Q = d.quota, qSum = 0;
        Q.keys.forEach(function (k) {
            qSum += k.left;
            var row = el("div", "b");
            row.appendChild(el("span", "", "#" + k.n + (k.name ? " " + k.name : "") + (k.premium ? " (Premium)" : "")));
            var tr = el("div", "track"), f = el("div", "fill");
            f.style.width = k.left + "%";
            tr.appendChild(f); row.appendChild(tr);
            row.appendChild(el("span", "n", k.exhausted ? "empty" : (k.left + "% (" + fmt(k.used) + " used)")));
            qb.appendChild(row);
        });
        var resetIn = Math.max(0, Q.resetAt - Date.now());
        $("quotaNote").textContent = "All keys together: about " + Math.round(qSum / Q.keys.length) + "% left. Resets in " + Math.floor(resetIn / 3600e3) + " h " + Math.floor(resetIn % 3600e3 / 60e3) + " min (" +
            new Date(Q.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + "). Google does not tell us the real number: this counts the calls made since this update against " +
            fmt(Q.limit) + " per key (change it with GEMINI_DAILY_LIMIT in Vercel). A key shows \"empty\" when Google itself says its daily quota is finished.";

        // translation health
        var hd = d.health.daily, ht = hd[hd.length - 1];
        var hg = $("healthToday"); hg.textContent = "";
        hg.appendChild(stat("Chunks translated OK today", ht.ok, true));
        hg.appendChild(stat("...of them by the auto runner", ht.runner || 0));
        hg.appendChild(stat("Broken JSON from Gemini today", ht.json));
        hg.appendChild(stat("Fixed by salvage today", ht.salvaged, true));
        hg.appendChild(stat("Quota ran out today", ht.quota));
        hg.appendChild(stat("Gemini busy today", ht.busy));
        hg.appendChild(stat("Other failures today", ht.other));
        chart($("chartF"), hd.map(function (x) { return { day: x.day, fail: x.json + x.quota + x.busy + x.other }; }), "fail");

        var kb = $("keys"); kb.textContent = "";
        d.health.keys.forEach(function (k) {
            var tr = el("tr");
            var qk = (d.quota.keys || []).filter(function (x) { return x.n === k.n; })[0] || {};
            tr.appendChild(el("td", "", "#" + k.n + (qk.name ? " " + qk.name : "") + (qk.premium ? " (Premium)" : "")));
            tr.appendChild(el("td", k.today ? "ok" : "", fmt(k.today)));
            tr.appendChild(el("td", "", fmt(k.ok)));
            tr.appendChild(el("td", k.q429 ? "bad" : "", fmt(k.q429)));
            tr.appendChild(el("td", k.bad ? "bad" : "", fmt(k.bad)));
            tr.appendChild(el("td", k.err ? "bad" : "", fmt(k.err)));
            kb.appendChild(tr);
        });
        $("keysNote").textContent = d.health.keys.length
            ? "A key with 0 uses while others are busy is still waiting as a spare. Rejected = wrong or blocked key."
            : "No key activity recorded yet. It fills in as people translate.";

        // most translated titles
        simpleList($("topWeek"), d.top.week.map(function (x) { return [x.n, fmt(x.c)]; }), "Nothing yet. It fills in as people translate.");
        simpleList($("topAll"), d.top.all.map(function (x) { return [x.n, fmt(x.c)]; }), "Nothing yet. It fills in as people translate.");

        // saved translations re-used
        var hits = d.daily.reduce(function (a, x) { return a + x.libHit; }, 0);
        var miss = d.daily.reduce(function (a, x) { return a + x.libMiss; }, 0);
        chart($("chartL"), d.daily, "libHit");
        $("libNote").textContent = (hits + miss)
            ? ("Last 14 days: " + fmt(hits) + " of " + fmt(hits + miss) + " lookups found a saved translation (" + Math.round(hits / (hits + miss) * 100) + "%). Each one saved an AI call.")
            : "No lookups recorded yet.";

        // saved phrase list: lines answered from the list instead of the AI
        var ph = d.daily.reduce(function (a, x) { return a + (x.phrHit || 0); }, 0), phToday = d.daily.length ? (d.daily[d.daily.length - 1].phrHit || 0) : 0;
        chart($("chartP"), d.daily, "phrHit");
        $("phrNote").textContent = ph
            ? ("Last 14 days: " + fmt(ph) + " lines came from the saved phrase list (today " + fmt(phToday) + "). None of them used AI quota.")
            : "Nothing counted yet. It starts counting from the next translation.";

        // inbox + comments
        $("inboxTitle").textContent = "Inbox (" + d.inbox.unread + " unread of " + fmt(d.inbox.total) + ")";
        var ib = $("inboxList"); ib.textContent = "";
        if (!d.inbox.recent.length) { ib.appendChild(el("p", "empty", "No messages.")); }
        d.inbox.recent.forEach(function (m) {
            var row = el("div", "msg");
            var top = el("div", "t", (m.prem ? "\u2605 PREMIUM \u00B7 " : "") + (m.unread ? "\u25CF " : "") + (m.name || "(no name)"));
            if (m.prem) { row.style.borderLeft = "3px solid #f5c84c"; }
            if (m.unread) { top.className = "t ok"; }
            row.appendChild(top);
            row.appendChild(el("small", "", m.email + " \u00B7 " + when(Date.parse(m.t))));
            row.appendChild(el("div", "t", m.text));
            ib.appendChild(row);
        });
        var cb = $("commentList"); cb.textContent = "";
        if (!d.comments.length) { cb.appendChild(el("p", "empty", "No comments.")); }
        d.comments.forEach(function (c) {
            var row = el("div", "msg");
            row.appendChild(el("div", "t", c.name || "(no name)"));
            row.appendChild(el("small", "", (c.film ? c.film + " \u00B7 " : "") + when(c.t)));
            row.appendChild(el("div", "t", c.text));
            var del = el("button", "ghost mini danger", "Delete");
            del.type = "button";
            del.style.marginTop = "6px";
            del.addEventListener("click", function () {
                if (!window.confirm("Delete this comment?")) { return; }
                del.disabled = true;
                post("deleteComment", c.id).then(load).catch(function (e) { del.disabled = false; window.alert(e.message); });
            });
            row.appendChild(del);
            cb.appendChild(row);
        });

        $("usersTitle").textContent = "Signed-in Google accounts (" + fmt(t.users) + ")";
        renderUsers();
    }

    function runCheck() {
        var btn = $("runCheck"), ul = $("checkList");
        btn.disabled = true; btn.textContent = "Checking...";
        ul.textContent = "";
        fetch("/api/stats?health=1", { headers: { "x-admin-key": KEY }, cache: "no-store" })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); })
            .then(function (d) {
                d.results.forEach(function (x) {
                    var li = el("li");
                    li.appendChild(el("span", x.ok ? "ok" : "bad", (x.ok ? "\u2713 " : "\u2717 ") + x.name));
                    li.appendChild(el("span", "", x.ok ? (x.note && x.note !== "OK" ? x.note + " \u00b7 " : "") + x.ms + " ms" : x.note));
                    ul.appendChild(li);
                });
            })
            .catch(function (e) { ul.appendChild(el("li", "bad", e.message)); })
            .then(function () { btn.disabled = false; btn.textContent = "Run check now"; });
    }

    function renderDownloads(d) {
        var ul = $("downloads"); ul.textContent = "";
        if (!d || !d.enabled) { ul.appendChild(el("li", "empty", "Not available right now.")); return; }
        [["Android", d.android], ["Windows (installer + portable)", d.windowsTotal], ["  installer", d.windows], ["  portable", d.portable]].forEach(function (x) {
            var li = el("li"); li.appendChild(el("span", "", x[0])); li.appendChild(el("span", "", fmt(x[1]))); ul.appendChild(li);
        });
    }

    // saved phrase list (translation cache)
    var lcData = null, lcBadOnly = false;
    // entries that look wrong: the Sinhala is much longer/shorter than the English, a question mark is missing or added, stray quote marks, left-over English
    function suspect(k, v) {
        var en = String(k || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(), si = String(v || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(), r = [];
        if (!en || !si) { return ""; }
        var ratio = si.length / en.length, ew = en.split(" ").length, sw = si.split(" ").length;
        if ((ratio > 2.4 && en.length >= 14 && si.length > 14) || ratio > 4) { r.push("Sinhala much longer than the English"); }
        if (ratio < 0.4 && en.length > 8) { r.push("Sinhala much shorter"); }
        if (sw > ew * 3 + 3) { r.push("too many words"); }
        if (/\?\s*$/.test(en) && !/\?\s*$/.test(si)) { r.push("question mark missing"); }
        if (!/\?\s*$/.test(en) && /\?\s*$/.test(si)) { r.push("question mark added"); }
        if (/["\u201c\u201d]/.test(si) && !/["\u201c\u201d]/.test(en)) { r.push("quote marks added"); }
        if (/[A-Za-z]{3,}/.test(si)) { r.push("English left in it"); }
        if ((en.match(/\d+/g) || []).join(",") !== (si.match(/\d+/g) || []).join(",")) { r.push("numbers differ"); }
        return r.join("; ");
    }
    function renderLc() {
        var out = $("lcOut"), q = (($("lcFind") || {}).value || "").trim().toLowerCase();
        if (!out || !lcData) { return; }
        out.textContent = "";
        function sec(title, rows, countText) {
            var h = el("h3", "", title + " (" + (countText || rows.length) + ")"); h.style.cssText = "margin:14px 0 6px;font-size:15px"; out.appendChild(h);
            var box = el("div"); box.style.cssText = "max-height:260px;overflow:auto;border:1px solid var(--line,rgba(255,255,255,.12));border-radius:10px;padding:8px 10px;font-size:13px;line-height:1.7";
            box.textContent = rows.length ? "" : "Nothing here yet.";
            rows.slice(0, 1000).forEach(function (r) {
                if (typeof r === "string") { box.appendChild(el("div", "", r)); return; }
                var line = el("div"); line.style.cssText = "display:flex;gap:8px;align-items:flex-start;justify-content:space-between";
                var tx = el("span", "", r.text); tx.style.cssText = "min-width:0;word-break:break-word";
                var rm = el("button", "ghost mini danger", "Remove"); rm.type = "button"; rm.style.flex = "0 0 auto";
                rm.addEventListener("click", function () {
                    rm.disabled = true;
                    fetch("/api/stats?ready=lcdel&st=" + encodeURIComponent(r.st) + "&k=" + encodeURIComponent(r.k), { headers: { "x-admin-key": KEY }, cache: "no-store" })
                        .then(function (x) { if (!x.ok) { throw new Error("x"); } lcData.learned = lcData.learned.filter(function (y) { return !(y.k === r.k && y.st === r.st); }); renderLc(); })
                        .catch(function () { rm.disabled = false; window.alert("Could not remove it."); });
                });
                line.appendChild(tx); line.appendChild(rm); box.appendChild(line);
            });
            if (rows.length > 1000) { box.appendChild(el("div", "", "... and " + (rows.length - 1000) + " more (use the search)")); }
            out.appendChild(box);
        }
        function f(a) { return q ? a.filter(function (x) { return x.toLowerCase().indexOf(q) !== -1; }) : a; }
        if (lcBadOnly) {
            var bad = [];
            lcData.learned.forEach(function (x) { var why = suspect(x.k, x.v); if (why && (!q || (x.k + " " + x.v + " " + why).toLowerCase().indexOf(q) !== -1)) { bad.push({ text: x.k + "  \u2192  " + x.v + "   [" + why + "]", k: x.k, st: x.st, n: why.split(";").length }); } });
            bad.sort(function (a, b) { return b.n - a.n; });
            var hb = el("div", "muted", "Tip: type part of a reason in the search box (for example: question mark) to list only those, then use the button below to remove every one that is listed."); hb.style.margin = "8px 0"; out.appendChild(hb);
            var all = el("button", "ghost mini danger", "Remove all " + bad.length + " listed"); all.type = "button"; all.style.marginBottom = "6px"; out.appendChild(all);
            all.addEventListener("click", function () {
                if (!bad.length || !window.confirm("Remove all " + bad.length + " entries that are listed here? They will be translated fresh the next time.")) { return; }
                all.disabled = true; var i = 0, done = 0;
                (function nxt() {
                    if (i >= bad.length) { lcData.learned = lcData.learned.filter(function (y) { return !bad.some(function (b) { return b.k === y.k && b.st === y.st; }); }); renderLc(); window.alert(done + " removed."); return; }
                    var r = bad[i++]; all.textContent = "Removing " + i + " / " + bad.length;
                    fetch("/api/stats?ready=lcdel&st=" + encodeURIComponent(r.st) + "&k=" + encodeURIComponent(r.k), { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (x) { if (x.ok) { done++; } }).catch(function () { /* skip it */ }).then(nxt);
                })();
            });
            sec("Suspicious entries (check them, press Remove on the wrong ones)", bad);
            return;
        }
        sec("Learned", lcData.learned.filter(function (x) { return !q || (x.k + " " + x.v).toLowerCase().indexOf(q) !== -1; }).map(function (x) { return { text: x.k + "  →  " + x.v, k: x.k, st: x.st }; }), lcData.total && lcData.total > lcData.learned.length ? (lcData.total + (lcData.totalExact ? "" : "+") + " saved in all, the first " + lcData.learned.length + " are listed") : "");
        sec("Waiting to be learned (seen so far)", f(lcData.waiting.map(function (x) { return x.k + "  ×" + x.c; })));
        sec("Fixed list", f(lcData.stock));
    }
    // "Check a subtitle file": reads an .srt in the browser, the server says how many lines the saved phrase list answers
    (function () {
        var go = $("chkGo"), inp = $("chkFile"), msg = $("chkMsg"), out = $("chkOut"); if (!go || !inp) { return; }
        function blocks(text) {
            return String(text || "").replace(/^\uFEFF/, "").replace(/\r/g, "").split(/\n{2,}/).map(function (b) {
                var ls = b.split("\n").filter(function (l) { return l.trim() && !/^\d+$/.test(l.trim()) && l.indexOf("-->") === -1; });
                return ls.join("\n");
            }).filter(function (t) { return t.trim(); });
        }
        go.addEventListener("click", function () {
            var f = inp.files && inp.files[0]; if (!f) { msg.textContent = "Choose a .srt file first."; return; }
            msg.textContent = "Checking..."; out.textContent = ""; go.disabled = true;
            f.text().then(function (txt) {
                var lines = blocks(txt); if (!lines.length) { throw new Error("No subtitle lines found in this file."); }
                return fetch("/api/stats?ready=lccheck", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ lines: lines }) });
            }).then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); }).then(function (d) {
                msg.textContent = "";
                var pc = function (n) { return d.total ? (Math.round(n / d.total * 1000) / 10) + "%" : "0%"; };
                var ul = el("ul", "list");
                [["Lines in the file", d.total], ["Answered by the saved phrase list (no AI quota)", d.cached + "  (" + pc(d.cached) + ")"], ["Go to the AI", d.ai + "  (" + pc(d.ai) + ")"],
                 ["  of those: fixed-list phrases not saved yet (saved after the first time)", d.stockNew], ["  of those: short lines still being counted", d.learnable]].forEach(function (x) {
                    var li = el("li"); li.appendChild(el("span", "", x[0])); li.appendChild(el("span", "", String(x[1]))); ul.appendChild(li);
                });
                out.textContent = ""; out.appendChild(ul);
                if (d.examples && d.examples.cached && d.examples.cached.length) { var p = el("p", "muted", "Examples answered from the list: " + d.examples.cached.join(" | ")); p.style.marginTop = "10px"; out.appendChild(p); }
            }).catch(function (e) { msg.textContent = e.message || "Failed."; }).then(function () { go.disabled = false; });
        });
    })();

    // "Try our own model": needs the runner session (workflow own-session.yml) to be running
    (function () {
        var go = $("ownGo"), inp = $("ownFile"), msg = $("ownMsg"), out = $("ownOut"), st = $("ownSt"); if (!go || !inp) { return; }
        function stat() {
            fetch("/api/stats?ready=ownstat", { headers: { "x-admin-key": KEY } }).then(function (r) { return r.json(); })
                .then(function (d) { st.textContent = d.live ? "The model is running (started " + Math.round((Date.now() - d.since) / 60000) + " min ago)." : "The model is not running. Start the workflow in the runner repo."; })
                .catch(function () { st.textContent = ""; });
        }
        stat(); setInterval(function () { if (!document.hidden) { stat(); } }, 30000);
        var cues = [], segs = [], fname = "";
        // the same clean-up the site does before translating: [sound] and (notes) go, "NAME:" labels go, cues with nothing left are dropped
        function speaker(line) {
            var m = String(line).match(/^((?:<[^>]+>\s*)*(?:[-–—]\s*)?(?:<[^>]+>\s*)*)([^\s:<>\d][^:<>\d]{0,23}):(?=\s|$)\s*/);
            if (!m) { return line; }
            var label = m[2].trim(); if (!label || label.split(/\s+/).length > 3 || /[.!?,]/.test(label)) { return line; }
            return m[1] + String(line).slice(m[0].length);
        }
        function plain(t) { return String(t).replace(/<[^>]+>/g, "").replace(/^[-–—]\s*/, "").replace(/\s+/g, " ").trim(); }
        function parse(text) {
            return String(text || "").replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/).map(function (b) {
                var ls = b.split("\n").filter(function (l) { return l.trim(); }), time = "", body = [];
                ls.forEach(function (l) { if (l.indexOf("-->") !== -1) { time = l.trim(); } else if (!/^\d+$/.test(l.trim()) || time) { body.push(l); } });
                if (!time) { return null; }
                var lines = body.join("\n").replace(/\[[^\]]*\]/g, "").replace(/\([^)]*\)/g, "").replace(/[♪♫]/g, "").split("\n")
                    .map(function (l) { return speaker(l).replace(/[ \t]+/g, " ").trim(); })
                    .filter(function (l) { return l && !/^(?:<[^>]+>\s*)*[-–—]?\s*(?:<\/[^>]+>\s*)*$/.test(l); });
                if (lines.length === 1) { lines[0] = lines[0].replace(/^((?:<[^>]+>)*)[-–—]\s+/, "$1"); }
                return lines.length ? { time: time, lines: lines } : null;
            }).filter(Boolean);
        }
        // one cue = one unit (a sentence split over two lines is translated as one sentence); a cue of "- a / - b" is two units
        function makeSegs() {
            segs = [];
            cues.forEach(function (c, ci) {
                var dlg = c.lines.length > 1 && c.lines.every(function (l) { return /^(?:<[^>]+>\s*)*[-–—]\s/.test(l); });
                var groups = dlg ? c.lines.map(function (l) { return [l]; }) : [c.lines];
                c.parts = groups.map(function (g, gi) {
                    var raw = g.join(" "), sg = { ci: ci, gi: gi, text: plain(raw), dash: dlg, italic: /^\s*<i>/i.test(g[0]) && /<\/i>\s*$/i.test(g[g.length - 1]), src: "", out: "" };
                    segs.push(sg); return sg;
                });
            });
        }
        // lines that the small model does badly go to Gemini: numbers, long sentences, names in the middle of a sentence
        function hard(t) {
            var w = t.split(/\s+/);
            if (/\d/.test(t) || w.length > 12 || t.length > 80) { return true; }
            for (var i = 1; i < w.length; i++) { if (/^[A-Z][a-z]{2,}/.test(w[i]) && !/[.!?]$/.test(w[i - 1]) && w[i] !== "I") { return true; } }
            return false;
        }
        function wear(sg, t) {
            t = String(t || "").trim();
            if (sg.dash && !/^[-–—]\s/.test(t)) { t = "- " + t; }
            if (sg.italic && !/^<i>/i.test(t)) { t = "<i>" + t + "</i>"; }
            return t;
        }
        function srt() { return cues.map(function (c, i) { return (i + 1) + "\n" + c.time + "\n" + c.parts.map(function (p) { return p.out; }).join("\n") + "\n"; }).join("\n"); }
        function post(path, body) {
            return fetch(path, { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) })
                .then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); });
        }
        function chain(items, size, fn) {
            var p = Promise.resolve();
            for (var s = 0; s < items.length; s += size) { (function (s) { p = p.then(function () { return fn(items.slice(s, s + size), s); }); })(s); }
            return p;
        }
        go.textContent = "Translate the whole file";
        go.addEventListener("click", function () {
            var f = inp.files && inp.files[0]; if (!f) { msg.textContent = "Choose a .srt file first."; return; }
            out.textContent = ""; go.disabled = true; fname = f.name.replace(/\.[^.]+$/, "");
            var t0 = Date.now(), sec = function () { return Math.round((Date.now() - t0) / 1000) + " s"; }, geminiFail = 0, geminiErr = "";
            var pct = Number(($("ownPct") || {}).value) || 20;
            f.text().then(function (txt) {
                cues = parse(txt); if (!cues.length) { throw new Error("No subtitle lines found."); }
                makeSegs();
                msg.textContent = "1/4 Saved phrase list and memory of earlier AI translations...";
                return post("/api/stats?ready=ownroute", { lines: segs.map(function (g) { return g.text; }) });
            }).then(function (d) {
                segs.forEach(function (g, i) {
                    if (d.saved && d.saved[i]) { g.src = "S"; g.out = wear(g, d.saved[i]); }
                    else if (d.mem && d.mem[i]) { g.src = "T"; g.out = wear(g, d.mem[i]); }
                });
                var rest = segs.filter(function (g) { return !g.src; });
                return chain(rest, 40, function (part, s) {
                    msg.textContent = "2/4 Own model: " + s + " / " + rest.length + " lines (" + sec() + ")";
                    return post("/api/stats?ready=owntest", { lines: part.map(function (g) { return g.text; }) }).then(function (r) {
                        r.out.forEach(function (o, i) { var g = part[i]; g.mo = String(o || ""); g.score = typeof r.scores[i] === "number" ? r.scores[i] : 0; g.ratio = typeof r.ratios[i] === "number" ? r.ratios[i] : 1; g.bad = r.bad[i] || ""; g.src = "M"; g.out = wear(g, g.mo); });
                    });
                });
            }).then(function () {
                // which model answers are not trusted: the line is "hard", the model flagged it, its length is odd, or it is among the least sure X%
                var m = segs.filter(function (g) { return g.src === "M"; }), sorted = m.map(function (g) { return g.score; }).sort(function (a, b) { return a - b; });
                var cut = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * pct / 100))] : -99;
                m.forEach(function (g) { if (hard(g.text) || g.bad || g.ratio < 0.5 || g.ratio > 3.2 || g.score < cut) { g.src = "G"; g.out = ""; } });
                var gem = segs.filter(function (g) { return g.src === "G"; });
                return chain(gem, 15, function (part, s) {
                    msg.textContent = "3/4 Gemini: " + s + " / " + gem.length + " lines (" + sec() + ")";
                    var send = part.map(function (g, i) { return { number: i + 1, timestamp: "00:00:00,000 --> 00:00:01,000", text: g.text }; });
                    return post("/api/translate", { subtitles: send, language: "si", style: "natural", title: fname.replace(/[._]+/g, " ").slice(0, 100), job: "own-model test " + fname.slice(0, 40) })
                        .then(function (r) { /* the answer comes back in the same order, without an index */ (r.subtitles || []).forEach(function (o, i) { var g = part[i]; if (g && o && o.text) { g.out = wear(g, o.text); } }); })
                        .catch(function (e) { geminiFail++; if (!geminiErr) { geminiErr = String(e && e.message || e).slice(0, 200); } });
                });
            }).then(function () {
                segs.forEach(function (g) { if (g.src === "G" && !g.out) { g.src = "M*"; g.out = wear(g, g.mo || g.text); } });
                // the site's own final clean-up (the same names spelled the same way, repeated sentences, cue timing)
                msg.textContent = "4/4 Clean-up...";
                var subs = cues.map(function (c, i) { return { number: i + 1, timestamp: c.time, text: c.parts.map(function (p) { return p.out; }).join("\n") }; });
                try {
                    if (window.SinSubzCleanup) {
                        var fixed = window.SinSubzCleanup.cleanup(subs, cues.map(function (c) { return c.lines.join("\n"); }));
                        if (fixed && fixed.length === cues.length) { fixed.forEach(function (s, i) { var ls = String(s.text || "").split("\n"); if (ls.length === cues[i].parts.length) { cues[i].parts.forEach(function (p, q) { p.out = ls[q]; }); } if (s.timestamp) { cues[i].time = s.timestamp; } }); }
                    }
                } catch (e) { /* keep what we have */ }
                var n = { S: 0, T: 0, M: 0, G: 0, "M*": 0 }; segs.forEach(function (g) { n[g.src]++; });
                var total = segs.length, pc = function (x) { return x + "  (" + (Math.round(x / total * 1000) / 10) + "%)"; };
                msg.textContent = "Done in " + sec() + ": " + cues.length + " subtitles, " + total + " parts." + (geminiErr ? " Gemini said: " + geminiErr : "");
                var ul = el("ul", "list");
                [["Saved phrase list (free, no AI)", pc(n.S)], ["Memory of earlier AI translations (free, same as Gemini gave)", pc(n.T)], ["Own model (it was sure)", pc(n.M)], ["Gemini (hard or the model was not sure)", pc(n.G)], ["Own model instead of Gemini (Gemini failed)", pc(n["M*"])]].forEach(function (x) { var li = el("li"); li.appendChild(el("span", "", x[0])); li.appendChild(el("span", "", String(x[1]))); ul.appendChild(li); });
                out.appendChild(ul);
                var dl = el("button", "", "Download the Sinhala .srt"); dl.type = "button"; dl.style.margin = "10px 0";
                dl.addEventListener("click", function () { var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([srt()], { type: "text/plain;charset=utf-8" })); a.download = fname + ".Sinhala.mixed.srt"; a.click(); });
                out.appendChild(dl);
                var box = el("div", "list");
                var lab = { S: "saved", T: "memory", M: "model", G: "Gemini", "M*": "model*" };
                cues.forEach(function (c) { var row = el("div"); row.style.cssText = "padding:8px 0;border-bottom:1px solid rgba(127,127,127,.2)"; row.appendChild(el("div", "muted", c.lines.join(" / "))); var b = el("div", "", c.parts.map(function (p) { return p.out; }).join(" / ")); b.style.fontWeight = "600"; row.appendChild(b); row.appendChild(el("div", "muted", c.parts.map(function (p) { return lab[p.src]; }).join(" + "))); box.appendChild(row); });
                box.style.maxHeight = "600px"; box.style.overflow = "auto"; out.appendChild(box);
            }).catch(function (e) { msg.textContent = (e.message || "Failed."); }).then(function () { go.disabled = false; });
        });
    })();

    (function () {
        var b = $("lcSeed"), m = $("lcSeedMsg"); if (!b) { return; }
        b.addEventListener("click", function () {
            b.disabled = true; m.textContent = "Working...";
            fetch("/api/stats?ready=lcseed", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: "{}" })
                .then(function (r) { return r.json().then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); })
                .then(function (d) { m.textContent = d.seeded + " lines added to the saved list (" + d.counted + " counted lines seen 2+ times, " + d.alreadySaved + " were already saved)."; })
                .catch(function (e) { m.textContent = e.message || "Failed."; }).then(function () { b.disabled = false; });
        });
    })();

    function loadTm() {
        var t = $("tmTxt"); if (!t) { return; }
        fetch("/api/stats?ready=tmstat", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var pct = Math.min(100, Math.round((d.pairs || 0) / (d.target || 100000) * 1000) / 10);
            $("tmBar").style.width = pct + "%";
            t.textContent = (d.pairs || 0).toLocaleString() + " of " + (d.target || 100000).toLocaleString() + " pairs (" + pct + "%). With context (lines before / after): " + (d.ctx || 0).toLocaleString();
        }).catch(function () { t.textContent = "Could not load."; });
    }
    (function () {
        var b = $("tmGo"); if (!b) { return; }
        b.addEventListener("click", function () {
            var m = $("tmMsg"), cur = "0", out = [], n = 0; b.disabled = true; m.textContent = "Collecting...";
            (function next() {
                fetch("/api/stats?ready=tmexport&cur=" + cur, { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
                    (d.pairs || []).forEach(function (p) { out.push(JSON.stringify({ en: p[0], si: p[1] })); n++; });
                    m.textContent = "Collected " + n.toLocaleString() + " pairs...";
                    if (d.next && d.next !== "0") { cur = d.next; return next(); }
                    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([out.join("\n")], { type: "application/jsonl" })); a.download = "sinsubz-pairs.jsonl"; a.click();
                    m.textContent = "Done: " + n.toLocaleString() + " pairs saved to a file."; b.disabled = false;
                }).catch(function () { m.textContent = "Failed."; b.disabled = false; });
            })();
        });
    })();
    function loadLc() {
        var m = $("lcMsg"); if (m) { m.textContent = "Loading..."; }
        fetch("/api/stats?ready=lcache", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            if (!d || d.error) { if (m) { m.textContent = "Could not load the list."; } return; }
            lcData = d; if (m) { m.textContent = ""; } renderLc();
        }).catch(function () { if (m) { m.textContent = "Could not load the list."; } });
    }
    (function () {
        var z = $("lcWipe"); if (!z) { return; }
        z.addEventListener("click", function () {
            if (!window.confirm("Remove EVERY learned line from the saved phrase list? They will be learned again, slowly, as films are translated. The built-in fixed list stays.")) { return; }
            if (String(window.prompt("Type DELETE to confirm.") || "").trim() !== "DELETE") { return; }
            z.disabled = true; var total = 0;
            (function go() {
                fetch("/api/stats?ready=lcwipe", { method: "POST", headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
                    if (!d || !d.ok) { throw new Error("x"); }
                    total += d.removed || 0; z.textContent = "Removing... " + total.toLocaleString();
                    if (!d.done) { return go(); }
                    z.disabled = false; z.textContent = "Remove ALL learned lines"; lcData = null; var o = $("lcOut"); if (o) { o.textContent = ""; } window.alert(total.toLocaleString() + " lines removed.");
                }).catch(function () { z.disabled = false; z.textContent = "Remove ALL learned lines"; window.alert("Stopped after " + total.toLocaleString() + " lines. Press the button again to continue."); });
            })();
        });
    })();
    (function () { var b = $("lcGo"), i = $("lcFind"), w = $("lcBad"); if (b) { b.addEventListener("click", function () { lcBadOnly = false; loadLc(); }); } if (w) { w.addEventListener("click", function () { lcBadOnly = true; if (lcData) { renderLc(); } else { loadLc(); } }); } if (i) { i.addEventListener("input", renderLc); } })();

    function loadSubDl() {
        fetch("/api/stats?ready=dlstats", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var sum = $("sdlSum"), top = $("sdlTop"), rec = $("sdlRecent");
            if (!sum || !d || d.error) { return; }
            sum.textContent = top.textContent = rec.textContent = "";
            [["Today", d.today], ["Last 7 days", d.week], ["All time", d.total]].forEach(function (x) {
                var li = el("li"); li.appendChild(el("span", "", x[0])); li.appendChild(el("span", "", fmt(x[1]))); sum.appendChild(li);
            });
            (d.top || []).forEach(function (x) { var li = el("li"); li.appendChild(el("span", "", x.n)); li.appendChild(el("span", "", fmt(x.c))); top.appendChild(li); });
            if (!(d.top || []).length) { top.appendChild(el("li", "empty", "No downloads yet.")); }
            (d.recent || []).slice(0, 30).forEach(function (x) {
                var li = el("li"), ep = x.y ? " S" + String(x.s).padStart(2, "0") + "E" + String(x.e).padStart(2, "0") : "";
                li.appendChild(el("span", "", x.n + ep + " \u00b7 " + x.u));
                li.appendChild(el("span", "", new Date(x.t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })));
                rec.appendChild(li);
            });
            if (!(d.recent || []).length) { rec.appendChild(el("li", "empty", "Downloads from now on will show here.")); }
        }).catch(function () { /* ignore */ });
    }

    // ---- direct ads (Admin > Ads) ----
    var ADS = [];
    function adForm(a) {
        a = a || {};
        $("adId").value = a.id || ""; $("adName").value = a.name || ""; $("adPos").value = a.pos || "home";
        $("adStart").value = a.start || ""; $("adEnd").value = a.end || ""; $("adImg").value = a.img || ""; $("adImgM").value = a.imgM || "";
        $("adUrl").value = a.url || ""; $("adOn").checked = a.on !== false;
    }
    function loadAds() {
        if (!KEY) { return; }
        fetch("/api/stats?ready=adlist", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            ADS = d.ads || []; var box = $("adList"); box.textContent = "";
            if (!ADS.length) { box.appendChild(el("p", "empty", "No ads yet. Fill the form above and press Save ad.")); }
            var places = { home: "Home", title: "Film/TV", ready: "Ready" };
            ADS.forEach(function (a) {
                var live = a.on !== false && (!a.start || a.start <= d.today) && (!a.end || a.end >= d.today);
                var row = el("div", "row"); row.style.cssText = "justify-content:space-between;align-items:center;gap:8px;border-top:1px solid var(--line);padding:10px 0;flex-wrap:wrap";
                var info = el("div", "", ""); info.style.minWidth = "180px";
                var t = el("b", "", (a.name || "(no name)") + " - " + (places[a.pos] || a.pos)); info.appendChild(t);
                info.appendChild(el("div", "muted", (live ? "LIVE" : "off / not in dates") + (a.start || a.end ? "  " + (a.start || "...") + " to " + (a.end || "...") : "")));
                info.appendChild(el("div", "muted", "Seen " + a.imp + " (today " + a.impToday + ")  Clicks " + a.clk + " (today " + a.clkToday + ")" + (a.imp ? "  CTR " + (a.clk * 100 / a.imp).toFixed(1) + "%" : "")));
                var bt = el("div", ""); bt.style.cssText = "display:flex;gap:6px";
                var e1 = el("button", "ghost", "Edit"); e1.type = "button"; e1.addEventListener("click", function () { adForm(a); $("adMsg").textContent = "Editing. Press Save ad."; window.scrollTo(0, 0); });
                var e2 = el("button", "ghost", "Delete"); e2.type = "button"; e2.addEventListener("click", function () {
                    if (!window.confirm("Delete this ad?")) { return; }
                    adPost("/api/stats?ready=addel", { id: a.id }).then(function () { loadAds(); }).catch(function (e) { window.alert(e.message); });
                });
                bt.appendChild(e1); bt.appendChild(e2); row.appendChild(info); row.appendChild(bt); box.appendChild(row);
            });
            var live = ADS.filter(function (a) { return a.on !== false && (!a.start || a.start <= d.today) && (!a.end || a.end >= d.today); }).length;
            $("adTag").textContent = live + " live";
        }).catch(function () { $("adList").textContent = "Could not load."; });
    }
    function adPost(url, body) {
        return fetch(url, { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); });
    }
    if ($("adSave")) {
        $("adSave").addEventListener("click", function () {
            adPost("/api/stats?ready=adsave", { ad: { id: $("adId").value, name: $("adName").value, pos: $("adPos").value, start: $("adStart").value, end: $("adEnd").value,
                img: $("adImg").value, imgM: $("adImgM").value, url: $("adUrl").value, on: $("adOn").checked } })
                .then(function () { $("adMsg").textContent = "Saved. The website shows it within about 5 minutes."; adForm(); loadAds(); })
                .catch(function (e) { $("adMsg").textContent = e.message; });
        });
        $("adNew").addEventListener("click", function () { adForm(); $("adMsg").textContent = ""; });
    }

    // ---- tabs (the last one is remembered in this browser) ----
    function openTab(name) {
        var found = false;
        Array.prototype.forEach.call(document.querySelectorAll(".tabpane"), function (p) { var on = p.getAttribute("data-tab") === name; p.hidden = !on; if (on) { found = true; } });
        if (!found) { openTab("overview"); return; }
        Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) { b.classList.toggle("on", b.getAttribute("data-go") === name); });
        try { localStorage.setItem("sinsubz-admin-tab", name); } catch (e) { /* ignore */ }
        if (name === "own" && KEY) { loadTm(); }
        wantY = 0; window.scrollTo(0, 0);
        if (name === "logs") { loadLogs(); }
        if (name === "health") { loadSubdl(); }
        if (name === "auto") { loadQueue(); loadReady(); runnerStatus(); }
        if (name === "approve") { loadSuggested(); }
        if (name === "rsubs") { loadRsubs(); }
        if (name === "ads") { loadAds(); }
    }
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (b) {
        b.addEventListener("click", function () { openTab(b.getAttribute("data-go")); });
    });
    try { var savedTab = localStorage.getItem("sinsubz-admin-tab"); if (savedTab) { openTab(savedTab); } } catch (e) { /* ignore */ }


    // ---- backup translator test: sends sample lines (or the first 30 cues of an .srt) through the REAL /api/translate
    //      with "x-force-mt", so Gemini is skipped and the backup translator + all the rules/clean-up run exactly like for visitors ----
    (function () {
        var btn = $("mtTest"); if (!btn) { return; }
        var SAMPLE = ["Where were you last night?", "I told you not to come here!", "Don't lie to me. I know everything.", "Come on, we have to go. Now!",
            "You're out of your mind if you think I'll help you.", "Hey, buddy. Long time no see.", "I can't believe you did this to me.", "Mom, I'm home. What's for dinner?"];
        function cuesFrom(srt) {
            return String(srt || "").replace(/\r/g, "").replace(/^\uFEFF/, "").split(/\n{2,}/).map(function (block) {
                var ls = block.split("\n").filter(Boolean); var k = -1;
                for (var i = 0; i < ls.length; i++) { if (ls[i].indexOf("-->") >= 0) { k = i; break; } }
                return k < 0 ? "" : ls.slice(k + 1).join("\n").replace(/<[^>]+>/g, "").trim();
            }).filter(Boolean).slice(0, 30);
        }
        function call(lines, engine) {
            var subs = lines.map(function (t, i) { return { number: i + 1, text: t }; });
            var t0 = Date.now();
            var h = { "x-admin-key": KEY, "Content-Type": "application/json" };
            if (engine === "mt") { h["x-force-mt"] = "1"; }
            return fetch("/api/translate", { method: "POST", headers: h, body: JSON.stringify({ subtitles: subs, language: "si", style: "natural", job: "backup-test" }) })
                .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d, ms: Date.now() - t0 }; }); })
                .catch(function (e) { return { ok: false, d: { error: e.message }, ms: Date.now() - t0 }; });
        }
        function run(lines) {
            var out = $("mtOut"), sel = $("mtEngine"), mode = sel ? sel.value : "mt";
            out.textContent = "Testing..."; btn.disabled = true;
            var engines = mode === "both" ? ["gemini", "mt"] : [mode];
            Promise.all(engines.map(function (e) { return call(lines, e); })).then(function (rs) {
                btn.disabled = false; out.textContent = "";
                var maps = rs.map(function (x) { var m = {}; ((x.d && x.d.subtitles) || []).forEach(function (s) { m[s.number] = s.text; }); return m; });
                rs.forEach(function (x, k) {
                    var name = engines[k] === "mt" ? "Backup translator" : "Gemini";
                    if (!x.ok) { out.appendChild(el("div", "bad", name + " failed: " + ((x.d && x.d.error) || "unknown error"))); return; }
                    var who = x.d.engine === "mt" ? "backup translator" : "Gemini";
                    out.appendChild(el("div", "muted", name + ": works (answered by " + who + ", " + x.ms + " ms)." + (engines[k] === "gemini" && x.d.engine === "mt" ? " Gemini quota is out, the backup answered instead." : "")));
                });
                lines.forEach(function (en, i) {
                    var row = el("div", "", ""); row.style.cssText = "padding:6px 0;border-top:1px solid var(--line)";
                    row.appendChild(el("div", "muted", en));
                    maps.forEach(function (m, k) {
                        var t = m[i + 1] || ""; if (!t && !rs[k].ok) { return; }
                        row.appendChild(el("div", "", (engines.length > 1 ? (engines[k] === "mt" ? "Backup: " : "Gemini: ") : "") + t));
                    });
                    out.appendChild(row);
                });
            });
        }
        btn.addEventListener("click", function () { $("mtFileName").textContent = ""; run(SAMPLE); });
        var f = $("mtFile");
        if (f) {
            f.addEventListener("change", function () {
                var file = f.files && f.files[0]; if (!file) { return; }
                var rd = new FileReader();
                rd.onload = function () { var c = cuesFrom(rd.result); $("mtFileName").textContent = file.name + " (first " + c.length + " lines)"; f.value = ""; if (c.length) { run(c); } };
                rd.readAsText(file);
            });
        }
    })();

    // ---- live log tab: refreshes every 10 s while it is open ----
    var logFilter = "all", logTimer = null;
    // ---- run now / stop the auto translator ----
    function runnerCall(act) {
        return fetch("/api/stats?cron=runner&act=" + act, { method: act === "status" ? "GET" : "POST", headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json().catch(function () { return {}; }); });
    }
    // live runner log: pulled from GitHub through the server every 8 s while the box is open
    (function () {
        var box = document.getElementById("arLogBox"), pre = document.getElementById("arLog"), head = document.getElementById("arLogHead"), timer = null;
        if (!box || !pre) { return; }
        function load() {
            if (!KEY || !box.open) { return; }
            runnerCall("runlog").then(function (d) {
                if (d.error) { head.textContent = d.error; return; }
                if (!d.run) { head.textContent = "No runner run found."; pre.textContent = ""; return; }
                var live = d.run.status !== "completed";
                head.textContent = d.run.name + " - " + (live ? d.run.status + " (live)" : "finished: " + d.run.conclusion) + " - started " + new Date(d.run.started).toLocaleTimeString();
                var atEnd = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 30;
                pre.textContent = d.text || (d.steps || []).join("\n") || "Waiting for the log to start...";
                if (atEnd) { pre.scrollTop = pre.scrollHeight; }
            }).catch(function () { head.textContent = "Could not load the log."; });
        }
        box.addEventListener("toggle", function () {
            clearInterval(timer);
            if (box.open) { load(); timer = setInterval(function () { if (!document.hidden) { load(); } }, 15000); }
        });
    })();
    function runnerStatus() {
        if (!KEY || !$("arState")) { return; }
        runnerCall("status").then(function (d) {
            $("arState").textContent = d.error ? "unknown" : (d.running ? "running" : "idle");
            if (d.error) { $("arMsg").textContent = d.error; }
        }).catch(function () { $("arState").textContent = "unknown"; });
    }
    (function () {
        var a = $("arStart"), b = $("arStop");
        if (!a || !b) { return; }
        a.addEventListener("click", function () {
            a.disabled = true; $("arMsg").textContent = "Starting...";
            runnerCall("start").then(function (d) {
                $("arMsg").textContent = d.started ? "Started. It takes about a minute to begin; watch the Logs tab. It stops by itself after 60 minutes." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { $("arMsg").textContent = "Could not start."; }).then(function () { a.disabled = false; });
        });
        var f = $("arFilms");
        if (f) { f.addEventListener("click", function () {
            f.disabled = true; $("arMsg").textContent = "Starting the films run...";
            runnerCall("startfilms").then(function (d) {
                $("arMsg").textContent = d.started ? "Films run started (picks up to 5 random films, then translates them). Watch the Logs tab. It stops by itself after 90 minutes." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { $("arMsg").textContent = "Could not start."; }).then(function () { f.disabled = false; });
        }); }
        var gp = $("arGaps");
        if (gp) { gp.addEventListener("click", function () {
            gp.disabled = true; $("arMsg").textContent = "Starting the gap filler...";
            runnerCall("startgaps").then(function (d) {
                $("arMsg").textContent = d.started ? "Gap filler started: it looks for missing episodes in Ready series and translates the ones that have a subtitle now. Watch the Logs tab. It also runs by itself twice a week." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { $("arMsg").textContent = "Could not start."; }).then(function () { gp.disabled = false; });
        }); }
        var fl = $("arFilmList");
        if (fl) { fl.addEventListener("click", function () {
            fl.disabled = true; $("arMsg").textContent = "Starting the films-list run...";
            runnerCall("startfilmlist").then(function (d) {
                $("arMsg").textContent = d.started ? "Started: the films of the list, from the top. It takes about a minute to begin; watch the Logs tab. It stops by itself after 60 minutes." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { $("arMsg").textContent = "Could not start."; }).then(function () { fl.disabled = false; });
        }); }
        var w = $("arAll");
        if (w) { w.addEventListener("click", function () {
            w.disabled = true; $("arMsg").textContent = "Starting the whole-list run...";
            runnerCall("startall").then(function (d) {
                $("arMsg").textContent = d.started ? "Started: every film and series in the list (films first). It takes about a minute to begin; watch the Logs tab. It stops by itself after 60 minutes." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { $("arMsg").textContent = "Could not start."; }).then(function () { w.disabled = false; });
        }); }
        b.addEventListener("click", function () {
            if (!window.confirm("Stop the auto translator?")) { return; }
            b.disabled = true; $("arMsg").textContent = "Stopping...";
            runnerCall("stop").then(function (d) {
                $("arMsg").textContent = d.ok ? (d.stopped ? "Stopped " + d.stopped + " run(s). Finished episodes are kept." : "Nothing was running. It will not start again until you press Run now.") : (d.error || "Could not stop.");
                setTimeout(runnerStatus, 3000);
            }).catch(function () { $("arMsg").textContent = "Could not stop."; }).then(function () { b.disabled = false; });
        });
    })();

    // ---- New episodes & seasons (Ready series with aired episodes after the last one we have) ----
    (function () {
        var sb = $("nwSearch"), rb = $("nwRun"), msg = $("nwMsg"), box = $("nwList");
        if (!sb || !rb || !box) { return; }
        var H = { "x-admin-key": KEY };
        function ranges(eps) {      // [[2,1],[2,2],[2,3],[3,1]] -> "S02 E01-E03, S03 E01"
            var by = {}; eps.forEach(function (p) { (by[p[0]] = by[p[0]] || []).push(p[1]); });
            return Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (s) {
                var l = by[s].sort(function (a, b) { return a - b; }), out = [], i = 0;
                while (i < l.length) { var j = i; while (j + 1 < l.length && l[j + 1] === l[j] + 1) { j++; } out.push(j > i ? "E" + l[i] + "-E" + l[j] : "E" + l[i]); i = j + 1; }
                return "S" + String(s).padStart(2, "0") + " " + out.join(", ");
            }).join("  |  ");
        }
        function paint(items) {
            box.textContent = "";
            $("nwCount").textContent = items.length ? items.length + " series" : "";
            if (!items.length) { box.className = "muted"; box.textContent = "Nothing new yet. Press Search."; return; }
            box.className = "";
            items.forEach(function (it) {
                var row = document.createElement("div"); row.style.cssText = "display:flex;gap:10px;align-items:center;padding:8px 0;border-top:1px solid rgba(255,255,255,.08)";
                if (it.poster) { var im = document.createElement("img"); im.src = it.poster; im.alt = ""; im.loading = "lazy"; im.style.cssText = "width:34px;height:50px;object-fit:cover;border-radius:6px"; row.appendChild(im); }
                var tx = document.createElement("div"); tx.style.cssText = "flex:1;min-width:0";
                var b = document.createElement("b"); b.textContent = it.title + (it.year ? " (" + it.year + ")" : ""); tx.appendChild(b);
                var s = document.createElement("div"); s.className = "muted"; s.style.fontSize = "13px";
                s.textContent = (it.all || it.eps.length) + " new episode" + ((it.all || it.eps.length) === 1 ? "" : "s") + ": " + ranges(it.eps) + (it.all > it.eps.length ? " (some are waiting to be retried)" : "");
                tx.appendChild(s); row.appendChild(tx); box.appendChild(row);
            });
        }
        function load() {
            if (!KEY) { return; }
            fetch("/api/stats?autoq=newlist", { headers: H, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) { paint(d.items || []); }).catch(function () { msg.textContent = "Could not load the list."; });
        }
        sb.addEventListener("click", function () {
            sb.disabled = true; var since = Date.now(), done = 0, total = 0, found = 0;
            function step() {
                fetch("/api/stats?autoq=newscan&since=" + since, { headers: H, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
                    if (!d || d.error) { throw new Error((d && d.error) || "failed"); }
                    done += d.checked || 0; total = d.total || total; found = (d.items || []).length;
                    paint(d.items || []);
                    if (d.left > 0 && d.checked > 0) { msg.textContent = "Checking... " + done + " / " + total + " series, " + found + " with new episodes"; step(); return; }
                    msg.textContent = "Done. " + total + " series checked, " + found + " with new episodes." + (d.err ? " (TMDB hiccup: " + d.err + ", press again)" : ""); sb.disabled = false;
                }).catch(function (e) { msg.textContent = "Stopped: " + e.message + ". Press again."; sb.disabled = false; });
            }
            msg.textContent = "Checking..."; step();
        });
        rb.addEventListener("click", function () {
            rb.disabled = true; msg.textContent = "Starting...";
            runnerCall("startnew").then(function (d) {
                msg.textContent = d.started ? "Started: only the episodes of this list. It takes about a minute to begin; watch the runner log above. It stops by itself after 90 minutes." : (d.error || "Could not start.");
                setTimeout(runnerStatus, 4000);
            }).catch(function () { msg.textContent = "Could not start."; }).then(function () { rb.disabled = false; });
        });
        load();
    })();

    // admin: search any series and add it to the list (at the end, or first so it is worked on next)
    (function () {
        var inp = $("aqFind"), btn = $("aqFindBtn"), out = $("aqFound");
        if (!inp || !btn || !out) { return; }
        function add(it, top, b) {
            b.disabled = true;
            fetch("/api/stats?autoq=add", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ items: [it], top: top }) })
                .then(function (r) { return r.json(); }).then(function (d) {
                    b.textContent = d.added ? "Added" : (d.error || "Not added (already there or list full)");
                    loadQueue();
                }).catch(function () { b.disabled = false; b.textContent = "Failed, try again"; });
        }
        function go() {
            var t = inp.value.trim();
            if (t.length < 2) { return; }
            btn.disabled = true; out.textContent = "Searching...";
            fetch("/api/stats?autoq=find&kind=" + ($("aqKind") ? $("aqKind").value : "tv") + "&q=" + encodeURIComponent(t), { headers: { "x-admin-key": KEY }, cache: "no-store" })
                .then(function (r) { return r.json(); }).then(function (d) {
                    out.textContent = "";
                    if (d.error) { out.textContent = d.error; return; }
                    var items = d.items || [];
                    if (!items.length) { out.appendChild(el("div", "muted", "Nothing found" + (d.hidden ? " (" + d.hidden + " result(s) had no IMDb id)." : "."))); return; }
                    items.forEach(function (it) {
                        var row = el("div", "row", "");
                        row.style.cssText = "justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap";
                        var left = el("div", "", "");
                        left.style.cssText = "display:flex;gap:10px;align-items:center;min-width:0";
                        if (it.poster) { var im = document.createElement("img"); im.src = it.poster; im.alt = ""; im.width = 40; im.style.borderRadius = "6px"; left.appendChild(im); }
                        var tx = el("div", "", "");
                        tx.appendChild(el("b", "", it.title + (it.year ? " (" + it.year + ")" : "")));
                        tx.appendChild(el("div", "muted", it.type === "movie" ? "Film" : it.total + " episodes · " + it.seasons.length + " season(s)"));
                        left.appendChild(tx); row.appendChild(left);
                        var acts = el("div", "", ""); acts.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
                        if (it.inList) { acts.appendChild(el("span", "tag", "already in the list")); }
                        else {
                            var a1 = el("button", "btn", "Add"); a1.type = "button";
                            var a2 = el("button", "btn ghost", "Add first"); a2.type = "button";
                            a1.addEventListener("click", function () { add(it, false, a1); a2.disabled = true; });
                            a2.addEventListener("click", function () { add(it, true, a2); a1.disabled = true; });
                            acts.appendChild(a1); acts.appendChild(a2);
                        }
                        row.appendChild(acts); out.appendChild(row);
                    });
                }).catch(function () { out.textContent = "Could not search."; }).then(function () { btn.disabled = false; });
        }
        btn.addEventListener("click", go);
        inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); go(); } });
    })();

    // Discover tab: TMDB lists -> check the Sinhala sites per title -> add the ones nobody has translated to the auto list
    (function () {
        var out = $("dcOut"), load = $("dcLoad"), more = $("dcMore"), addAll = $("dcAddAll"), msg = $("dcMsg"), only = $("dcOnly");
        if (!out || !load) { return; }
        var H = { "x-admin-key": KEY, "Content-Type": "application/json" };
        var page = 0, rows = [], queue = [], running = 0, gen = 0;
        function setTag(r, cls, text) { r.tag.className = "tag"; r.tag.style.cssText = cls; r.tag.textContent = text; }
        function refresh() {
            var shown = 0, free = 0;
            rows.forEach(function (r) {
                var hide = only.checked && r.found === true;
                r.el.hidden = hide;
                if (!hide) { shown++; }
                if (r.found === false && !r.it.inList && !r.added) { free++; }
            });
            $("dcCount").textContent = rows.length ? shown + " / " + rows.length : "";
            addAll.hidden = !free; addAll.textContent = "Add all " + free + " \"no Sinhala sub\" to the list";
        }
        function check(r) {
            var kind = r.it.type === "movie" ? "movie" : "series";
            return fetch("/api/sinhala-search?title=" + encodeURIComponent(r.it.title) + "&year=" + encodeURIComponent(r.it.year || "") + "&type=" + kind + "&_r=" + Date.now(), { headers: { "x-admin-key": KEY }, cache: "no-store" })
                .then(function (x) { return x.ok ? x.json() : null; }).then(function (d) {
                    if (!d) { r.found = null; setTag(r, "", "could not check"); return; }
                    r.found = !!d.found;
                    if (r.found) { setTag(r, "background:#3a2a2a;color:#f0b4b4", "has Sinhala sub (" + ((d.sources || []).map(function (s) { return s.source; }).slice(0, 2).join(", ") || "other site") + ")"); }
                    else { setTag(r, "background:#12361f;color:#7fe6a1", "no Sinhala sub \u2713"); }
                }).catch(function () { r.found = null; setTag(r, "", "could not check"); });
        }
        // the SubDL badge, one title at a time
        var availQ = [], availBusy = false;
        function pumpAvail(g) {
            if (availBusy || !availQ.length || g !== gen) { return; }
            var r = availQ.shift(); availBusy = true;
            var film = r.it.type === "movie";
            var url = "/api/stats?autoq=avail&imdb=" + encodeURIComponent(r.it.imdb) + (film ? "&kind=movie" : "&seasons=" + encodeURIComponent((r.it.seasons || []).map(function (x) { return x.s + ":" + x.n + ":" + (x.air || ""); }).join(",")));
            fetch(url, { headers: { "x-admin-key": KEY }, cache: "no-store" })
                .then(function (x) { return x.json().catch(function () { return null; }); })
                .then(function (d) { aqPaint(r.pb, film, d); }).catch(function () { aqPaint(r.pb, film, null); })
                .then(function () { availBusy = false; pumpAvail(g); });
        }
        function pump(g) {
            while (running < 2 && queue.length && g === gen) {
                (function (r) { running++; check(r).then(function () { running--; refresh(); pump(g); }); availQ.push(r); pumpAvail(g); })(queue.shift());
            }
        }
        function add(r, top) {
            r.btns.forEach(function (b) { b.disabled = true; });
            return fetch("/api/stats?autoq=add", { method: "POST", headers: H, body: JSON.stringify({ items: [r.it], top: top }) }).then(function (x) { return x.json(); }).then(function (d) {
                r.added = !!d.added || true; r.acts.textContent = ""; r.acts.appendChild(el("span", "tag", d.added ? "added" : "already there / list full"));
                refresh(); if (typeof loadQueue === "function") { loadQueue(); }
            }).catch(function () { r.btns.forEach(function (b) { b.disabled = false; }); });
        }
        function addRow(it) {
            var row = el("div", "row", "");
            row.style.cssText = "justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap";
            var left = el("div", "", ""); left.style.cssText = "display:flex;gap:10px;align-items:center;min-width:0";
            if (it.poster) { var im = document.createElement("img"); im.src = it.poster; im.alt = ""; im.width = 40; im.style.borderRadius = "6px"; left.appendChild(im); }
            var tx = el("div", "", "");
            var dpb = aqBadge();
            var tl = el("div", "", ""); tl.appendChild(dpb);
            tl.appendChild(el("b", "", it.title + (it.year ? " (" + it.year + ")" : "") + (it.rating ? "  \u2605 " + it.rating : "")));
            tx.appendChild(tl);
            tx.appendChild(el("div", "muted", it.type === "movie" ? "Film" : it.total + " episodes \u00b7 " + it.seasons.length + " season(s)"));
            var tag = el("span", "tag", "checking..."); tag.style.marginTop = "4px"; tag.style.display = "inline-block"; tx.appendChild(tag);
            left.appendChild(tx); row.appendChild(left);
            var acts = el("div", "", ""); acts.style.cssText = "display:flex;gap:6px;flex-wrap:wrap";
            var r = { it: it, el: row, tag: tag, acts: acts, found: undefined, btns: [], pb: dpb };
            if (it.inList) { acts.appendChild(el("span", "tag", "already in the list")); }
            else {
                var a1 = el("button", "btn", "Add"), a2 = el("button", "btn ghost", "Add first"); a1.type = a2.type = "button";
                a1.addEventListener("click", function () { add(r, false); }); a2.addEventListener("click", function () { add(r, true); });
                acts.appendChild(a1); acts.appendChild(a2); r.btns = [a1, a2];
            }
            row.appendChild(acts); out.appendChild(row); rows.push(r); queue.push(r);
        }
        function fetchPage(p, fresh) {
            load.disabled = more.disabled = true; msg.textContent = "Loading...";
            if (fresh) { gen++; out.textContent = ""; rows = []; queue = []; availQ = []; running = 0; }
            fetch("/api/stats?autoq=discover&kind=" + $("dcKind").value + "&list=" + $("dcList").value + "&lang=" + $("dcLang").value + "&page=" + p, { headers: H, cache: "no-store" })
                .then(function (r) { return r.json(); }).then(function (d) {
                    if (d.error) { msg.textContent = d.error; return; }
                    page = d.page; (d.items || []).forEach(addRow);
                    msg.textContent = (d.items || []).length ? "Checking the Sinhala sites (a few seconds per title)..." : "Nothing new on this page.";
                    more.hidden = !(page < (d.totalPages || 1)); refresh(); pump(gen);
                }).catch(function () { msg.textContent = "Could not load."; }).then(function () { load.disabled = more.disabled = false; });
        }
        load.addEventListener("click", function () { fetchPage(1, true); });
        more.addEventListener("click", function () { fetchPage(page + 1, false); });
        only.addEventListener("change", refresh);
        addAll.addEventListener("click", function () {
            var todo = rows.filter(function (r) { return r.found === false && !r.it.inList && !r.added; });
            if (!todo.length || !window.confirm("Add " + todo.length + " titles to the end of the auto list?")) { return; }
            addAll.disabled = true;
            fetch("/api/stats?autoq=add", { method: "POST", headers: H, body: JSON.stringify({ items: todo.map(function (r) { return r.it; }).slice(0, 30) }) }).then(function (x) { return x.json(); }).then(function (d) {
                todo.slice(0, 30).forEach(function (r) { r.added = true; r.acts.textContent = ""; r.acts.appendChild(el("span", "tag", "added")); });
                msg.textContent = "Added " + (d.added || 0) + " (list size " + (d.size || "?") + ")."; refresh(); if (typeof loadQueue === "function") { loadQueue(); }
            }).catch(function () { msg.textContent = "Could not add."; }).then(function () { addAll.disabled = false; });
        });
    })();

    // visitor requests (request.html): approve = put on top of the runner list, reject = remove
    var rqN = 0, spN = 0;
    function badge() { var tb = $("tabnApprove"); if (tb) { var n = rqN + spN; tb.textContent = String(n); tb.hidden = !n; } }
    function loadRequests() {
        var box = $("rqList"); if (!box) { return; }
        var H = { "x-admin-key": KEY, "Content-Type": "application/json" };
        fetch("/api/stats?req=list", { headers: H, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var items = d.items || [];
            box.textContent = "";
            if ($("rqCount")) { $("rqCount").textContent = items.length ? String(items.length) : ""; }
            rqN = items.length; badge();
            if (!items.length) { box.appendChild(el("div", "muted", "No requests.")); return; }
            items.forEach(function (it) {
                var row = el("div", "row", "");
                row.style.cssText = "justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap";
                var left = el("div", "", ""); left.style.cssText = "display:flex;gap:10px;align-items:center;min-width:0";
                if (it.poster) { var im = document.createElement("img"); im.src = it.poster; im.alt = ""; im.width = 40; im.style.borderRadius = "6px"; left.appendChild(im); }
                var tx = el("div", "", "");
                tx.appendChild(el("b", "", it.title + (it.year ? " (" + it.year + ")" : "")));
                tx.appendChild(el("div", "muted", (it.type === "movie" ? "Film" : "TV series") + " · " + it.votes + (it.votes === 1 ? " request" : " requests") + (it.premium ? " · ⭐ " + it.premium + " Premium" : "")));
                left.appendChild(tx); row.appendChild(left);
                var acts = el("div", "", ""); acts.style.cssText = "display:flex;gap:6px";
                var ok = el("button", "btn", "Approve"), no = el("button", "btn ghost", "Reject"); ok.type = no.type = "button";
                function drop() { return fetch("/api/stats?req=drop", { method: "POST", headers: H, body: JSON.stringify({ imdb: it.imdb }) }); }
                no.addEventListener("click", function () { no.disabled = ok.disabled = true; drop().then(loadRequests); });
                ok.addEventListener("click", function () {
                    ok.disabled = no.disabled = true; ok.textContent = "Adding...";
                    fetch("/api/stats?autoq=find&kind=" + it.type + "&q=" + it.imdb, { headers: H, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (f) {
                        var m = (f.items || []).filter(function (x) { return x.imdb === it.imdb; })[0];
                        if (!m) { throw new Error("Not found on TMDB / no episodes"); }
                        if (m.inList) { return drop(); }
                        return fetch("/api/stats?autoq=add", { method: "POST", headers: H, body: JSON.stringify({ items: [m], top: true }) }).then(function (r) { return r.json(); }).then(function (a) {
                            if (!a.added) { throw new Error(a.error || "Not added (list full?)"); }
                            return drop();
                        });
                    }).then(function () { loadRequests(); loadQueue(); }).catch(function (e) { ok.textContent = (e && e.message) || "Failed"; no.disabled = false; });
                });
                acts.appendChild(ok); acts.appendChild(no); row.appendChild(acts); box.appendChild(row);
            });
        }).catch(function () { box.textContent = "Could not load requests."; });
    }
    loadRequests();
    // database backup / restore (api/_backup.js): pages through Redis, saves one JSON file
    (function () {
        var go = $("bkGo"), file = $("bkFile"), msg = $("bkMsg");
        if (!go) { return; }
        var H = { "x-admin-key": KEY, "Content-Type": "application/json" };
        function post(a, body) { return fetch("/api/stats?backup=" + a, { method: "POST", headers: H, body: JSON.stringify(body) }).then(function (r) { if (!r.ok) { throw new Error("HTTP " + r.status); } return r.json(); }); }
        go.addEventListener("click", function () {
            go.disabled = true; msg.textContent = "Listing keys...";
            var keys = [], cur = "0";
            (function page() {
                fetch("/api/stats?backup=keys&cursor=" + cur, { headers: H, cache: "no-store" }).then(function (r) { if (!r.ok) { throw new Error("HTTP " + r.status); } return r.json(); }).then(function (d) {
                    keys = keys.concat(d.keys || []); cur = d.cursor || "0";
                    msg.textContent = "Listing keys... " + keys.length;
                    if (cur !== "0") { return page(); }
                    var items = [], i = 0;
                    (function batch() {
                        if (i >= keys.length) { return finish(items); }
                        post("dump", { keys: keys.slice(i, i + 40) }).then(function (r) { items = items.concat(r.items || []); i += 40; msg.textContent = "Saving... " + Math.min(i, keys.length) + " / " + keys.length; batch(); }).catch(fail);
                    })();
                }).catch(fail);
            })();
            function finish(items) {
                var blob = new Blob([JSON.stringify({ app: "sinsubz", at: new Date().toISOString(), count: items.length, items: items })], { type: "application/json" });
                var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "sinsubz-backup-" + new Date().toISOString().slice(0, 10) + ".json";
                document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
                msg.textContent = "Done. " + items.length + " keys saved."; go.disabled = false;
            }
            function fail(e) { msg.textContent = "Failed: " + ((e && e.message) || "error") + ". Try again."; go.disabled = false; }
        });
        file.addEventListener("change", function () {
            var f = file.files && file.files[0]; file.value = "";
            if (!f) { return; }
            if (window.prompt("This REPLACES the same keys in the live database with the file's copy. Type RESTORE to continue.") !== "RESTORE") { msg.textContent = "Cancelled."; return; }
            (/\.gz$/i.test(f.name) && window.DecompressionStream
                ? new Response(f.stream().pipeThrough(new DecompressionStream("gzip"))).text()
                : f.text()).then(function (t) {
                var d = JSON.parse(t), items = (d && d.items) || [], i = 0, done = 0;
                if (d.app !== "sinsubz" || !items.length) { throw new Error("Not a SinSubz backup"); }
                (function batch() {
                    if (i >= items.length) { msg.textContent = "Restored " + done + " keys."; return; }
                    post("restore", { items: items.slice(i, i + 40) }).then(function (r) { done += r.restored || 0; i += 40; msg.textContent = "Restoring... " + Math.min(i, items.length) + " / " + items.length; batch(); })
                        .catch(function (e) { msg.textContent = "Failed at " + i + ": " + e.message; });
                })();
            }).catch(function (e) { msg.textContent = "Could not read the file: " + e.message; });
        });
    })();
    [["tgHookOn", "sethook"], ["tgHookOff", "sethook&off=1"]].forEach(function (x) {
        var b = $(x[0]); if (!b) { return; }
        b.addEventListener("click", function () {
            var m = $("tgMsg"); m.textContent = "Working...";
            fetch("/api/stats?tg=" + x[1], { method: "POST", headers: { "x-admin-key": KEY } }).then(function (r) { return r.json(); })
                .then(function (d) { m.textContent = d.ok ? (x[0] === "tgHookOn" ? "Rule is ON. " : "Rule is OFF. ") + (d.error || "") : (d.error || "Failed"); })
                .catch(function () { m.textContent = "Failed"; });
        });
    });
    if ($("tgTest")) {
        $("tgTest").addEventListener("click", function () {
            var m = $("tgMsg"); m.textContent = "Sending...";
            fetch("/api/stats?tg=test", { method: "POST", headers: { "x-admin-key": KEY } }).then(function (r) { return r.json(); })
                .then(function (d) { m.textContent = d.ok ? "Sent. Check your channel." : (d.error || "Failed"); })
                .catch(function () { m.textContent = "Failed"; });
        });
    }

    [["tgLink", "link"], ["tgSummary", "summary"]].forEach(function (x) {
        var b = $(x[0]); if (!b) { return; }
        b.addEventListener("click", function () {
            var m = $("tgLinkMsg"); m.textContent = "Working...";
            fetch("/api/stats?cron=runner&act=" + x[1], { method: "POST", headers: { "x-admin-key": KEY } }).then(function (r) { return r.json(); })
                .then(function (d) {
                    if (x[1] === "link") { m.textContent = d.ok ? "Open a PRIVATE chat with @" + (d.bot || "your bot") + " and send:  /link " + d.code + "   (valid 10 minutes; needs the join-channel rule ON)" + (d.linked ? "  - a chat is already linked, this replaces it." : "") : (d.error || "Failed"); }
                    else { m.textContent = d.ok ? "Sent. Check Telegram." : (d.error || "Failed"); }
                }).catch(function () { m.textContent = "Failed"; });
        });
    });

    function loadSubdl() {
        if (!KEY || !($("sdBars") || $("sdBars2"))) { return; }
        fetch("/api/stats?autoq=subdl", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            [["sdBars", "sdNote"], ["sdBars2", "sdNote2"]].forEach(function (ids) {
                var bars = $(ids[0]), note = $(ids[1]); if (!bars) { return; }
                bars.textContent = "";
                var ks = d.keys || [];
                if (!ks.length) { bars.appendChild(el("div", "muted", "No SubDL key is set.")); return; }
                var left = 0;
                ks.forEach(function (k) {
                    left += Math.max(0, d.limit - k.used);
                    var row = el("div", "b");
                    row.appendChild(el("span", "", "Key #" + k.n));
                    var tr = el("div", "track"), f = el("div", "fill");
                    f.style.width = k.left + "%";
                    tr.appendChild(f); row.appendChild(tr);
                    row.appendChild(el("span", "n", k.limited ? "empty" : (k.used + " / " + d.limit)));
                    bars.appendChild(row);
                });
                var inMs = Math.max(0, d.resetAt - Date.now());
                note.textContent = "About " + left + " downloads left across " + ks.length + " keys. Resets in " + Math.floor(inMs / 3600e3) + " h " + Math.floor(inMs % 3600e3 / 60e3) + " min (05:30 Sri Lanka). Keys 1-" + Math.min(ks.length, ks.filter(function (k) { return k.role === "visitors"; }).length) + " are for visitors, the others for the auto runner. SubDL does not tell us the real number: this counts the downloads this site made (change the limit with SUBDL_DAILY_LIMIT). \"empty\" = SubDL itself said the limit is reached.";
            });
        }).catch(function () { ["sdBars", "sdBars2"].forEach(function (i) { var b = $(i); if (b) { b.textContent = "Could not load."; } }); });
    }

    var aqTab = "w", aqKind = "a";
    // drag a list row up or down (pointer events: works with a mouse and with a finger); on release the new order is saved
    function aqDrag(ev, handle, row, host) {
        if (ev.button != null && ev.button > 0) { return; }
        ev.preventDefault();
        row.style.opacity = ".55"; row.style.background = "rgba(124,140,255,.14)";
        function visibleRows() { return Array.prototype.filter.call(host.children, function (r) { return r.getAttribute && r.getAttribute("data-imdb") && r.style.display !== "none" && r !== row; }); }
        function move(e) {
            if (e.clientY < 70) { window.scrollBy(0, -14); } else if (e.clientY > window.innerHeight - 70) { window.scrollBy(0, 14); }
            var rows = visibleRows(), target = null;
            for (var i = 0; i < rows.length; i++) { var rc = rows[i].getBoundingClientRect(); if (e.clientY < rc.top + rc.height / 2) { target = rows[i]; break; } }
            if (target) { if (row.nextSibling !== target) { host.insertBefore(row, target); } }
            else if (rows.length) { var last = rows[rows.length - 1]; if (last.nextSibling !== row) { host.insertBefore(row, last.nextSibling); } }
        }
        function up() {
            window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
            row.style.opacity = ""; row.style.background = "";
            var order = Array.prototype.filter.call(host.children, function (r) { return r.getAttribute && r.getAttribute("data-imdb"); }).map(function (r) { return r.getAttribute("data-imdb"); });
            fetch("/api/stats?autoq=reorder", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ order: order }) })
                .then(function () { loadQueue(); }).catch(function () { loadQueue(); });
        }
        // on the window (not the handle): moving the row in the page would drop a capture held by the handle
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    }
    // paints one SubDL badge: film tick / cross, series "episodes with a subtitle / episodes aired"
    function aqPaint(pb, film, d) {
        var st = function (bg, bd, col) { pb.style.background = bg; pb.style.borderColor = bd; pb.style.color = col; };
        if (!d || d.error) { pb.textContent = "?"; pb.title = (d && d.error) || "SubDL did not answer"; st("rgba(255,255,255,.06)", "rgba(255,255,255,.2)", "#aaa"); return; }
        if (film) {
            pb.textContent = d.avail ? "\u2713" : "\u2717";
            pb.title = d.avail ? "SubDL has a subtitle for this film" : "SubDL has no subtitle for this film yet";
            if (d.avail) { st("rgba(54,224,140,.16)", "rgba(54,224,140,.55)", "#5df0a8"); } else { st("rgba(255,110,110,.14)", "rgba(255,110,110,.5)", "#ff9a9a"); }
            return;
        }
        pb.textContent = d.avail + "/" + d.total;
        pb.title = "SubDL has a subtitle for " + d.avail + " of " + d.total + " episodes" + (d.partial ? " (at least; a very long list was cut)" : "") + ". " + (d.seasons || []).map(function (x) { return "S" + x.s + ": " + x.have + "/" + x.n; }).join(", ");
        if (d.total && d.avail >= d.total) { st("rgba(54,224,140,.16)", "rgba(54,224,140,.55)", "#5df0a8"); }
        else if (!d.avail) { st("rgba(255,110,110,.14)", "rgba(255,110,110,.5)", "#ff9a9a"); }
        else { st("rgba(245,183,49,.15)", "rgba(245,183,49,.5)", "#ffd266"); }
    }
    function aqBadge() {
        var pb = el("span", "", "\u2026");
        pb.title = "Checking SubDL...";
        pb.style.cssText = "display:inline-block;min-width:44px;text-align:center;margin-right:8px;padding:2px 9px;border-radius:999px;font-weight:800;font-size:12.5px;vertical-align:1px;border:1px solid rgba(143,134,255,.5);background:rgba(143,134,255,.14);color:#b9b4ff";
        return pb;
    }
    // fills the SubDL badges one title at a time (the server keeps each answer for 12 hours)
    var aqSeq = 0;
    function aqCheckAvail(queue) {
        var my = ++aqSeq, i = 0;
        var paint = function (x, d) { aqPaint(x.pb, x.film, d); };
        function next() {
            if (my !== aqSeq || i >= queue.length) { return; }
            var x = queue[i++];
            fetch("/api/stats?autoq=avail&imdb=" + encodeURIComponent(x.it.imdb), { headers: { "x-admin-key": KEY }, cache: "no-store" })
                .then(function (r) { return r.json().catch(function () { return null; }); })
                .then(function (d) { paint(x, d); }).catch(function () { paint(x, null); })
                .then(next);
        }
        next();
    }
    function loadQueue() {
        if (!KEY) { return; }
        loadSubdl();
        fetch("/api/stats?autoq=get", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var host = $("aqList"); if (!host) { return; }
            host.textContent = "";
            var list = d.list || [];
            var pending = list.filter(function (x) { return x.todo && x.todo.length; });
            $("aqCount").textContent = pending.length + " working / " + list.length + " total";
            ["aqTabW", "aqTabD"].forEach(function (id) { var t = $(id); if (t && !t.__b) { t.__b = 1; t.addEventListener("click", function () { aqTab = id === "aqTabW" ? "w" : "d"; loadQueue(); }); } });
            $("aqLast").textContent = d.meta && d.meta.lastRefill ? "Last refill: " + new Date(d.meta.lastRefill).toLocaleDateString() + "." : "Not filled yet: the first run fills it.";
            if (!list.length) { host.appendChild(el("div", "muted", "Empty. The next runner start fills it.")); return; }
            var firstPending = pending[0];
            var skippedAll = list.reduce(function (a, x) { return a + (x.skipped || 0); }, 0);
            if (skippedAll) {
                var rb = el("button", "btn", "Retry the " + skippedAll + " skipped episodes now");
                rb.type = "button";
                rb.addEventListener("click", function () {
                    rb.disabled = true;
                    fetch("/api/stats?autoq=unskip", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: "{}" })
                        .then(function () { loadQueue(); }).catch(function () { rb.disabled = false; });
                });
                host.appendChild(rb);
            }
            var isDone = function (x) { return x.total > 0 && x.done >= x.total; };
            var doneList = list.filter(isDone), workList = list.filter(function (x) { return !isDone(x); });
            var tw = $("aqTabW"), td = $("aqTabD");
            if (tw) { tw.textContent = "Working (" + workList.length + ")"; tw.className = aqTab === "w" ? "btn" : "btn ghost"; }
            if (td) { td.textContent = "Done (" + doneList.length + ")"; td.className = aqTab === "d" ? "btn" : "btn ghost"; }
            var kindOf = function (x) { return x.type === "movie" ? "f" : "s"; };
            [["aqKA", "a", "All", null], ["aqKS", "s", "Series", "s"], ["aqKF", "f", "Films", "f"]].forEach(function (k) {
                var b = $(k[0]); if (!b) { return; }
                var n = k[3] ? (aqTab === "d" ? doneList : workList).filter(function (x) { return kindOf(x) === k[3]; }).length : (aqTab === "d" ? doneList : workList).length;
                b.textContent = k[2] + " (" + n + ")"; b.className = aqKind === k[1] ? "btn" : "btn ghost";
                if (!b.__b) { b.__b = 1; b.addEventListener("click", function () { aqKind = k[1]; loadQueue(); }); }
            });
            var shown = (aqTab === "d" ? doneList : workList).filter(function (x) { return aqKind === "a" || kindOf(x) === aqKind; });
            if (aqTab === "d" && doneList.length) {
                var ra = el("button", "btn", "Remove all " + doneList.length + " done");
                ra.type = "button"; ra.style.marginBottom = "6px";
                ra.addEventListener("click", function () {
                    if (!window.confirm("Remove all finished series / films from the list? Their Sinhala subtitles and pages stay.")) { return; }
                    ra.disabled = true;
                    fetch("/api/stats?autoq=dropdone", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: "{}" })
                        .then(function () { loadQueue(); }).catch(function () { ra.disabled = false; });
                });
                host.appendChild(ra);
            }
            if (!shown.length) { host.appendChild(el("div", "muted", aqTab === "d" ? "Nothing finished yet." : "Nothing waiting. The next runner start fills it.")); }
            var AQ_SHOW = 5, aqMore = [], aqAvailQ = [];
            shown.forEach(function (it, i) {
                var row = el("div", "row", "");
                row.style.cssText = "justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap";
                row.setAttribute("data-imdb", it.imdb);
                if (i >= AQ_SHOW) { row.style.display = "none"; aqMore.push(row); }
                if (aqTab === "w" && aqKind === "a") {            // drag handle (only in the full list: moving inside a filtered view would give a wrong order): move the item up or down (mouse or finger)
                    var hd = el("span", "", "\u2630");
                    hd.title = "Drag up or down to change the order";
                    hd.style.cssText = "cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;padding:6px 8px;font-size:18px;line-height:1;opacity:.75;flex:none";
                    hd.addEventListener("pointerdown", function (ev) { aqDrag(ev, hd, row, host); });
                    row.appendChild(hd);
                }
                var state = aqTab === "d" ? "done" : (it === firstPending ? "NOW" : (it.todo && it.todo.length ? "waiting" : "no subtitle yet"));
                var film = it.type === "movie";
                var txt = el("div", "", "");
                // badge in front of the title = what SubDL has (checked live, any language we can translate): a tick for a film,
                // episodes with a subtitle / episodes aired for a series. The translated count is in the line below.
                var pb = aqBadge();
                aqAvailQ.push({ it: it, pb: pb, film: film });
                txt.appendChild(pb);
                txt.appendChild(el("b", "", (i + 1) + ". " + it.title + (it.year ? " (" + it.year + ")" : "") + " "));
                txt.appendChild(el("span", "tag", film ? "Film" : "Series"));
                txt.appendChild(document.createTextNode(" "));
                txt.appendChild(el("span", "tag", state));
                txt.appendChild(el("div", "muted", (film ? (it.done ? "translated" : "not translated yet") : it.done + " of " + it.total + " episodes translated by us") + (it.skipped ? " · " + it.skipped + " tried, no subtitle found" : "") + " · from " + (it.src || "?")));
                txt.style.flex = "1 1 160px";
                row.appendChild(txt);
                if (aqTab === "w") {
                    var rb = el("button", "btn", "Run");
                    rb.type = "button"; rb.title = "Translate only this one now";
                    rb.addEventListener("click", function () {
                        if (!window.confirm("Translate only \u201c" + it.title + "\u201d now?")) { return; }
                        rb.disabled = true; rb.textContent = "Starting...";
                        fetch("/api/stats?cron=runner&act=startone&imdb=" + encodeURIComponent(it.imdb), { method: "POST", headers: { "x-admin-key": KEY }, cache: "no-store" })
                            .then(function (r) { return r.json().catch(function () { return {}; }); })
                            .then(function (d) {
                                rb.textContent = d.ok ? "Started \u2713" : (d.error || "Failed");
                                if (d.ok) { runnerStatus(); }
                                setTimeout(function () { rb.disabled = false; rb.textContent = "Run"; }, d.ok ? 4000 : 3500);
                            }).catch(function () { rb.textContent = "Failed"; setTimeout(function () { rb.disabled = false; rb.textContent = "Run"; }, 3000); });
                    });
                    row.appendChild(rb);
                }
                var b = el("button", "btn ghost", "Remove");
                b.type = "button";
                b.addEventListener("click", function () {
                    if (!window.confirm("Remove this from the list?")) { return; }
                    b.disabled = true;
                    fetch("/api/stats?autoq=drop", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ imdb: it.imdb }) })
                        .then(function () { loadQueue(); }).catch(function () { b.disabled = false; });
                });
                row.appendChild(b);
                host.appendChild(row);
            });
            aqCheckAvail(aqAvailQ);
            if (aqMore.length) {
                var amb = el("button", "ghost", "See more (" + aqMore.length + ")");
                amb.type = "button"; amb.style.marginTop = "10px";
                var aqOpen = false;
                amb.addEventListener("click", function () {
                    aqOpen = !aqOpen;
                    aqMore.forEach(function (r) { r.style.display = aqOpen ? "" : "none"; });
                    amb.textContent = aqOpen ? "Show less" : "See more (" + aqMore.length + ")";
                });
                host.appendChild(amb);
            }
        }).catch(function () { var h = $("aqList"); if (h) { h.textContent = "Could not load."; } });
    }
    // ---- translations suggested by visitors: approve = it becomes a Ready entry + its own page ----
    (function () {
        var b = $("spFind"); if (!b) { return; }
        b.addEventListener("click", function () {
            b.disabled = true; $("spFindOut").textContent = "Looking through the visitors' saved translations... (up to 40 seconds)";
            fetch("/api/stats?ready=recover", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: "{}" })
                .then(function (r) { return r.json(); }).then(function (d) {
                    $("spFindOut").textContent = d.error ? d.error : ("Checked " + d.looked + ". Added " + d.added + " to the list" + (d.names && d.names.length ? " (" + d.names.join(", ") + ")" : "") + ". Already there: " + d.exists + ". Not sure about the name: " + d.unsure + ".");
                    loadSuggested();
                }).catch(function () { $("spFindOut").textContent = "Could not finish. Press again."; }).then(function () { b.disabled = false; });
        });
    })();
    // Approve all / Reject all (one by one, so a failure stops at that item and nothing is half-done)
    (function () {
        var ba = $("spApproveAll"), br = $("spRejectAll"), out = $("spBulkOut");
        if (!ba || !br) { return; }
        function setBusy(on) { ba.disabled = br.disabled = on; }
        function pdel(id) { return fetch("/api/stats?ready=pdel", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ id: id }) }); }
        function approveOne(it) {
            return fetch("/api/stats?ready=pending&id=" + it.id, { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (full) {
                if (!full || !full.srt) { throw new Error((full && full.error) || "Could not read it"); }
                return fetch("/api/stats?ready=put", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" },
                    body: JSON.stringify({ imdb: full.imdb, title: full.title, year: full.year, poster: full.poster, type: full.type, season: full.s, episode: full.e, srt: full.srt, filename: full.filename }) });
            }).then(function (r) { if (!r.ok) { throw new Error("Could not add it (" + r.status + ")"); } return pdel(it.id); });
        }
        function run(list, fn, verb) {
            setBusy(true);
            var i = 0, ok = 0;
            (function next() {
                if (i >= list.length) { out.textContent = verb + " " + ok + " of " + list.length + "."; setBusy(false); loadSuggested(); loadReady(); return; }
                out.textContent = verb + "... " + (i + 1) + " / " + list.length;
                var it = list[i++];
                fn(it).then(function () { ok++; next(); }).catch(function (e) {
                    out.textContent = "Stopped at " + (it.title || it.id) + ": " + (e && e.message ? e.message : "failed") + ". " + ok + " done.";
                    setBusy(false); loadSuggested(); loadReady();
                });
            })();
        }
        ba.addEventListener("click", function () {
            var items = (window.__spItems || []).filter(function (x) { return !x.unsorted; });      // the ones that still need a category are approved one by one
            if (!items.length) { out.textContent = "Nothing waiting that can be approved in bulk."; return; }
            var unsure = items.filter(function (x) { return x.maybe; });
            if (!window.confirm("Approve all " + items.length + " suggested translations? Each one gets its own film / TV page.")) { return; }
            if (unsure.length && !window.confirm(unsure.length + " of them are NOT SURE (the name did not match exactly).\n\nOK = approve those too\nCancel = approve only the sure ones and leave the " + unsure.length + " for you to check")) {
                items = items.filter(function (x) { return !x.maybe; });
            }
            if (!items.length) { out.textContent = "Nothing to approve."; return; }
            run(items, approveOne, "Approved");
        });
        br.addEventListener("click", function () {
            var items = (window.__spItems || []).slice();
            if (!items.length) { out.textContent = "Nothing waiting."; return; }
            if (!window.confirm("Reject (delete) all " + items.length + " suggested translations? This cannot be undone.")) { return; }
            run(items, function (it) { return pdel(it.id).then(function (r) { if (!r.ok) { throw new Error("Failed (" + r.status + ")"); } }); }, "Rejected");
        });
    })();
    function loadSuggested() {
        var host = $("spList"); if (!host) { return; }
        fetch("/api/stats?ready=pending", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var items = (d && d.items) || [];
            window.__spItems = items;
            host.textContent = "";
            var cnt = $("spCount"); if (cnt) { cnt.textContent = items.length ? String(items.length) : ""; }
            spN = items.length; badge();
            if (!items.length) { host.appendChild(el("p", "muted", "Nothing waiting.")); return; }
            items.forEach(function (it) {
                var row = el("div", "", ""); row.style.cssText = "padding:10px 0;border-top:1px solid var(--line)";
                row.appendChild(el("div", "", "").appendChild(el("b", "", it.title + (it.year ? " (" + it.year + ")" : "") + (it.type === "tv" ? "  S" + it.s + "E" + it.e : ""))).parentNode);
                row.appendChild(el("div", "muted", (it.unsorted ? "no title yet" : it.imdb) + " \u00B7 " + it.lines + " lines \u00B7 by " + it.by + (it.maybe ? " \u00B7 NOT SURE: " + (it.filename || "") : "")));
                if (it.sample) { row.appendChild(el("div", "muted", it.sample)); }
                var chosen = null;
                if (it.unsorted) {
                    // the site could not tell which film this is: pick the category (Movies / TV series) and the title here
                    var tvSel = it.type === "tv";
                    var box = el("div", "", ""); box.style.cssText = "margin-top:8px;display:flex;flex-direction:column;gap:8px";
                    box.appendChild(el("div", "muted", "Needs a category: " + (it.filename || it.title)));
                    var tabs = el("div", "row", ""); tabs.style.cssText = "gap:8px";
                    var tM = el("button", "ghost", "Movies"), tT = el("button", "ghost", "TV series"); tM.type = tT.type = "button";
                    tabs.appendChild(tM); tabs.appendChild(tT); box.appendChild(tabs);
                    var qrow = el("div", "row", ""); qrow.style.cssText = "gap:8px";
                    var qi = el("input"); qi.type = "search"; qi.value = it.title; qi.style.cssText = "flex:1;min-width:0;padding:9px 11px;border-radius:10px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit";
                    var go = el("button", "ghost", "Search"); go.type = "button"; qrow.appendChild(qi); qrow.appendChild(go); box.appendChild(qrow);
                    var seRow = el("div", "row", ""); seRow.style.cssText = "gap:8px";
                    var si = el("input"); si.type = "number"; si.placeholder = "Season"; si.value = it.s || ""; var ei = el("input"); ei.type = "number"; ei.placeholder = "Episode"; ei.value = it.e || "";
                    [si, ei].forEach(function (i) { i.style.cssText = "width:110px;padding:9px 11px;border-radius:10px;border:1px solid var(--line);background:transparent;color:inherit;font:inherit"; seRow.appendChild(i); });
                    box.appendChild(seRow);
                    var res = el("div", "", ""); box.appendChild(res);
                    var picked = el("div", "muted", "Nothing chosen yet."); box.appendChild(picked);
                    function paintTabs() { tM.className = tvSel ? "ghost" : "btn"; tT.className = tvSel ? "btn" : "ghost"; seRow.style.display = tvSel ? "" : "none"; }
                    tM.addEventListener("click", function () { tvSel = false; chosen = null; picked.textContent = "Nothing chosen yet."; paintTabs(); doSearch(); });
                    tT.addEventListener("click", function () { tvSel = true; chosen = null; picked.textContent = "Nothing chosen yet."; paintTabs(); doSearch(); });
                    function doSearch() {
                        var qv = qi.value.trim(); if (qv.length < 2) { return; }
                        res.textContent = "Searching...";
                        fetch("/api/search?query=" + encodeURIComponent(qv)).then(function (r) { return r.json(); }).then(function (d) {
                            res.textContent = "";
                            var rs = ((d && d.results) || []).filter(function (x) { return (x.type === "series") === tvSel; }).slice(0, 6);
                            if (!rs.length) { res.appendChild(el("div", "muted", "Nothing found in " + (tvSel ? "TV series" : "Movies") + ". Try another name.")); return; }
                            rs.forEach(function (x) {
                                var b = el("button", "ghost", x.title + (x.year ? " (" + x.year + ")" : "")); b.type = "button"; b.style.cssText = "display:block;width:100%;text-align:left;margin-top:4px";
                                b.addEventListener("click", function () { chosen = x; picked.textContent = "Chosen: " + x.title + (x.year ? " (" + x.year + ")" : ""); });
                                res.appendChild(b);
                            });
                        }).catch(function () { res.textContent = "Could not search."; });
                    }
                    go.addEventListener("click", doSearch);
                    qi.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); doSearch(); } });
                    paintTabs(); doSearch();
                    row.appendChild(box);
                    it.__pick = function () { return chosen ? { imdb: chosen.imdbID, title: chosen.title, year: chosen.year, poster: chosen.poster, type: tvSel ? "tv" : "movie", season: tvSel ? Number(si.value) : 0, episode: tvSel ? Number(ei.value) : 0 } : null; };
                }
                var act = el("div", "row", ""); act.style.cssText = "gap:8px;margin-top:8px";
                var ok = el("button", "btn", "Approve"), no = el("button", "ghost", "Reject");
                ok.type = "button"; no.type = "button";
                no.addEventListener("click", function () {
                    ok.disabled = no.disabled = true;
                    fetch("/api/stats?ready=pdel", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) }).then(loadSuggested);
                });
                ok.addEventListener("click", function () {
                    var pk = it.unsorted && it.__pick ? it.__pick() : null;
                    if (it.unsorted && !pk) { window.alert("Pick the film or series first (search, then tap the right title)."); return; }
                    if (pk && pk.type === "tv" && !(pk.season && pk.episode)) { window.alert("Enter the season and episode number."); return; }
                    ok.disabled = no.disabled = true; ok.textContent = "Working...";
                    fetch("/api/stats?ready=pending&id=" + it.id, { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); }).then(function (full) {
                        if (!full || !full.srt) { throw new Error((full && full.error) || "Could not read it"); }
                        var body = pk ? { imdb: pk.imdb, title: pk.title, year: pk.year, poster: pk.poster, type: pk.type, season: pk.season, episode: pk.episode, srt: full.srt, filename: full.filename }
                            : { imdb: full.imdb, title: full.title, year: full.year, poster: full.poster, type: full.type, season: full.s, episode: full.e, srt: full.srt, filename: full.filename };
                        return fetch("/api/stats?ready=put", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) });
                    }).then(function (r) { if (!r.ok) { throw new Error("Could not add it (" + r.status + ")"); } return fetch("/api/stats?ready=pdel", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) }); })
                        .then(function () { loadSuggested(); loadReady(); })
                        .catch(function (e) { ok.disabled = no.disabled = false; ok.textContent = "Approve"; window.alert(e.message); });
                });
                act.appendChild(ok); act.appendChild(no); row.appendChild(act); host.appendChild(row);
            });
        }).catch(function () { /* ignore */ });
    }

    function loadReady() {
        fetch("/api/stats?ready=list", { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            var host = $("rdList"); if (!host) { return; }
            host.textContent = "";
            var items = d.items || [];
            $("rdCount").textContent = items.reduce(function (a, i) { return a + i.eps.length; }, 0) + " files";
            if (!items.length) { host.appendChild(el("div", "muted", "Nothing yet. The runner adds titles after its first run.")); return; }
            function del(body, btn) {
                if (!window.confirm("Remove from the Ready list?")) { return; }
                btn.disabled = true;
                fetch("/api/stats?ready=del", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify(body) })
                    .then(function (r) { if (!r.ok) { throw new Error("Failed"); } loadReady(); }).catch(function (e) { btn.disabled = false; window.alert(e.message); });
            }
            var SHOW = 5, more = [];
            items.forEach(function (it, ix) {
                var row = el("div", "row", "");
                row.style.cssText = "justify-content:space-between;gap:10px;padding:8px 0;border-top:1px solid var(--line);flex-wrap:wrap";
                if (ix >= SHOW) { row.style.display = "none"; more.push(row); }
                var eps = it.type === "tv" ? it.eps.map(function (e) { return "S" + e.s + "E" + e.e; }).join(", ") : "Film";
                var txt = el("div", "", "");
                txt.appendChild(el("b", "", it.t + (it.y ? " (" + it.y + ")" : "")));
                txt.appendChild(el("div", "muted", eps));
                row.appendChild(txt);
                var b = el("button", "ghost", "Remove all");
                b.type = "button";
                b.addEventListener("click", function () { del({ imdb: it.id }, b); });
                row.appendChild(b);
                host.appendChild(row);
            });
            if (more.length) {
                var mb = el("button", "ghost", "See more (" + more.length + ")");
                mb.type = "button"; mb.style.marginTop = "10px";
                var open = false;
                mb.addEventListener("click", function () {
                    open = !open;
                    more.forEach(function (r) { r.style.display = open ? "" : "none"; });
                    mb.textContent = open ? "Show less" : "See more (" + more.length + ")";
                });
                host.appendChild(mb);
            }
        }).catch(function () { /* ignore */ });
    }

    // ---- Ready subs tab: search every ready film / episode, download or replace its subtitle ----
    var rsItems = null, rsPick = null;
    function rsRender() {
        var host = $("rsList"); if (!host || !rsItems) { return; }
        var qs = ($("rsQ").value || "").trim().toLowerCase(), kind = $("rsKind").value;
        var list = rsItems.filter(function (it) {
            if (kind && it.type !== kind && !(kind === "movie" && it.type !== "tv")) { return false; }
            return !qs || (it.t + " " + (it.y || "") + " " + it.id).toLowerCase().indexOf(qs) >= 0;
        });
        host.textContent = "";
        $("rsCount").textContent = list.length + " of " + rsItems.length + " titles";
        if (!list.length) { host.appendChild(el("div", "muted", "No title matches.")); return; }
        var LIM = 40;
        list.slice(0, LIM).forEach(function (it) {
            var box = el("div", "", ""); box.style.cssText = "border-top:1px solid var(--line);padding:8px 0";
            var head = el("div", "row", ""); head.style.cssText = "justify-content:space-between;gap:10px;flex-wrap:wrap;cursor:pointer";
            var t = el("div", "", "");
            t.appendChild(el("b", "", it.t + (it.y ? " (" + it.y + ")" : "")));
            t.appendChild(el("div", "muted", it.type === "tv" ? it.eps.length + " episode" + (it.eps.length === 1 ? "" : "s") : "Film"));
            head.appendChild(t);
            var arrow = el("span", "muted", it.eps.length === 1 && it.type !== "tv" ? "" : "Open");
            var side = el("div", "row", ""); side.style.gap = "10px"; side.appendChild(arrow);
            var rm = el("button", "ghost", it.type === "tv" ? "Delete series" : "Delete film"); rm.type = "button";
            rm.addEventListener("click", function (ev) {
                ev.stopPropagation();
                var what = it.type === "tv" ? "the whole series page and all " + it.eps.length + " episode subtitle" + (it.eps.length === 1 ? "" : "s") : "the film page and its subtitle";
                if (!window.confirm("Delete " + it.t + (it.y ? " (" + it.y + ")" : "") + "?\n\nThis removes " + what + " from the site. It cannot be undone.")) { return; }
                rm.disabled = true; rm.textContent = "Deleting...";
                fetch("/api/stats?ready=del", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ imdb: it.id }) })
                    .then(function (r) { if (!r.ok) { throw new Error("Failed (" + r.status + ")"); } rsItems = rsItems.filter(function (x) { return x.id !== it.id; }); rsRender(); })
                    .catch(function (e) { rm.disabled = false; rm.textContent = it.type === "tv" ? "Delete series" : "Delete film"; window.alert(e.message); });
            });
            side.appendChild(rm); head.appendChild(side);
            box.appendChild(head);
            var body = el("div", "", ""); body.style.cssText = "margin-top:8px"; body.hidden = true; box.appendChild(body);
            function fill() {
                body.textContent = "";
                it.eps.forEach(function (ep) {
                    var r = el("div", "row", ""); r.style.cssText = "justify-content:space-between;gap:8px;padding:6px 0;flex-wrap:wrap";
                    var lab = el("div", "", ""); lab.appendChild(el("span", "", it.type === "tv" ? "S" + ep.s + "E" + ep.e : "Subtitle"));
                    lab.appendChild(el("span", "muted", "  " + (ep.n || 0) + " lines"));
                    r.appendChild(lab);
                    var btns = el("div", "row", ""); btns.style.gap = "6px";
                    var dl = el("button", "ghost", "Download"); dl.type = "button";
                    var rp = el("button", "", "Replace"); rp.type = "button";
                    var msg = el("span", "muted", ep.__ok ? " ✓ Replaced" : "");
                    dl.addEventListener("click", function () {
                        dl.disabled = true;
                        fetch("/api/stats?ready=aget&id=" + it.id + "&s=" + (ep.s || 0) + "&e=" + (ep.e || 0), { headers: { "x-admin-key": KEY }, cache: "no-store" })
                            .then(function (x) { return x.json(); }).then(function (d) {
                                if (!d || !d.srt) { throw new Error((d && d.error) || "Could not read it"); }
                                var a = document.createElement("a");
                                a.href = URL.createObjectURL(new Blob(["﻿" + d.srt], { type: "application/x-subrip" }));
                                a.download = d.filename || "subtitle.srt"; document.body.appendChild(a); a.click(); a.remove();
                            }).catch(function (e) { window.alert(e.message); }).then(function () { dl.disabled = false; });
                    });
                    rp.addEventListener("click", function () { rsPick = { it: it, ep: ep, btn: rp, msg: msg, redraw: fill }; var f = $("rsFile"); f.value = ""; f.click(); });
                    btns.appendChild(dl); btns.appendChild(rp); btns.appendChild(msg); r.appendChild(btns); body.appendChild(r);
                });
            }
            fill();
            head.addEventListener("click", function () { body.hidden = !body.hidden; arrow.textContent = body.hidden ? "Open" : "Close"; });
            if (list.length === 1 || (it.type !== "tv" && qs)) { body.hidden = false; arrow.textContent = "Close"; }
            host.appendChild(box);
        });
        if (list.length > LIM) { host.appendChild(el("div", "muted", "Showing the first " + LIM + ". Type more of the name to narrow it down.")); }
    }
    function loadRsubs() {
        fetch("/api/stats?ready=list&_=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (d) {
            rsItems = (d.items || []).slice().sort(function (a, b) { return String(a.t).localeCompare(String(b.t)); });
            rsRender();
        }).catch(function () { var h = $("rsList"); if (h) { h.textContent = "Could not load the list."; } });
    }
    (function () {
        var q = $("rsQ"), k = $("rsKind"), f = $("rsFile"); if (!q || !k || !f) { return; }
        var tm = 0;
        q.addEventListener("input", function () { clearTimeout(tm); tm = setTimeout(rsRender, 150); });
        k.addEventListener("change", rsRender);
        f.addEventListener("change", function () {
            var pk = rsPick, file = f.files && f.files[0]; if (!pk || !file) { return; }
            if (file.size > 650000) { window.alert("That file is too big for a subtitle."); return; }
            var label = pk.it.t + (pk.it.type === "tv" ? " S" + pk.ep.s + "E" + pk.ep.e : "");
            file.text().then(function (txt) {
                if (txt.indexOf("-->") < 0) { throw new Error("That does not look like an .srt file."); }
                var cues = (txt.match(/-->/g) || []).length;
                if (!window.confirm("Replace the subtitle of " + label + " with " + file.name + " (" + cues + " lines)?")) { return null; }
                pk.btn.disabled = true; pk.msg.textContent = " Replacing...";
                return fetch("/api/stats?ready=replace", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" },
                    body: JSON.stringify({ imdb: pk.it.id, season: pk.ep.s || 0, episode: pk.ep.e || 0, srt: txt }) })
                    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok || !d.ok) { throw new Error(d.error || "Failed (" + r.status + ")"); } return d; }); })
                    .then(function (d) { pk.ep.n = d.n; pk.ep.__ok = 1; pk.redraw(); });
            }).catch(function (e) { pk.btn.disabled = false; pk.msg.textContent = ""; window.alert(e.message); });
        });
    })();

    function loadLogs() {
        if (!KEY) { return; }
        fetch("/api/stats?logs=1", { headers: { "x-admin-key": KEY }, cache: "no-store" })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                var rows = $("logRows"); rows.textContent = "";
                var ev = (d.events || []).filter(function (e) { return logFilter === "all" || e.lvl === logFilter; });
                $("logEmpty").hidden = ev.length > 0;
                ev.forEach(function (e) {
                    var tr = el("tr", "lg-" + (e.lvl || "info"));
                    var t = new Date(e.t);
                    [t.toLocaleTimeString() + " " + t.toLocaleDateString(undefined, { day: "numeric", month: "short" }), e.type || "", e.u || "", e.job || "", e.msg || ""].forEach(function (v) { tr.appendChild(el("td", "", v)); });
                    rows.appendChild(tr);
                });
                $("logSub").textContent = "Updated " + new Date().toLocaleTimeString();
            })
            .catch(function () { $("logSub").textContent = "Could not load."; });
    }
    Array.prototype.forEach.call(document.querySelectorAll(".lgf"), function (b) {
        b.addEventListener("click", function () {
            logFilter = b.getAttribute("data-f");
            Array.prototype.forEach.call(document.querySelectorAll(".lgf"), function (x) { x.classList.toggle("on", x === b); });
            loadLogs();
        });
    });
    setInterval(function () {
        var pane = document.querySelector('.tabpane[data-tab="logs"]');
        if (pane && !pane.hidden && !document.hidden) { loadLogs(); }
    }, 10000);

    function show(on) {
        $("links").hidden = !on;
        $("login").hidden = on;
        $("panel").hidden = !on;
        $("tools").hidden = !on;
    }

    function load() {
        $("err").textContent = "";
        return fetch("/api/stats?admin=1", { headers: { "x-admin-key": KEY }, cache: "no-store" })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, d: d }; }); })
            .then(function (res) {
                if (res.status === 401 || res.status === 503 || res.status === 429) {
                    show(false);
                    $("err").textContent = res.d.error || "Not allowed";
                    try { sessionStorage.removeItem(KEYNAME); } catch (e) { /* ignore */ }
                    return;
                }
                if (!res.ok || !res.d.enabled) {
                    show(false);
                    $("err").textContent = res.d && res.d.enabled === false
                        ? "The database (Upstash Redis) is not connected" + (res.d.error ? " (" + res.d.error + ")" : "") + "."
                        : "Could not load. Try again.";
                    return;
                }
                try { sessionStorage.setItem(KEYNAME, KEY); } catch (e) { /* ignore */ }
                show(true);
                $("sub").textContent = "Updated " + new Date().toLocaleTimeString();
                render(res.d);
                loadSubDl(); fetch("/api/stats?downloads=1", { cache: "no-store" }).then(function (r) { return r.json(); }).then(renderDownloads).catch(function () { renderDownloads(null); });
            })
            .catch(function () { $("err").textContent = "Network problem. Try again."; });
    }

    $("login").addEventListener("submit", function (e) {
        e.preventDefault();
        KEY = $("key").value.trim();
        $("key").value = "";
        if (KEY) { load(); }
    });
    $("refresh").addEventListener("click", load);
    $("runCheck").addEventListener("click", runCheck);
    $("logout").addEventListener("click", function () {
        KEY = ""; DATA = null;
        try { sessionStorage.removeItem(KEYNAME); } catch (e) { /* ignore */ }
        show(false);
        $("sub").textContent = "Locked.";
    });
    $("plSave").addEventListener("click", function () {
        postAction({ action: "planConfig", config: { price: $("plPrice").value, holder: $("plHolder").value, bankName: $("plBankName").value, branch: $("plBranch").value, account: $("plAcc").value, cryptoNets: [0, 1, 2, 3].map(function (i) { return { net: $("plCN" + i).value, addr: $("plCA" + i).value, amount: $("plCM" + i).value }; }), cryptoNote: $("plCNote").value, bank: $("plBank").value, enabled: $("plOn").checked } })
            .then(function () { window.alert("Saved."); }).catch(function (e) { window.alert(e.message); });
    });
    $("anSend").addEventListener("click", function () {
        var pf = [];
        if ($("anAnd").checked) { pf.push("android"); }
        if ($("anWin").checked) { pf.push("windows"); }
        if ($("anWeb").checked) { pf.push("web"); }
        if (!pf.length) { $("anMsg").textContent = "Tick at least one place to show it."; return; }
        if (!window.confirm("Send this announcement to everybody you ticked?")) { return; }
        postAction({ action: "announce", announcement: {
            enabled: true, id: $("anId").value.trim(), title: $("anTitle").value, body: $("anBody").value,
            image: $("anImg").value.trim(), url: $("anUrl").value.trim(), openLabel: $("anOpen").value, laterLabel: $("anLater").value,
            platforms: pf, expires: $("anExp").value
        } }).then(function () { $("anMsg").textContent = "Sent. The website shows it within a few minutes; apps within about 15 minutes (Android) / 6 hours (Windows)."; annFilled = false; load(); })
            .catch(function (e) { $("anMsg").textContent = e.message; window.alert(e.message); });
    });
    $("anStop").addEventListener("click", function () {
        postAction({ action: "announceStop" }).then(function () { $("anMsg").textContent = "Stopped."; annFilled = false; load(); })
            .catch(function (e) { window.alert(e.message); });
    });
    $("find").addEventListener("input", function () { if (DATA) { renderUsers(); } });
    $("csv").addEventListener("click", function () {
        if (!DATA) { return; }
        function q(s) { s = String(s == null ? "" : s); if (/^[=+\-@\t\r]/.test(s)) { s = "'" + s; } return '"' + s.replace(/"/g, '""') + '"'; }
        var rows = [["name", "email", "platform", "first_seen", "last_seen", "translated"]].concat(DATA.users.map(function (u) {
            return [u.name, u.email, u.platform, u.first ? new Date(u.first).toISOString() : "", u.last ? new Date(u.last).toISOString() : "", u.translated];
        }));
        var blob = new Blob(["﻿" + rows.map(function (r) { return r.map(q).join(","); }).join("\r\n")], { type: "text/csv;charset=utf-8" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "sinsubz-users.csv";
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    });

    if (KEY) { load(); }

    // ---- browser (web push) notifications ----
    (function () {
        var send = document.getElementById("pnSend"), out = document.getElementById("pnOut"), cnt = document.getElementById("pnCount");
        if (!send) { return; }
        function count() {
            if (!KEY) { return; }
            fetch("/api/stats?push=count", { headers: { "x-admin-key": KEY }, cache: "no-store" }).then(function (r) { return r.json(); })
                .then(function (d) { cnt.textContent = d && d.error ? "" : (d.n + " subscribers" + (d.ready ? "" : " - keys not set")); }).catch(function () { /* ignore */ });
        }
        count();
        send.addEventListener("click", function () {
            var t = document.getElementById("pnTitle").value.trim(), b = document.getElementById("pnBody").value.trim(), u = document.getElementById("pnUrl").value.trim();
            if (!t) { out.textContent = "Write a title first."; return; }
            if (!window.confirm("Send this notification to every subscriber?")) { return; }
            send.disabled = true; out.textContent = "Sending...";
            fetch("/api/stats?push=send", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ title: t, body: b, url: u }) })
                .then(function (r) { return r.json(); })
                .then(function (d) { out.textContent = d.error ? d.error : "Sent to " + d.sent + (d.removed ? ", " + d.removed + " old removed" : "") + (d.failed ? ", " + d.failed + " failed" : "") + "."; count(); })
                .catch(function () { out.textContent = "Could not send."; })
                .then(function () { send.disabled = false; });
        });
    })();

    // ---- Sinhala story intros for every title (2 per call) ----
    (function () {
        var go = document.getElementById("siGo"), out = document.getElementById("siOut"), redo = document.getElementById("siRedo");
        if (!go) { return; }
        var running = false;
        go.addEventListener("click", function () {
            if (running) { return; }
            running = true; go.disabled = true;
            var tot = { made: 0, had: 0, failed: 0 };
            var tries = 0;
            function step(offset) {
                fetch("/api/stats?ready=intros", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ offset: offset, redo: !!(redo && redo.checked) }) })
                    .then(function (r) { return r.json(); })
                    .then(function (d) {
                        if (!d || d.error) { throw new Error((d && d.error) || "failed"); }
                        ["made", "had", "failed"].forEach(function (k) { tot[k] += d[k] || 0; }); if (d.why) { tot.why = d.why; }
                        var txt = tot.made + " made, " + tot.had + " already had one" + (tot.failed ? ", " + tot.failed + " failed (" + (tot.why || "?") + ") - press again later" : "");
                        out.textContent = (d.done ? "Done. " : "Working... " + d.next + "/" + d.total + ". ") + txt + (d.done ? "." : "");
                        tries = 0;
                        if (d.done) { running = false; go.disabled = false; return; }
                        step(d.next);
                    })
                    .catch(function (e) {
                        if (++tries <= 3) { out.textContent = "Slow answer, trying again (" + tries + "/3)..."; setTimeout(function () { step(offset); }, 1500); return; }   // a Vercel time-out comes back as plain text, not JSON
                        out.textContent = "Stopped: " + e.message + ". Press again to continue."; running = false; go.disabled = false;
                    });
            }
            out.textContent = "Starting...";
            step(0);
        });
    })();

    // ---- test the key(s) that write the Sinhala intros ----
    (function () {
        var b = document.getElementById("siPing"), out = document.getElementById("siPingOut");
        if (!b || !out) { return; }
        b.addEventListener("click", function () {
            b.disabled = true; out.textContent = "Testing (up to 12 seconds)...";
            fetch("/api/stats?ready=introping", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: "{}" })
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (!d || d.error) { throw new Error((d && d.error) || "failed"); }
                    var lines = [];
                    if (!d.results.length) { lines.push("No Gemini key is set at all (GEMINI_SUMMARY_KEY or GEMINI_API_KEY)."); }
                    else if (!d.hasSummaryKey) { lines.push("GEMINI_SUMMARY_KEY is not set in Vercel (or the site was not redeployed after adding it), so the last translation key is used."); }
                    d.results.forEach(function (x) {
                        lines.push((x.ok ? "OK    " : "FAIL  ") + x.label + " (" + x.tail + ", " + (x.model || "?") + ") - " + (x.status || "no answer") + ", " + (x.ms || 0) + " ms" + (x.ok ? ': "' + x.sample + '"' : " - " + (x.note || "")));
                    });
                    lines.push("Cloudflare backup writer: " + (d.cloudflare ? "on" : "off"));
                    out.textContent = lines.join("\n");
                })
                .catch(function (e) { out.textContent = "Test failed: " + e.message; })
                .then(function () { b.disabled = false; });
        });
    })();

    // ---- film pages from the library (backfill, a few films per call) ----
    (function () {
        var go = document.getElementById("fpGo"), out = document.getElementById("fpOut");
        if (!go) { return; }
        var running = false;
        go.addEventListener("click", function () {
            if (running) { return; }
            running = true; go.disabled = true;
            var tot = { created: 0, exists: 0, skipped: 0, errors: 0, scanned: 0 };
            function step(cursor) {
                fetch("/api/stats?ready=backfill", { method: "POST", headers: { "x-admin-key": KEY, "Content-Type": "application/json" }, body: JSON.stringify({ cursor: cursor }) })
                    .then(function (r) { return r.json(); })
                    .then(function (d) {
                        if (!d || d.error) { throw new Error((d && d.error) || "failed"); }
                        ["created", "exists", "skipped", "errors", "scanned"].forEach(function (k) { tot[k] += d[k] || 0; });
                        out.textContent = "Working... " + tot.created + " pages made, " + tot.exists + " already there, " + tot.skipped + " skipped" + (tot.errors ? ", " + tot.errors + " errors (press again)" : "");
                        if (d.done) { out.textContent = "Done. " + tot.created + " pages made, " + tot.exists + " already there, " + tot.skipped + " skipped (series or too short)" + (tot.errors ? ", " + tot.errors + " errors (press again)" : "") + "."; running = false; go.disabled = false; return; }
                        step(d.cursor);
                    })
                    .catch(function (e) { out.textContent = "Stopped: " + e.message + ". Press again to continue."; running = false; go.disabled = false; });
            }
            out.textContent = "Starting...";
            step("0");
        });
    })();

    // ---- keep the scroll position + live data ----
    // 1) Lists are cleared and drawn again after a delete / save / refresh. The page gets shorter for a moment and the browser jumps to the top.
    //    We remember where the person scrolled (only real touch / wheel / key / mouse scrolling counts) and put the page back when it grows again.
    (function () {
        var lastInput = 0, lastH = document.documentElement.scrollHeight;
        function touch() { lastInput = Date.now(); }
        ["touchstart", "touchmove", "wheel", "keydown", "mousedown", "pointerdown"].forEach(function (n) { window.addEventListener(n, touch, { passive: true, capture: true }); });
        window.addEventListener("scroll", function () { if (Date.now() - lastInput < 1800) { wantY = window.scrollY; } }, { passive: true });
        function fix() {
            var h = document.documentElement.scrollHeight;
            if (h > lastH && Date.now() - lastInput > 80 && window.scrollY < wantY - 40) {
                window.scrollTo(0, Math.min(wantY, Math.max(0, h - window.innerHeight)));
            }
            lastH = h;
        }
        if (window.ResizeObserver) { new ResizeObserver(fix).observe(document.body); } else { setInterval(fix, 400); }
    })();
    // 2) Live data: the open tab is refreshed every 10 seconds (and when you come back to this tab), so nothing needs a manual refresh.
    //    It is skipped while you are typing in a box, or when the page is hidden, or you are logged out.
    var lastTouch = Date.now();
    ["touchstart", "wheel", "keydown", "mousedown", "pointerdown", "scroll"].forEach(function (n) { window.addEventListener(n, function () { lastTouch = Date.now(); }, { passive: true, capture: true }); });
    function liveTick() {
        // stops after 10 minutes without touching the page, so a forgotten tab does not keep using the database
        if (!KEY || document.hidden || $("panel").hidden || Date.now() - lastTouch > 10 * 60 * 1000) { return; }
        var a = document.activeElement;
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.id !== "find") { return; }
        var pane = document.querySelector(".tabpane:not([hidden])"), name = pane ? pane.getAttribute("data-tab") : "overview";
        try {
            if (name === "overview") { load(); }
            else if (name === "own") { loadTm(); loadLc(); }
            else if (name === "auto") { loadQueue(); loadReady(); runnerStatus(); }
            else if (name === "approve") { loadSuggested(); }
            else if (name === "rsubs") { loadRsubs(); }
            else if (name === "health") { loadSubdl(); }
            else if (name === "ads") { loadAds(); }
        } catch (e) { /* one tab failing must not stop the others */ }
    }
    setInterval(liveTick, 10000);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) { liveTick(); } });
    window.addEventListener("online", liveTick);

})();
