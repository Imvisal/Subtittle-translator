/* SinSubz: machine-translation FALLBACK. Used only when every Gemini key says its daily quota is gone
   (QUOTA_EXHAUSTED). Quality is lower than Gemini (word-for-word, no scene context), but the person still gets a
   subtitle instead of "limit reached". Two providers, the first one that is set up is used:
     1) Cloudflare Workers AI (m2m100, free daily allowance, no card):
        CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN   (token with "Workers AI" permission)
     2) Microsoft Translator (needs an Azure account + card):
        AZURE_TRANSLATOR_KEY, AZURE_TRANSLATOR_REGION
   MT_FALLBACK=off switches the fallback off without removing the keys.

   Env: AZURE_TRANSLATOR_KEY      (Azure portal -> your Translator resource -> Keys and Endpoint)
        AZURE_TRANSLATOR_REGION   (e.g. southeastasia; "global" is not accepted for regional resources)
        AZURE_TRANSLATOR_ENDPOINT (optional, default https://api.cognitive.microsofttranslator.com)
        MT_FALLBACK=off           (switch the fallback off without removing the key) */
"use strict";

const ENDPOINT = () => (process.env.AZURE_TRANSLATOR_ENDPOINT || "https://api.cognitive.microsofttranslator.com").replace(/\/+$/, "");

/* Machine translation writes bookish Sinhala. This swaps the most common written forms for the way people talk
   (the same rules the Gemini prompt asks for: ඔයා not ඔබ, මේක not මෙය, මොකද්ද not කුමක්ද ...). Only for Sinhala MT output. */
const SPOKEN = [
    ["ඔබගේ", "ඔයාගේ"], ["ඔබේ", "ඔයාගේ"], ["ඔබෙන්", "ඔයාගෙන්"], ["ඔබව", "ඔයාව"], ["ඔබට", "ඔයාට"], ["ඔබ", "ඔයා"],
    ["මෙයට", "මේකට"], ["එයට", "ඒකට"], ["මෙය", "මේක"], ["එය", "ඒක"],
    ["මෙම", "මේ"], ["එම", "ඒ"],
    ["කුමක්ද", "මොකද්ද"], ["කුමක්", "මොකක්"], ["කුමක", "මොකක"],
    ["කෙසේද", "කොහොමද"], ["කෙසේ", "කොහොමද"],
    ["ඔහුට", "එයාට"], ["ඇයට", "එයාට"], ["ඔහුගේ", "එයාගේ"], ["ඇයගේ", "එයාගේ"], ["ඔහු", "එයා"], ["ඇය", "එයා"],
    ["අවශ්‍යයි", "ඕනේ"], ["අවශ්‍ය නැත", "ඕනේ නෑ"], ["වහාම", "දැන්ම"],
    ["නොහැකි", "බැරි"], ["කරුණාකර", "අනේ"]
];
const SIN = "඀-෿";
function spokenSinhala(text) {
    let t = String(text == null ? "" : text);
    for (const [from, to] of SPOKEN) {
        t = t.replace(new RegExp("(?<![" + SIN + "])" + from + "(?![" + SIN + "])", "g"), to);
    }
    return t;
}

const hasCloudflare = () => !!(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN);
const hasAzure = () => !!process.env.AZURE_TRANSLATOR_KEY;
// our own fine-tuned model (hf-space/): OWN_MT_URL = https://<name>.hf.space   OWN_MT_KEY = the Space's API_KEY. Tried first for Sinhala; any trouble -> the old fallback below.
const hasOwn = (ov) => (!!(ov && ov.url && ov.key)) || (!!(process.env.OWN_MT_URL && process.env.OWN_MT_KEY) && String(process.env.OWN_MT || "").toLowerCase() !== "off");   // ov: {url,key} given by the runner for one request (its own model behind a tunnel)

function enabled(ov) {
    return (hasOwn(ov) || hasCloudflare() || hasAzure()) && String(process.env.MT_FALLBACK || "").toLowerCase() !== "off";
}

