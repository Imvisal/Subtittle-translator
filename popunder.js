/* SinSubz - Adsterra Popunder (opens one new tab behind the page; Adsterra decides how often). Armed only when a download button is pressed.
 * Website only. NOT loaded on: the apps, Premium members, the AdSense guide pages, admin, login, premium, privacy/terms. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    var p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca)/.test(p) || document.querySelector('[data-ads="on"]')) { return; }
    // The popunder is only armed when the visitor presses a DOWNLOAD button (translated subtitle, Ready subtitle, a Ready episode):
    // nothing is loaded while they search, upload, translate or browse. The script is added on the first download press and then stays for that page view.
    var armed = false;
    var DL = "#downloadBtn, #downloadAgainBtn, a[download], .tp-opt-a, .rd-dl, .rd-ep";
    function load() {
        if (armed) { return; }
        armed = true;
        var s = document.createElement("script");
        s.setAttribute("data-cfasync", "false");
        s.async = true;
        s.src = "https://aarems.org/1/9b4268ef51976d567ff537196aed6256";
        document.body.appendChild(s);
    }
    function arm(ev) {
        var t = ev.target;
        if (armed || !t || !t.closest || !t.closest(DL) || t.closest(".rd-mg, .rd-mgb")) { return; }
        load();
    }
    window.__sinsubzPopArm = load;       // script.js calls this when a translated subtitle has just been downloaded
    document.addEventListener("pointerdown", arm, true);
    document.addEventListener("click", arm, true);
})();
