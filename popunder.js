/* SinSubz - Adsterra Direct Link (SmartLink) opened in a new tab when a DOWNLOAD button is pressed (translated subtitle, Ready subtitle, Ready episode).
 * Website only: NOT for the apps, Premium members, admin, login, Premium and legal pages. At most once every GAP (5 seconds) per browser.
 * (File name kept as popunder.js so the pages that load it did not need to change.) */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol)) { return; }   // (this file is loaded in <head>: document.body does not exist yet, so it is not checked)
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    var p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca|copyright|contact|advertise)/.test(p) ) { return; }
    var URL = "https://full-measure.org/4/f3b1209acfab91c33635d5f8ab96b2ce";
    var GAP = 5 * 1000, LAST = "sinsubz-pop-last";                 // change GAP to make it rarer (60 * 1000 = once a minute)
    var DL = "#downloadBtn, #downloadAgainBtn, a[download], .tp-opt-a, .rd-dl, .rd-ep";
    function waiting() { try { var t = Number(localStorage.getItem(LAST)) || 0; return t > 0 && Date.now() - t < GAP && Date.now() >= t; } catch (e) { return false; } }
    function fire() {
        if (waiting()) { return; }
        try { localStorage.setItem(LAST, String(Date.now())); } catch (e) { /* no storage */ }
        try { window.open(URL, "_blank", "noopener"); } catch (e) { /* blocked: nothing to do */ }
    }
    function onDl(ev) { var t = ev.target; return t && t.closest && t.closest(DL) && !t.closest(".rd-mg, .rd-mgb"); }
    document.addEventListener("click", function (ev) { if (onDl(ev)) { fire(); } }, true);
    window.__sinsubzPopArm = fire;       // script.js calls this right after a translated subtitle was downloaded
})();