async function ownLines(items, ov) {
    const base = String((ov && ov.url) || process.env.OWN_MT_URL).replace(/\/+$/, ""), key = (ov && ov.key) || process.env.OWN_MT_KEY;
    const clean = t => String(t == null ? "" : t).replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").replace(/\s+/g, " ").trim();
    const lines = items.map((it, i) => ({ prev: i > 0 && items[i - 1].index === it.index - 1 ? clean(items[i - 1].text) : "", text: clean(it.text) }));
    const out = [], scores = [], ratios = [];
    for (let i = 0; i < lines.length; i += 60) {                   // the Space takes at most 60 lines at once
        const r = await fetch(base + "/translate", {
            method: "POST", headers: { "Content-Type": "application/json", "x-api-key": key },
            body: JSON.stringify({ lines: lines.slice(i, i + 60) }), signal: AbortSignal.timeout(ov ? 120000 : 40000)
        });
        if (!r.ok) { throw new Error("own model " + r.status); }
        const j = await r.json();
        if (!j || !Array.isArray(j.out) || j.out.length !== Math.min(60, lines.length - i)) { throw new Error("own model: wrong answer"); }
        out.push(...j.out);
        for (let q = 0; q < j.out.length; q++) { scores.push(Array.isArray(j.scores) && typeof j.scores[q] === "number" ? j.scores[q] : null); ratios.push(Array.isArray(j.ratios) && typeof j.ratios[q] === "number" ? j.ratios[q] : null); }
    }
    // fix what is known to go wrong, then check every line on its own
    const fixed = items.map((it, i) => fixOwn(clean(it.text), out[i]));
    const bad = [];
    items.forEach((it, i) => { const why = badOwn(clean(it.text), fixed[i]); if (why) { bad.push({ i, why }); } });
    const withInfo = (it, i) => ({ index: it.index, text: fixed[i], score: scores[i], ratio: ratios[i], bad: (bad.find(b => b.i === i) || {}).why || "" });
    // a runner / admin test (ov) gets every line back with its score and a "bad" flag, and decides itself what to do with the weak ones
    if (ov) { return items.map(withInfo); }
    if (!bad.length) { return items.map((it, i) => ({ index: it.index, text: fixed[i] })); }
    if (!hasCloudflare() && !hasAzure()) { throw new Error("own model: line " + bad[0].i + " " + bad[0].why); }
    // only the bad lines go to the old machine translation, the good ones stay
    const redo = await oldLines(bad.map(b => items[b.i]), "si");
    const res = items.map((it, i) => ({ index: it.index, text: fixed[i] }));
    bad.forEach((b, k) => { res[b.i] = { index: items[b.i].index, text: (redo[k] && redo[k].text) || fixed[b.i] }; });
    return res;
}


