/* SinSubz - Monetag OnClick popunder (opens one new tab behind the page; Monetag decides how often). Armed only when a download button is pressed.
 * Website only, for everyone except Premium members, at most once every 5 seconds per browser (every download press). NOT loaded on: the apps, Premium members, the AdSense guide pages, admin, login, premium, privacy/terms. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    // after one has been armed, the next one waits 5 seconds (this browser, all pages)
    var GAP = 5 * 1000, LAST = "sinsubz-pop-last";
    function waiting() { try { var t = Number(localStorage.getItem(LAST)) || 0; return t > 0 && Date.now() - t < GAP && Date.now() >= t; } catch (e) { return false; } }
    if (waiting()) { return; }
    var p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca)/.test(p) || document.querySelector('[data-ads="on"]')) { return; }
    // The popunder is only armed when the visitor presses a DOWNLOAD button (translated subtitle, Ready subtitle, a Ready episode):
    // nothing is loaded while they search, upload, translate or browse. The script is added on the first download press and then stays for that page view.
    var armed = false, warmed = false;
    var DL = "#downloadBtn, #downloadAgainBtn, a[download], .tp-opt-a, .rd-dl, .rd-ep, .adsp-later";
    var SRC = "https://quge5.com/88/tag.min.js", ZONE = "311206";    // Monetag zone for sinsubs.site (OnClick / Popunder)
    // The ad script has to be running BEFORE the click event of the same press, or the popunder misses it. So the file is only downloaded in advance
    // (preload: it is not run) once the page shows a download button; it starts running only when a download button is pressed.
    function warm() {
        if (warmed || armed) { return; }
        warmed = true;
        try { var l = document.createElement("link"); l.rel = "preload"; l.as = "script"; l.href = SRC; document.head.appendChild(l); } catch (e) { /* optional */ }
    }
    function load() {
        if (armed || waiting()) { return; }
        armed = true;
        try { localStorage.setItem(LAST, String(Date.now())); } catch (e) { /* no storage: only the once-per-page rule */ }
        var s = document.createElement("script");
        s.setAttribute("data-cfasync", "false");
        s.setAttribute("data-zone", ZONE);
        s.async = true;
        s.src = SRC;
        document.body.appendChild(s);
        // short cooldown: after GAP the script is removed and the next download press loads it again (a fresh run = a fresh popunder)
        setTimeout(function () { armed = false; try { s.remove(); } catch (e) { /* ignore */ } }, GAP);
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
    window.__sinsubzPopWarm = warm;      // the ad space close popup warms the ad file before its "Maybe later" button is pressed
    window.__sinsubzPopArm = load;       // script.js calls this when a translated subtitle has just been downloaded
    document.addEventListener("pointerdown", arm, true);
    document.addEventListener("click", arm, true);
})();
