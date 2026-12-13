"use strict";
/* SinSubz - footer.js: ONE footer for every website page (copyright, contact, the 3 icons and the legal links).
 * Replaces a page's own <footer> or adds one at the end. Website only (the apps never load it).
 * Not on: the home page (it has this footer built in), admin, login, the ad frames. */
(function () {
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body) { return; }
    var p = location.pathname.toLowerCase();
    if (!window.__sinsubzSnow && !document.querySelector('script[src^="snow.js"],script[src^="/snow.js"]')) { var sn = document.createElement("script"); sn.src = "/snow.js?v=1"; sn.async = true; document.body.appendChild(sn); }   // December snowfall (website only)
    if (!window.__sinsubzSocialBar && !document.querySelector('script[src^="socialbar.js"],script[src^="/socialbar.js"]')) { var sb = document.createElement("script"); sb.src = "/socialbar.js?v=1"; sb.async = true; document.body.appendChild(sb); }   // Adsterra Social Bar (website only)
    if (/^\/(admin|login|ad-box|google|index)/.test(p) || p === "/" || document.getElementById("homeBg")) { return; }
    if (document.getElementById("szFooter")) { return; }

    var css = document.createElement("style");
    css.textContent = "#szFooter{max-width:980px;margin:36px auto 0;padding:26px 16px 34px;text-align:center;border-top:1px solid rgba(128,128,150,.22);font-size:14px;line-height:1.6;opacity:.95}" +
        "#szFooter p{margin:4px 0}#szFooter a{color:inherit}" +
        "#szFooter .sz-social{display:flex;justify-content:center;gap:14px;margin:10px 0 14px}" +
        "#szFooter .sz-social a{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:50%;background:rgba(128,128,150,.18);opacity:.85;transition:opacity .15s,background .15s}" +
        "#szFooter .sz-social a:hover,#szFooter .sz-social a:focus-visible{opacity:1;background:rgba(139,139,255,.3)}" +
        "#szFooter .sz-links{display:flex;justify-content:center;flex-wrap:wrap;gap:6px 22px;margin:12px 0 0}" +
        "#szFooter .sz-links a{font-weight:600;text-decoration:none;opacity:.8}#szFooter .sz-links a:hover{opacity:1;text-decoration:underline}";
    document.head.appendChild(css);

    var f = document.createElement("footer");
    f.id = "szFooter";
    f.innerHTML = '<p>\u00A9 <span class="cur-year">' + Math.max(2026, new Date().getFullYear()) + '</span> SinSubz. All rights reserved.</p><p>English to Sinhala Subtitle Translator</p>' +
        '<p><a href="mailto:sinsubz.support@gmail.com">sinsubz.support@gmail.com</a></p>' +
        '<div class="sz-social"><a href="https://wa.me/94774789096?text=Hi%20SinSubz" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="WhatsApp"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zM8.6 7.4c-.2 0-.5.1-.7.4-.3.3-1 1-1 2.4s1 2.8 1.2 3c.1.2 2 3.1 4.9 4.3 2.4 1 2.9.8 3.4.7.5 0 1.7-.7 1.9-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.1l-.9 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.4-2.2-1.4-.8-.8-1.4-1.700-1.500-2-.2-.3 0-.4.100-.6l.4-.5.3-.5v-.5l-.9-2.100c-.2-.5-.4-.5-.6-.5z"/></svg></a><a href="https://t.me/sinsubz" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M21.9 4.3 18.7 19.6c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.4-4.9 8.9-8c.4-.3-.1-.5-.6-.2L6.6 13.4 1.9 12c-1-.3-1-1 .2-1.5L20.4 3.4c.9-.3 1.6.2 1.5.9z"/></svg></a><a href="mailto:sinsubz.support@gmail.com" aria-label="Email" title="Email"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1.5 2v.3l7.5 5.2 7.5-5.2V7h-15zm15 2.7-7.1 4.9a.8.8 0 0 1-.9 0L4.5 9.7V17h15V9.7z"/></svg></a></div>' +
        '<div class="sz-links"><a href="/guides.html">Guides</a><a href="/premium.html">Premium</a><a href="/about.html">About</a><a href="/privacy.html">Privacy Policy</a><a href="/terms.html">Terms of Service</a><a href="/copyright.html">Copyright</a><a href="/contact.html">Contact</a></div>';

    // the year comes from the SERVER clock (a wrong date on the visitor's computer must not change it)
    try { fetch('/favicon.svg', { method: 'HEAD', cache: 'no-store' }).then(function (r) { var d = new Date(r.headers.get('date')); if (!isNaN(d)) { var y = String(Math.max(2026, d.getUTCFullYear())); document.querySelectorAll('.cur-year').forEach(function (e) { e.textContent = y; }); } }).catch(function () {}); } catch (e) { /* keep the local year */ }

    // a page's own footer(s) are replaced; otherwise it goes after the main content, before the scripts
    var old = document.querySelectorAll("body footer:not(#szFooter)");
    var placed = false;
    for (var i = 0; i < old.length; i++) {
        if (!placed) { old[i].parentNode.replaceChild(f, old[i]); placed = true; } else { old[i].remove(); }
    }
    if (!placed) {
        var host = document.querySelector("main.legal-container") || document.body;
        host.appendChild(f);
    }
    var tp = document.querySelector(".tp-wrap");
    if (tp && !placed && f.parentNode === document.body) { tp.parentNode.insertBefore(f, tp.nextSibling); }
})();