// the model leaves out the joiner letter of "ෆ්‍රෙන්ච්" / "ප්‍රදේශය" / "ශිෂ්‍ය" and puts a space there instead: join them again
function fixSinhalaJoin(t) {
    let x = String(t || "");
    // known words first (broken -> right)
    const words = [["සෞඛ් ය", "සෞඛ්‍ය"], ["ශිෂ් ය", "ශිෂ්‍ය"], ["විද් ය", "විද්‍ය"], ["රාත් රි", "රාත්‍රි"], ["චිත් රප", "චිත්‍රප"], ["ක්ෂේත් ර", "ක්ෂේත්‍ර"], ["වෘත්තී ය", "වෘත්තීය"], ["සාමාන් ය", "සාමාන්‍ය"]];
    words.forEach(w => { x = x.split(w[0]).join(w[1]); });
    // one letter + hal-kanda, space, ර / ය  (ෆ් රයිස් -> ෆ්‍රයිස්)
    x = x.replace(/(^|[\s"'(\-])([ක-ෆ]්) ([රය])/g, "$1$2‍$3");
    // a word ending in hal-kanda + a word that starts like a broken ර cluster (රා රි රෝ රය රප රද රෙ) -> joined (but not ordinary words: රෑ රට රස් රැ රහ රෝහ රූ රු)
    x = x.replace(/([ක-ෆ]්) (ර(?:[ාිීෙ-ෝ]|[යපද])\S*)/g, (m, a, w) => (/^රෑ|^රට|^රස්|^රැ|^රහ|^රෝහ|^රූ|^රු/.test(w) ? m : a + "‍" + w));
    // ... and ය (alone, or ය + vowel sign), but not ordinary words: යන්න යයි යමු යාලු යාම
    x = x.replace(/([ක-ෆ]්) (ය(?:$|[\s.,!?"'ා-ෟ]|ත්ව)\S*)/g, (m, a, w) => (/^යන්න|^යයි|^යමු|^යාලු|^යාම/.test(w) ? m : a + "‍" + w));
    return x;
}

// Known slips of the small model, corrected with the English line next to it (a safety net; retraining with cleaner pairs is the real cure)
function fixOwn(src, t) {
    t = String(t || "");
    // the model leaves out the joiner letter of "ෆ්‍රෙන්ච්" / "ප්‍රදේශය" / "ඩ්‍රයිවර්" and puts a space there instead: one letter with a hal-kan
    t = fixSinhalaJoin(t);
    t = t.replace(/සාමාන් ය/g, "සාමාන්\u200Dය");                                  // the same slip in the middle of a word
    if (/settlement/i.test(src)) { t = t.replace(/ජනාවාස(ය|යක්)/g, (m, e) => "වන්දි" + (e === "ය" ? "ය" : "යක්")).replace(/පදිංචිය/g, "වන්දිය"); }
    if (/\brapist/i.test(src)) { t = t.replace(/දූෂකයෙක්/g, "දූෂණකාරයෙක්"); }
    if (/ladybug|ladybird/i.test(src)) { t = t.replace(/මැඩම් පණුවෙක්/g, "ලේඩිබග් කෙනෙක්").replace(/මැඩම් පණුවා/g, "ලේඩිබග්"); }
    return t;
}

// Why an answer of the own model cannot be used ("" = fine)
function badOwn(src, out) {
    out = String(out || "");
    const sinOut = /[\u0D80-\u0DFF]/.test(out);
    if (/[A-Za-z]{3}/.test(src) && !sinOut) { return "has no Sinhala letters"; }
    if (/(?![A-Za-z\u0D80-\u0DFF])\p{L}/u.test(out)) { return "has letters of another language"; }                  // e.g. a Turkish word
    const srcWords = new Set((src.toLowerCase().match(/[a-z]{3,}/g) || []));
    const stray = (out.match(/[A-Za-z]{3,}/g) || []).filter(w => !srcWords.has(w.toLowerCase()));
    if (stray.length) { return "has an English word that is not in the line"; }
    if (/(\S{2,})(\s+\1){6,}/.test(out.replace(/[,.!?]/g, ""))) { return "repeats a word"; }                         // the model stuck in a loop
    if (/[A-Za-z]{3}/.test(src) && (out.match(/[\u0D80-\u0DFFA-Za-z]/g) || []).length < 2) { return "is only marks"; }
    return "";
}

// Cloudflare Workers AI: one text per request, so a few run at the same time.
async function cloudflareLines(items, to) {
    const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID) + "/ai/run/@cf/meta/m2m100-1.2b";
    const clean = t => String(t == null ? "" : t).replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "");
    const out = new Array(items.length);
    let next = 0, firstError = null;

    async function worker() {
        while (!firstError) {
            const i = next++;
            if (i >= items.length) { return; }
            const text = clean(items[i].text);
            if (!text.trim()) { out[i] = ""; continue; }
            // keep line breaks: translate each line of the cue on its own, then join again
            const lines = text.split(/\r?\n/).filter(l => l.trim());
            const done = [];
            for (const line of lines) {
                const ctl = new AbortController();
                const timer = setTimeout(() => ctl.abort(), 20000);
                try {
                    const res = await fetch(url, {
                        method: "POST", signal: ctl.signal,
                        headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.CLOUDFLARE_API_TOKEN },
                        body: JSON.stringify({ text: line, source_lang: "en", target_lang: to })
                    });
                    if (!res.ok) { throw new Error("Cloudflare AI " + res.status); }
                    const data = await res.json();
                    const t = data && data.result && data.result.translated_text;
                    if (typeof t !== "string") { throw new Error("Cloudflare AI: bad reply"); }
                    done.push(t.trim());
                } catch (e) { firstError = firstError || e; return; }
                finally { clearTimeout(timer); }
            }
            out[i] = done.join("\n");
        }
    }
    await Promise.all(Array.from({ length: Math.min(6, items.length) }, worker));
    if (firstError) { throw firstError; }
    return items.map((it, k) => ({ index: it.index, text: out[k] || String(it.text || "") }));
}

// items: [{ index, text }]  ->  [{ index, text }]   (same indexes, same order). Throws on failure.
async function translateLines(items, language, ov) {
    const out = await translateLinesRaw(items, language, ov);
    return language === "ta" ? out : out.map(o => ({ index: o.index, text: spokenSinhala(o.text) }));
}

async function translateLinesRaw(items, language, ov) {
    const to = language === "ta" ? "ta" : "si";
    if (to === "si" && hasOwn(ov)) {
        try { return await ownLines(items, ov); }
        catch (e) { if (ov) { throw e; } if (!hasCloudflare() && !hasAzure()) { throw e; } /* the old fallback answers this chunk */ }
    }
    return oldLines(items, to);
}

// the old machine translation (Cloudflare m2m100, else Azure)
async function oldLines(items, to) {
    if (hasCloudflare()) { return cloudflareLines(items, to); }
    const clean = t => String(t == null ? "" : t).replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "");
    const body = items.map(it => ({ Text: clean(it.text) }));
    const headers = {
        "Content-Type": "application/json; charset=UTF-8",
        "Ocp-Apim-Subscription-Key": process.env.AZURE_TRANSLATOR_KEY
    };
    if (process.env.AZURE_TRANSLATOR_REGION) { headers["Ocp-Apim-Subscription-Region"] = process.env.AZURE_TRANSLATOR_REGION; }

    const out = [];
    // Azure: max 1000 items / 50,000 characters per request
    for (let i = 0; i < body.length; i += 100) {
        const part = body.slice(i, i + 100);
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), 20000);
        let res;
        try {
            res = await fetch(ENDPOINT() + "/translate?api-version=3.0&from=en&to=" + to + "&textType=plain", {
                method: "POST", headers, body: JSON.stringify(part), signal: ctl.signal
            });
        } finally { clearTimeout(timer); }
        if (!res.ok) { throw new Error("Azure Translator " + res.status); }
        const data = await res.json();
        if (!Array.isArray(data) || data.length !== part.length) { throw new Error("Azure Translator: bad reply"); }
        data.forEach(d => out.push(String((d && d.translations && d.translations[0] && d.translations[0].text) || "")));
    }
    return items.map((it, k) => ({ index: it.index, text: out[k] || String(it.text || "") }));
}

// ---- Cloudflare Workers AI chat model (Gemma): gets the SAME prompt/rules as Gemini, so the style rules apply ----
const CF_LLM = () => process.env.CLOUDFLARE_LLM_MODEL || "@cf/google/gemma-3-12b-it";
function llmEnabled() { return hasCloudflare() && String(process.env.MT_MODE || "").toLowerCase() !== "mt"; }

async function llmText(prompt) {
    const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(process.env.CLOUDFLARE_ACCOUNT_ID) + "/ai/run/" + CF_LLM();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 55000);
    try {
        const res = await fetch(url, {
            method: "POST", signal: ctl.signal,
            headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.CLOUDFLARE_API_TOKEN },
            body: JSON.stringify({ messages: [{ role: "user", content: prompt }], max_tokens: 6000, temperature: 0.3 })
        });
        if (!res.ok) { throw new Error("Cloudflare AI " + res.status); }
        const data = await res.json();
        const r = data && data.result;
        const text = (r && (typeof r.response === "string" ? r.response : (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content))) || "";
        if (!String(text).trim()) { throw new Error("Cloudflare AI: empty reply"); }
        return String(text);
    } finally { clearTimeout(timer); }
}

