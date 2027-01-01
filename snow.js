"use strict";
/* SinSubz - snow.js: a light, small snowfall for the website (December). Website only, never in the apps.
 * Tiny flakes, few of them, no clicks blocked, stops when the tab is hidden, off for "reduce motion". */
(function () {
    return;            // the snowfall is switched off (no loader references this file any more)
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body || window.__sinsubzSnow) { return; }
    if (/^\/(admin|login|ad-box|google)/i.test(location.pathname)) { return; }
    try { if (window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches) { return; } } catch (e) { /* ignore */ }
    try { if (localStorage.getItem("sinsubz-snow") === "off") { return; } } catch (e) { /* ignore */ }
    var m = new Date().getMonth();          // Dec, Jan only (set window.SINSUBZ_SNOW_ALWAYS = 1 to test)
    if (m !== 11 && m !== 0 && !window.SINSUBZ_SNOW_ALWAYS) { return; }
    window.__sinsubzSnow = 1;
    var cv = document.createElement("canvas");
    cv.setAttribute("aria-hidden", "true");
    cv.style.cssText = "position:fixed;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:2147483000";
    document.body.appendChild(cv);
    var ctx = cv.getContext("2d"), W = 0, H = 0, dpr = Math.min(window.devicePixelRatio || 1, 2), fl = [], run = true, last = 0;
    function size() { W = window.innerWidth; H = window.innerHeight; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }
    function make(top) { return { x: Math.random() * W, y: top ? -4 : Math.random() * H, r: 0.8 + Math.random() * 1.6, v: 18 + Math.random() * 28, s: Math.random() * 6.28, a: 0.35 + Math.random() * 0.45 }; }
    function init() { size(); var n = Math.round(Math.min(70, Math.max(24, W / 22))); fl = []; for (var i = 0; i < n; i++) { fl.push(make(false)); } }
    function tick(t) {
        if (!run) { return; }
        var dt = Math.min(0.05, (t - last) / 1000 || 0.016); last = t;
        ctx.clearRect(0, 0, W, H);
        ctx.fillStyle = "#fff";
        for (var i = 0; i < fl.length; i++) {
            var f = fl[i];
            f.y += f.v * dt; f.s += dt * 0.8; f.x += Math.sin(f.s) * 12 * dt;
            if (f.y > H + 4) { fl[i] = f = make(true); }
            ctx.globalAlpha = f.a; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill();
        }
        requestAnimationFrame(tick);
    }
    document.addEventListener("visibilitychange", function () { run = !document.hidden; if (run) { last = performance.now(); requestAnimationFrame(tick); } });
    var rt; window.addEventListener("resize", function () { clearTimeout(rt); rt = setTimeout(init, 200); });
    init(); requestAnimationFrame(tick);
})();
