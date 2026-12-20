/* SinSubz - Adsterra Popunder (opens one new tab behind the page; Adsterra decides how often). Armed only when a download button is pressed.
 * Website only, and only for visitors who are NOT signed in. NOT loaded on: the apps, signed-in members, Premium members, the AdSense guide pages, admin, login, premium, privacy/terms. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    function signedIn() { try { return localStorage.getItem("sinsubz-web-signed-in") === "1"; } catch (e) { return false; } }
    if (signedIn()) { return; }
    var p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca)/.test(p) || document.querySelector('[data-ads="on"]')) { return; }
    // The popunder is only armed when the visitor presses a DOWNLOAD button (translated subtitle, Ready subtitle, a Ready episode):
    // nothing is loaded while they search, upload, translate or browse. The script is added on the first download press and then stays for that page view.
    var armed = false, warmed = false;
    var DL = "#downloadBtn, #downloadAgainBtn, a[download], .tp-opt-a, .rd-dl, .rd-ep";
    var SRC = "https://aarems.org/1/9b4268ef51976d567ff537196aed6256";
    // The ad script has to be running BEFORE the click event of the same press, or the popunder misses it. So the file is only downloaded in advance
    // (preload: it is not run) once the page shows a download button; it starts running only when a download button is pressed.
    function warm() {
        if (warmed || armed) { return; }
        warmed = true;
        try { var l = document.createElement("link"); l.rel = "preload"; l.as = "script"; l.href = SRC; document.head.appendChild(l); } catch (e) { /* optional */ }
    }
    function load() {
        if (armed || signedIn()) { return; }
        armed = true;
        var s = document.createElement("script");
        s.setAttribute("data-cfasync", "false");
        s.async = true;
        s.src = SRC;
        document.body.appendChild(s);
    }
    function onDl(ev) {
        var t = ev.target;
        return t && t.closest && t.closest(DL) && !t.closest(".rd-mg, .rd-mgb");
    }
    function arm(ev) { if (!armed && onDl(ev)) { load(); } }
    function near(ev) { if (!warmed && onDl(ev)) { warm(); } }
    window.addEventListener("load", function () { setTimeout(function () { try { if (document.querySelector(DL)) { warm(); } } catch (e) { /* ignore */ } }, 2500); });
    document.addEventListener("pointerover", near, true);
    document.addEventListener("touchstart", near, true);
    window.__sinsubzPopArm = load;       // script.js calls this when a translated subtitle has just been downloaded
    document.addEventListener("pointerdown", arm, true);
    document.addEventListener("click", arm, true);
})();