function provider() {
    if (String(process.env.MT_FALLBACK || "").toLowerCase() === "off") { return "off"; }
    return hasOwn() ? "own model" + (hasCloudflare() ? " (then cloudflare)" : (hasAzure() ? " (then azure)" : "")) : (hasCloudflare() ? "cloudflare" : (hasAzure() ? "azure" : "none"));
}

const SAMPLE = [
    "Where were you last night?",
    "I told you not to come here!",
    "Don't lie to me. I know everything.",
    "Come on, we have to go. Now!",
    "You're out of your mind if you think I'll help you.",
    "Hey, buddy. Long time no see.",
    "I can't believe you did this to me."
];

// admin only: POST /api/stats?mttest=1  -> translates 7 sample lines with the fallback and shows what came back
async function testHandler(req, res) {
    if (!require("./_admin.js").isAdmin(req)) { return res.status(401).json({ error: "Unauthorized" }); }
    const info = { provider: provider(), lines: [] };
    if (!enabled()) { info.error = "No machine-translation settings found (set CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN in Vercel and redeploy)."; return res.status(200).json(info); }
    const b = req.body && typeof req.body === "object" ? req.body : {};
    let lines = SAMPLE;
    if (typeof b.srt === "string" && b.srt.length > 20) {
        // the first 30 cues of an uploaded .srt
        const cues = b.srt.slice(0, 300000).replace(/\r/g, "").replace(/^\uFEFF/, "").split(/\n{2,}/).map(block => {
            const ls = block.split("\n").filter(Boolean);
            const k = ls.findIndex(l => /-->/.test(l));
            return k < 0 ? "" : ls.slice(k + 1).join("\n").trim();
        }).filter(Boolean);
        if (cues.length) { lines = cues.slice(0, 30); }
        info.total = cues.length;
    }
    const t0 = Date.now();
    try {
        const out = await translateLines(lines.map((text, index) => ({ index, text })), "si");
        info.ms = Date.now() - t0;
        info.lines = out.map(o => ({ en: lines[o.index], si: o.text }));
    } catch (e) {
        info.ms = Date.now() - t0;
        info.error = String((e && e.message) || e).slice(0, 200);
    }
    return res.status(200).json(info);
}

module.exports = { enabled, translateLines, provider, testHandler, spokenSinhala, llmEnabled, llmText };
