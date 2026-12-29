/* SinSubz - Adsterra popunder, added the normal way: the ad tag is put into the page as soon as it starts loading (not on a button press),
 * so it is already running when the visitor clicks. Adsterra decides how often a popunder opens (set the frequency in the Adsterra zone).
 * Website only: NOT for the apps, Premium members, admin, login, Premium and legal pages. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol)) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca|copyright|contact|advertise)/.test(location.pathname.toLowerCase())) { return; }
    var s = document.createElement("script");
    s.setAttribute("data-cfasync", "false");
    s.src = "https://aarems.org/1/9b4268ef51976d567ff537196aed6256";
    (document.head || document.documentElement).appendChild(s);
})();
