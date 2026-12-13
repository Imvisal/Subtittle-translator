/* SinSubz - Adsterra Social Bar (small bar/notification-style ad). Website only.
 * NOT loaded on: the apps, Premium members, the AdSense guide pages, admin, login, premium, privacy/terms/cookie/dmca, ad frames. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body || window.__sinsubzSocialBar) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    var p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca|ad-box|google)/.test(p) || document.querySelector('[data-ads="on"]')) { return; }
    if (window.top !== window.self) { return; }
    window.__sinsubzSocialBar = true;
    var s = document.createElement("script");
    s.setAttribute("data-cfasync", "false");
    s.async = true;
    s.src = "https://bancadeltempoidea.org/14/b93fb8d6c14d786e27872b12d1ed6341";
    document.body.appendChild(s);
})();
