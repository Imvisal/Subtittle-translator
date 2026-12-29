/* SinSubz - "Follow" a TV series: get a phone/browser notification when a new episode's Sinhala subtitle is ready.
 * Works with the web push that /sw.js already handles. No sign-in needed (the device is the "account"). Website only. */
(function () {
    "use strict";
    if (window.Capacitor || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { return; }
    var D = null;
    try { D = JSON.parse(document.getElementById("tp-data").textContent); } catch (e) { return; }
    if (!D || D.type !== "tv" || !/^[\w-]{3,24}$/.test(String(D.id || ""))) { return; }
    var KEY = "sz-follow";
    function list() { try { var a = JSON.parse(localStorage.getItem(KEY) || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
    function save(a) { try { localStorage.setItem(KEY, JSON.stringify(a.slice(-200))); } catch (e) { /* private mode */ } }
    function b64(s) { var p = "=".repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")), o = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) { o[i] = r.charCodeAt(i); } return o; }
    function post(body) { return fetch("/api/stats?push=follow", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); }); }

    var btn = null, busy = false;
    function paint(msg) {
        if (!btn) { return; }
        var on = list().indexOf(D.id) >= 0;
        btn.textContent = msg || (on ? "\uD83D\uDD14 Following - new episodes" : "\uD83D\uDD14 Follow for new episodes");
        btn.classList.toggle("tp-following", on);
    }
    function getSub() {
        return navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
            return reg.pushManager.getSubscription().then(function (sub) {
                if (sub) { return sub; }
                return fetch("/api/stats?push=key").then(function (r) { return r.json(); }).then(function (k) {
                    if (!k || !k.key) { throw new Error("Notifications are not available right now"); }
                    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(k.key) });
                });
            });
        });
    }
    function toggle() {
        if (busy) { return; }
        busy = true;
        var on = list().indexOf(D.id) >= 0;
        var step = on ? getSub() : Notification.requestPermission().then(function (p) { if (p !== "granted") { throw new Error("Allow notifications to follow this series"); } return getSub(); });
        step.then(function (sub) { return post({ id: D.id, on: !on, sub: sub.toJSON() }); })
            .then(function () {
                var a = list().filter(function (x) { return x !== D.id; }); if (!on) { a.push(D.id); } save(a);
                busy = false; paint();
            })
            .catch(function (e) { busy = false; paint(e && e.message ? e.message : "Could not follow"); setTimeout(function () { paint(); }, 3500); });
    }
    function inject() {
        var box = document.querySelector(".tp-actions");
        if (!box || document.getElementById("tpFollow")) { return !!box; }
        btn = document.createElement("button"); btn.type = "button"; btn.id = "tpFollow"; btn.className = "tp-cta";
        btn.addEventListener("click", toggle); box.appendChild(btn); paint();
        var st = document.createElement("style"); st.textContent = ".tp-cta.tp-following{background:rgba(37,211,102,.18);border-color:rgba(37,211,102,.7);color:#8dffb6}"; document.head.appendChild(st);
        return true;
    }
    var n = 0, t = setInterval(function () { if (inject() || ++n > 40) { clearInterval(t); } }, 250);
})();
