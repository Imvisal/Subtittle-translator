/* "My own Gemini key": a visitor may keep a free Google AI Studio key in THIS browser. It never goes into our database:
   it is sent in a header with each translate request and the server only uses it when the site's own Gemini quota is used up. */
(function () {
    "use strict";
    var LS = "sinsubz_gemini_key", OK = /^AIza[0-9A-Za-z_\-]{30,60}$/;
    function get() { try { var k = localStorage.getItem(LS) || ""; return OK.test(k) ? k : ""; } catch (e) { return ""; } }
    window.__sinsubzGeminiKey = get;
    var host = document.getElementById("pfBox");
    if (!host || !host.parentNode) { return; }
    var box = document.createElement("div");
    box.className = "pf-card";
    box.style.cssText = "margin-top:16px";
    box.innerHTML =
        '<h2 style="margin:0 0 6px;font-size:18px">My own Gemini key <small style="opacity:.65;font-weight:500">(optional)</small></h2>' +
        '<p style="margin:0 0 10px;opacity:.8;font-size:14px;line-height:1.5">When the site\'s free Gemini quota for the day is used up, translating can carry on with <b>your own free key</b> from Google AI Studio. ' +
        'The key stays <b>only in this browser</b> (never saved on our server) and is used only when the site\'s quota is out.</p>' +
        '<p style="margin:0 0 10px;font-size:13.5px"><a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener" style="color:#a5b4fc">Get a free key (Google AI Studio)</a></p>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap"><input id="gkIn" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your key (starts with AIza…)" style="flex:1 1 240px;min-width:0;padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:inherit">' +
        '<button type="button" id="gkSave" class="pm-btn" style="padding:10px 16px;border-radius:12px;cursor:pointer">Save</button>' +
        '<button type="button" id="gkTest" style="padding:10px 16px;border-radius:12px;cursor:pointer;background:transparent;color:inherit;border:1px solid rgba(255,255,255,.25)">Test</button>' +
        '<button type="button" id="gkDel" style="padding:10px 16px;border-radius:12px;cursor:pointer;background:transparent;color:inherit;border:1px solid rgba(255,255,255,.25)">Remove</button></div>' +
        '<p id="gkMsg" style="margin:10px 0 0;font-size:13.5px;min-height:18px"></p>';
    host.parentNode.insertBefore(box, host.nextSibling);
    var inp = box.querySelector("#gkIn"), msg = box.querySelector("#gkMsg");
    function say(t, bad) { msg.textContent = t; msg.style.color = bad ? "#fca5a5" : "#86efac"; }
    function status() { var k = get(); if (k) { say("A key is saved in this browser (…" + k.slice(-4) + ")."); inp.placeholder = "Saved: …" + k.slice(-4) + ". Paste a new key to replace it"; } else { msg.textContent = ""; } }
    box.querySelector("#gkSave").addEventListener("click", function () {
        var k = inp.value.trim();
        if (!OK.test(k)) { say("That does not look like a Gemini key (it starts with AIza and has about 39 characters).", true); return; }
        try { localStorage.setItem(LS, k); inp.value = ""; status(); } catch (e) { say("This browser would not save it.", true); }
    });
    box.querySelector("#gkDel").addEventListener("click", function () { try { localStorage.removeItem(LS); } catch (e) { /* ignore */ } inp.value = ""; inp.placeholder = "Paste your key (starts with AIza…)"; say("Removed from this browser."); });
    box.querySelector("#gkTest").addEventListener("click", function () {
        var k = inp.value.trim() || get();
        if (!OK.test(k)) { say("Paste or save a key first.", true); return; }
        say("Testing…");
        fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": k } })
            .then(function (r) { if (r.ok) { say("The key works."); } else { say("Google did not accept this key (" + r.status + ").", true); } })
            .catch(function () { say("Could not reach Google to test it.", true); });
    });
    status();
})();
