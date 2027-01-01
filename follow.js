/* SinSubz - "Follow" a TV series: get a phone/browser notification when a new episode's Sinhala subtitle is ready.
 * Works with the web push that /sw.js already handles. No sign-in needed (the device is the "account"). Website only.
 *  - (The Follow button on TV series pages is switched off.)
 *  - Everywhere: window.szFollowList() opens the "Following" list (used by the account menu). */
(function () {
    "use strict";
    if (window.Capacitor || window.szFollowList) { return; }
    var KEY = "sz-follow", INFO = "sz-follow-info";
    var canPush = ("serviceWorker" in navigator) && ("PushManager" in window) && ("Notification" in window);
    function read(k, d) { try { var v = JSON.parse(localStorage.getItem(k) || ""); return v == null ? d : v; } catch (e) { return d; } }
    function write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
    function list() { var a = read(KEY, []); return Array.isArray(a) ? a : []; }
    function b64(s) { var p = "=".repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")), o = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) { o[i] = r.charCodeAt(i); } return o; }
    function post(body) { return fetch("/api/stats?push=follow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); }); }
    function getSub(create) {
        return navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
            return reg.pushManager.getSubscription().then(function (sub) {
                if (sub || !create) { return sub; }
                return fetch("/api/stats?push=key").then(function (r) { return r.json(); }).then(function (k) {
                    if (!k || !k.key) { throw new Error("Notifications are not available right now"); }
                    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(k.key) });
                });
            });
        });
    }
    function setFollow(d, on) {
        var a = list().filter(function (x) { return x !== d.id; }), info = read(INFO, {});
        if (on) { a.push(d.id); info[d.id] = { t: d.t, p: d.p, u: d.u }; } else { delete info[d.id]; }
        write(KEY, a.slice(-200)); write(INFO, info);
    }

    // ---- the Following list (opened from the account menu) ----
    function css() {
        if (document.getElementById("szFolCss")) { return; }
        var st = document.createElement("style"); st.id = "szFolCss";
        st.textContent = ".szf-b{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(5,6,12,.72);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}" +
            ".szf-c{width:100%;max-width:460px;max-height:82vh;overflow:auto;border-radius:22px;padding:20px 18px;color:#f2f3fa;background:linear-gradient(160deg,#171a2b,#0d0f1a);border:1px solid rgba(150,150,255,.28);box-shadow:0 24px 60px rgba(0,0,0,.55);font-family:inherit}" +
            ".szf-h{display:flex;align-items:center;justify-content:space-between;margin:0 0 4px}.szf-h h3{margin:0;font-size:20px;font-weight:800}" +
            ".szf-x{border:0;background:rgba(255,255,255,.1);color:#fff;width:32px;height:32px;border-radius:50%;font-size:20px;line-height:32px;cursor:pointer;padding:0}" +
            ".szf-s{margin:0 0 12px;font-size:13px;color:#b6b9cf}" +
            ".szf-r{display:flex;align-items:center;gap:12px;padding:10px;border-radius:14px;background:rgba(255,255,255,.05);margin:0 0 8px}" +
            ".szf-r img,.szf-r .szf-ph{flex:none;width:46px;height:68px;border-radius:8px;object-fit:cover;background:#23273d}" +
            ".szf-r a{flex:1;min-width:0;color:#f2f3fa;font-weight:700;font-size:15px;text-decoration:none;line-height:1.3}" +
            ".szf-r button{flex:none;border:1px solid rgba(255,255,255,.25);background:transparent;color:#d7d9ea;border-radius:10px;padding:8px 10px;font-size:13px;font-weight:700;cursor:pointer;font-family:inherit}" +
            ".szf-e{text-align:center;padding:22px 8px;color:#b6b9cf;font-size:14.5px;line-height:1.55}";
        document.head.appendChild(st);
    }
    function openList() {
        css();
        var back = document.createElement("div"); back.className = "szf-b";
        var c = document.createElement("div"); c.className = "szf-c"; c.setAttribute("role", "dialog"); c.setAttribute("aria-modal", "true");
        back.appendChild(c); document.body.appendChild(back);
        function close() { if (back.parentNode) { back.parentNode.removeChild(back); } }
        back.addEventListener("click", function (e) { if (e.target === back) { close(); } });
        function draw() {
            var ids = list(), info = read(INFO, {});
            c.textContent = "";
            var h = document.createElement("div"); h.className = "szf-h";
            var t = document.createElement("h3"); t.textContent = "Following"; h.appendChild(t);
            var x = document.createElement("button"); x.type = "button"; x.className = "szf-x"; x.setAttribute("aria-label", "Close"); x.textContent = "\u00d7"; x.addEventListener("click", close); h.appendChild(x);
            c.appendChild(h);
            var sub = document.createElement("p"); sub.className = "szf-s";
            sub.textContent = ids.length ? "You get a notification here when a new episode's Sinhala subtitle is ready." : ""; c.appendChild(sub);
            if (!ids.length) {
                var e = document.createElement("div"); e.className = "szf-e";
                e.textContent = "You are not following any series yet. Open a TV series and press \"Follow for new episodes\".";
                c.appendChild(e); return;
            }
            ids.slice().reverse().forEach(function (id) {
                var d = info[id] || {};
                var row = document.createElement("div"); row.className = "szf-r";
                if (/^https:\/\//.test(d.p || "")) { var im = document.createElement("img"); im.src = d.p; im.alt = ""; im.loading = "lazy"; row.appendChild(im); }
                else { var ph = document.createElement("span"); ph.className = "szf-ph"; row.appendChild(ph); }
                var a = document.createElement("a"); a.textContent = d.t || id; a.href = /^\/(?!\/)[\w\-./%]*$/.test(d.u || "") ? d.u : "/"; row.appendChild(a);
                var b = document.createElement("button"); b.type = "button"; b.textContent = "Unfollow";
                b.addEventListener("click", function () {
                    b.disabled = true; b.textContent = "...";
                    (canPush ? getSub(false) : Promise.resolve(null)).then(function (sb) { return sb ? post({ id: id, on: false, sub: sb.toJSON() }) : null; })
                        .catch(function () { /* the server copy is cleaned up by itself when the device stops answering */ })
                        .then(function () { setFollow({ id: id }, false); draw(); });
                });
                row.appendChild(b); c.appendChild(row);
            });
        }
        draw();
    }
    window.szFollowList = openList;

    // The "Follow for new episodes" button on TV series pages is switched off (only the Following list in the account menu stays).
    if (true) { return; }
    // ---- the Follow button on a TV series page ----
    var D = null;
    try { D = JSON.parse(document.getElementById("tp-data").textContent); } catch (e) { return; }
    if (!D || D.type !== "tv" || !/^[\w-]{3,24}$/.test(String(D.id || "")) || !canPush) { return; }
    var meta = { id: D.id, t: String(D.title || ""), p: /^https:\/\//.test(D.poster || "") ? D.poster : "", u: location.pathname };
    var btn = null, busy = false;
    function paint(msg) {
        if (!btn) { return; }
        var on = list().indexOf(D.id) >= 0;
        btn.textContent = msg || (on ? "\uD83D\uDD14  Following" : "\uD83D\uDD14  Follow for new episodes");
        btn.classList.toggle("tp-following", on);
    }
    function toggle() {
        if (busy) { return; }
        busy = true;
        var on = list().indexOf(D.id) >= 0;
        var step = on ? getSub(false) : Notification.requestPermission().then(function (p) { if (p !== "granted") { throw new Error("Allow notifications to follow this series"); } return getSub(true); });
        step.then(function (sub) { if (!sub) { return null; } return post({ id: D.id, on: !on, sub: sub.toJSON() }); })
            .then(function () { setFollow(meta, !on); busy = false; paint(); })
            .catch(function (e) { busy = false; paint(e && e.message ? e.message : "Could not follow"); setTimeout(function () { paint(); }, 3500); });
    }
    function inject() {
        var box = document.querySelector(".tp-actions");
        if (!box || document.getElementById("tpFollow")) { return !!box; }
        btn = document.createElement("button"); btn.type = "button"; btn.id = "tpFollow"; btn.className = "tp-cta tp-cta-follow";
        btn.addEventListener("click", toggle); box.appendChild(btn); paint();
        var st = document.createElement("style");
        st.textContent = ".tp-cta-follow{color:#2a1c00;background:linear-gradient(180deg,#ffe08a,#f5b316);box-shadow:0 14px 30px -10px rgba(245,179,22,.7);white-space:nowrap}" +
            ".tp-cta-follow.tp-following{color:#052e17;background:linear-gradient(180deg,#8dffb6,#25d366);box-shadow:0 14px 30px -10px rgba(37,211,102,.6)}";
        document.head.appendChild(st);
        return true;
    }
    var n = 0, t = setInterval(function () { if (inject() || ++n > 40) { clearInterval(t); } }, 250);
})();
