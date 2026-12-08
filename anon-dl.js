/* SinSubz - Ready subtitle download without sign-in.
   window.__sinsubzGetReady(url) -> Promise<Response>
   1. a signed-in visitor sends the Google token (no daily limit)
   2. everybody else passes a Cloudflare Turnstile check and gets a few free downloads a day per IP
   3. when the free downloads are used up (HTTP 401), Google sign-in is asked for */
(function () {
    "use strict";
    var cfg = null, tsLoad = null;

    function getCfg() {
        if (cfg) { return Promise.resolve(cfg); }
        return fetch("/api/stats?ready=cfg").then(function (r) { return r.json(); }).catch(function () { return {}; }).then(function (c) { cfg = c || {}; return cfg; });
    }
    function loadTs() {
        if (window.turnstile) { return Promise.resolve(); }
        if (tsLoad) { return tsLoad; }
        tsLoad = new Promise(function (ok, bad) {
            var s = document.createElement("script");
            s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
            s.async = true; s.onload = function () { ok(); }; s.onerror = function () { tsLoad = null; bad(new Error("ts")); };
            document.head.appendChild(s);
        });
        return tsLoad;
    }
    function captcha(siteKey) {
        return loadTs().then(function () {
            return new Promise(function (ok, bad) {
                var box = document.createElement("div");
                box.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#12141c;padding:10px;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.5)";
                document.body.appendChild(box);
                function done() { setTimeout(function () { try { window.turnstile.remove(id); } catch (x) { /* gone */ } box.remove(); }, 0); }
                var id = window.turnstile.render(box, {
                    sitekey: siteKey, theme: "dark", appearance: "interaction-only",
                    callback: function (t) { done(); ok(t); },
                    "error-callback": function () { done(); bad(new Error("ts")); },
                    "timeout-callback": function () { done(); bad(new Error("ts")); }
                });
            });
        });
    }
    function tokenNow() {
        return Promise.resolve(window.__sinsubzAuthReady ? window.__sinsubzAuthReady() : null).catch(function () { /* go on */ }).then(function () {
            return window.__sinsubzIdToken ? window.__sinsubzIdToken() : "";
        }).catch(function () { return ""; });
    }

    // Turnstile check for email sign-in / sign-up: resolves true when passed (or when no keys are set up)
    window.__sinsubzHuman = function () {
        return getCfg().then(function (c) {
            if (!c.ts) { return true; }
            return captcha(c.ts).then(function (t) {
                return fetch("/api/stats?ready=tsverify", { headers: { "x-turnstile": t } }).then(function (r) { return r.ok; });
            });
        }).catch(function () { return false; });
    };

    window.__sinsubzGetReady = function (url) {
        return tokenNow().then(function (tk) {
            if (tk) { return fetch(url, { headers: { Authorization: "Bearer " + tk } }); }
            return getCfg().then(function (c) {
                return (c.ts ? captcha(c.ts) : Promise.resolve("")).then(function (t) {
                    return fetch(url, { headers: t ? { "x-turnstile": t } : {} });
                });
            });
        }).then(function (r) {
            if (r.status !== 401) { return r; }
            // free downloads used up: ask for Google sign-in, then try once more with the token
            return Promise.resolve(window.__sinsubzSignIn ? window.__sinsubzSignIn() : null).catch(function () { /* closed */ }).then(tokenNow).then(function (tk) {
                if (!tk) { return r; }
                return fetch(url, { headers: { Authorization: "Bearer " + tk } });
            });
        });
    };
})();
