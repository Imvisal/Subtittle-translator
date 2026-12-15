// ------------------------------------------------------------------
// Gemini key + model fallback
//
// Env vars (Vercel -> Settings -> Environment Variables):
//   GEMINI_API_KEY            (existing key, still works)
//   GEMINI_API_KEY_2 ... _10  (extra keys, each from a DIFFERENT Google project)
//   GEMINI_API_KEYS           (optional, comma separated list instead)
//   GEMINI_BACKUP_KEY, GEMINI_BACKUP_KEY_2 ...  (PREMIUM-ONLY keys: used by Premium members after all the others; never by free visitors or the runner)
//   GEMINI_MODELS             (optional, comma separated, best model first)
//
// Daily quota is per Google Cloud PROJECT, so extra keys only help when
// they are created in different projects.
// ------------------------------------------------------------------

const mt = require("./_mt.js");   // Microsoft Translator fallback (off until AZURE_TRANSLATOR_KEY is set)

// ------------------------------------------------------------------
// Request limits + simple per-IP rate limit
// ------------------------------------------------------------------
const MAX_LINES = 100;
const MAX_LINE_CHARS = 1500;
const MAX_TOTAL_CHARS = 40000;
const RATE_WINDOW_MS = 60 * 1000;
const RATE_MAX_REQUESTS = 90; // one 2-hour movie at 40 lines/chunk is ~35 requests
const rateHits = new Map();

function clientIp(req) {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
    return fwd || (req.socket && req.socket.remoteAddress) || "unknown";
}

function isRateLimited(ip) {
    const now = Date.now();
    const hits = (rateHits.get(ip) || []).filter(t => now - t < RATE_WINDOW_MS);

    hits.push(now);
    rateHits.set(ip, hits);

    if (rateHits.size > 5000) {
        for (const [key, list] of rateHits) {
            if (!list.some(t => now - t < RATE_WINDOW_MS)) rateHits.delete(key);
        }
    }

    return hits.length > RATE_MAX_REQUESTS;
}

// ------------------------------------------------------------------
// Glitch guard
// Small Gemini models sometimes slip a random character from another
// script (Tamil, Hebrew, Georgian, Ethiopic, Hangul ...) or a stray Latin
// letter into the middle of a Sinhala word. Those lines are detected here
// so the chunk can be translated again instead of reaching the .srt file.
// ------------------------------------------------------------------

// Greek ... Malayalam, Thai ... Ethiopic/Georgian/etc, Hiragana ... CJK, Hangul
const FOREIGN_SCRIPT = /[\u0370-\u0D7F\u0E00-\u1FFF\u3040-\u9FFF\uAC00-\uD7AF]/;
// Latin letter glued directly to a Sinhala letter, e.g. "කොහomත්"
const LATIN_IN_SINHALA = /[\u0D80-\u0DFF][A-Za-z]|[A-Za-z][\u0D80-\u0DFF]/;

function hasGlitch(text) {
    return FOREIGN_SCRIPT.test(text) || LATIN_IN_SINHALA.test(text);
}

// Last resort when retries still leave a glitch: drop the stray characters.
function cleanGlitch(text) {
    return text
        .replace(new RegExp(FOREIGN_SCRIPT.source, "g"), "")
        .replace(/([\u0D80-\u0DFF])[A-Za-z]+(?=[\u0D80-\u0DFF])/g, "$1")
        .replace(/ {2,}/g, " ")
        .trim();
}

// Deterministic fixes for bookish forms the model still lets through.
// (?<!SINHALA) / (?!SINHALA) make sure only WHOLE words are replaced.
const SI = "\\u0D80-\\u0DFF";
const BOOKISH = [
    ["ඇසෙයි", "ඇහෙනවා"],
    ["ඇසේ", "ඇහෙනවා"],
    ["ඔබේ", "ඔයාගේ"],
    ["ඔබට", "ඔයාට"],
    ["ඔබ", "ඔයා"],
    ["ඇයට", "එයාට"],
    ["ඇයගේ", "එයාගේ"],
    ["ඇය", "එයා"],
    ["ඔහුට", "එයාට"],
    ["ඔහුගේ", "එයාගේ"],
    ["ඔහු", "එයා"],
    ["මෙම", "මේ"],
    ["එම", "ඒ"],
    ["ට්‍රයි එකක්", "උත්සාහයක්"],
    ["ට්‍රයි එක", "උත්සාහය"],
    // "ට්‍රයි කරමු / කළා / කරලා ..." -> "උත්සාහ කරමු ..."
    ["ට්‍රයි(?= (?:කර|කළ|කල))", "උත්සාහ"],
    ["ෂුවර්ද", "විශ්වාසද"],
    ["ෂුවර් (?=නෑ|නැහැ)", "විශ්වාස "],
    ["ෂුවර්", "විශ්වාසයි"]
].map(([from, to]) => [new RegExp("(?<![" + SI + "])" + from + "(?![" + SI + "])", "g"), to]);

function polishSinhala(text) {
    let out = text;

    for (const [re, to] of BOOKISH) out = out.replace(re, to);

    return out
        // dash belongs OUTSIDE the italic tag: <i>- text</i> -> - <i>text</i>
        .replace(/<i>\s*-\s*/g, "- <i>")
        // "(Zeros)" style English tails after a Sinhala word
        .replace(new RegExp("([" + SI + "])\\s*\\([A-Za-z][A-Za-z ]*\\)", "g"), "$1");
}

// one spoken form of "no / cannot" through the whole file: නැහැ -> නෑ, බැහැ -> බෑ
// (not when the word continues with more Sinhala letters, and not for the formal style)
function unifyNegation(text) {
    return String(text).replace(/(?<![඀-෿])(නැ|බැ)හැ(?![඀-෿])/g, function (m, a) { return a === "නැ" ? "නෑ" : "බෑ"; });
}

// "-latest" aliases always point at a model that is still available,
// so they keep working when Google retires a fixed model name.
const DEFAULT_MODELS = [
    "gemini-3.1-flash-lite",
    "gemini-flash-lite-latest",
    "gemini-flash-latest",
    // last resorts: each model has its OWN quota, so these still work when the three above are all cooling
    // (a name Google has retired just answers 404 and is skipped for an hour)
    "gemini-2.5-flash-lite",
    "gemini-2.5-flash"
];

function getKeys(includeReserved) {
    const list = [];

    if (process.env.GEMINI_API_KEYS) {
        list.push(...process.env.GEMINI_API_KEYS.split(","));
    }

    list.push(process.env.GEMINI_API_KEY);

    for (let i = 2; i <= 30; i++) {
        list.push(process.env["GEMINI_API_KEY_" + i]);
    }

    // Reserved for PREMIUM members only (tried after all the others): GEMINI_BACKUP_KEY, GEMINI_BACKUP_KEY_2, ...
    // Free visitors and the auto-runner never use them, so a Premium member can still translate when every other key is out of quota.
    if (includeReserved) {
        list.push(process.env.GEMINI_BACKUP_KEY);
        for (let i = 2; i <= 10; i++) {
            list.push(process.env["GEMINI_BACKUP_KEY_" + i]);
        }
    }

    return [...new Set(
        list.map(k => (k || "").trim()).filter(Boolean)
    )];
}

// Gemma / other chat models may wrap the JSON in ```json fences or add a sentence around it
function extractJson(text) {
    const t = String(text || "").trim();
    if (t[0] === "{") { return t; }
    const a = t.indexOf("{"), b = t.lastIndexOf("}");
    return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

function getModels() {
    const fromEnv = (process.env.GEMINI_MODELS || "")
        .split(",")
        .map(m => m.trim())
        .filter(Boolean);

    const base = fromEnv.length ? fromEnv : DEFAULT_MODELS;
    // GEMINI_EXTRA_MODELS="gemma-3-27b-it": tried only after the models above (Gemma has its own, separate quota)
    const extra = (process.env.GEMINI_EXTRA_MODELS || "").split(",").map(m => m.trim()).filter(m => m && base.indexOf(m) < 0);
    return base.concat(extra);
}

// key|model -> time (ms) until which we skip that combo.
// Lives as long as the serverless instance stays warm (best effort).
const cooldowns = new Map();

// Per key+model call counter (one-minute window). Shared through Redis when available, per instance otherwise.
const KEY_MAX_PER_MIN = Math.max(1, parseInt(process.env.KEY_MAX_PER_MIN, 10) || 20);
const keyUse = new Map();
const KEY_TIMEOUT_MS = Math.max(3000, parseInt(process.env.KEY_TIMEOUT_MS, 10) || 20000);
async function keyBusy(id) {
    const w = Math.floor(Date.now() / 60000);
    const cur = keyUse.get(id);
    const n = (cur && cur.w === w ? cur.n : 0) + 1;
    keyUse.set(id, { w: w, n: n });
    // per-instance only (no database command per Gemini call): Google's own 429 + the shared cooldown cover the rest
    return n > KEY_MAX_PER_MIN;
}

// The same cooldowns, shared by every serverless instance through Redis (a cold instance used to learn the hard way,
// by getting its own 429, that a key was already cooling). Best effort: Redis problems never block a translation.
let cdLoadedAt = 0;
async function loadSharedCooldowns(keys, models) {
    try {
        const g = require("./_google");
        if (!g.hasRedis()) { return; }
        if (Date.now() - cdLoadedAt < 25000) { return; }      // read at most every 25 s per instance
        cdLoadedAt = Date.now();
        const ids = [];
        keys.forEach((_, k) => models.forEach(m => ids.push(k + "|" + m)));
        const r = await g.redis([["MGET"].concat(ids.map(i => "gcd:" + i))]);
        (r[0] || []).forEach((v, i) => {
            const t = Number(v);
            if (t > Date.now()) { cooldowns.set(ids[i], Math.max(cooldowns.get(ids[i]) || 0, t)); }
        });
    } catch (e) { /* ignore */ }
}
function shareCooldown(id, until) {
    try {
        const g = require("./_google");
        if (!g.hasRedis()) { return; }
        g.redis([["SET", "gcd:" + id, String(until), "EX", Math.max(1, Math.ceil((until - Date.now()) / 1000))]]).catch(() => { /* ignore */ });
    } catch (e) { /* ignore */ }
}

// model -> time (ms) until which that whole model is treated as "busy" (503).
// Without this every request wastes seconds on a model that is overloaded.
const modelBusyUntil = new Map();
const MODEL_BUSY_MS = 3 * 60 * 1000;

// Google daily quotas reset at midnight Pacific time.
function nextPacificMidnight() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
        hour12: false
    }).formatToParts(now);

    const get = t => Number(parts.find(p => p.type === t).value) % 24;
    const secondsPassed = get("hour") * 3600 + get("minute") * 60 + get("second");

    return now.getTime() + (86400 - secondsPassed) * 1000;
}

function isDailyQuotaMessage(message) {
    return /per\s*day|perday|daily/i.test(message || "");
}

// ------------------------------------------------------------------
// Health counters for the admin panel (best effort, never breaks translating).
//   h:d:<day>  hash  ok / json / quota / busy / other / salvaged
//   h:k:<day>  hash  "<keyNumber>:ok|429|bad|err"   (the key itself is never stored)
// ------------------------------------------------------------------
const expSeen = new Set();       // day-keys whose expiry this instance already set
// Counters are added up in memory and sent in one go (every ~10 counts, 20 s, or when a job ends): far fewer database commands.
const pend = new Map();          // redis hash key -> Map(field -> count)
let pendN = 0, pendAt = 0;
function bump(hash, field, n) {
    let m = pend.get(hash); if (!m) { m = new Map(); pend.set(hash, m); }
    m.set(field, (m.get(field) || 0) + n); pendN++; if (!pendAt) { pendAt = Date.now(); }
}
async function flushCounters() {
    if (!pendN) return;
    const cmds = [];
    pend.forEach((m, hash) => {
        m.forEach((n, f) => cmds.push(["HINCRBY", hash, f, n]));
        if (!expSeen.has(hash)) { expSeen.add(hash); cmds.push(["EXPIRE", hash, (hash.indexOf("q:") === 0 ? 3 : 35) * 86400]); }
    });
    pend.clear(); pendN = 0; pendAt = 0;
    try {
        const g = require("./_google");
        if (!g.hasRedis() || !cmds.length) return;
        await Promise.race([g.redis(cmds), new Promise(r => setTimeout(r, 1500))]);
    } catch (e) { /* ignore */ }
}
async function track(day, fields, keyFields, force) {
    Object.keys(fields || {}).forEach(f => bump("h:d:" + day, f, fields[f]));
    Object.keys(keyFields || {}).forEach(f => bump("h:k:" + day, f, keyFields[f]));
    if (force || pendN >= 10 || (pendAt && Date.now() - pendAt > 20000)) { await flushCounters(); }
}

// requests used per key in the current Pacific day (Gemini's quota day); "<key>:x" = Google said the day's quota is gone
async function trackQuota(k, exhausted) {
    try {
        bump("q:" + require("./_admin.js").pacificDay(), exhausted ? (k + 1) + ":x" : String(k + 1), 1);
        if (exhausted) { await flushCounters(); }
    } catch (e) { /* ignore */ }
}

function today() {
    return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

const lastProbe = new Map();   // "<key>|<model>" -> time of the last forced re-probe of a cooling key

function cleanGlossary(m) {
    const out = {};
    if (!m || typeof m !== "object") { return out; }
    Object.keys(m).slice(0, 40).forEach(k => {
        const v = String(m[k] || "").replace(/[\r\n"]+/g, " ").trim();
        if (/^[\p{L}'’ .-]{2,30}$/u.test(k) && v && v.length <= 40) { out[k] = v; }
    });
    return out;
}

// Sinhala spellings for the character names of a title. Cached in Redis per title (gl:<title>), so one tiny AI call
// covers the whole file AND every later episode of the same show.
async function glossaryFor(req, isRunner) {
    try {
        const names = (Array.isArray(req.body.names) ? req.body.names : []).map(n => String(n || "").trim())
            .filter(n => /^[\p{L}'’ .-]{2,30}$/u.test(n)).slice(0, 30);
        const title = String(req.body.title || "").replace(/[\r\n]+/g, " ").slice(0, 150).trim();
        if (!names.length || !title) { return {}; }
        const G = require("./_google");
        if (!G.hasRedis()) { return {}; }
        const adm = require("./_admin.js");
        if (!isRunner) {
            const who = await adm.authUser(req);
            if (!who || !who.uid) { return {}; }
            if (await G.overLimit("gl", adm.uidKeyOf(who.uid), 40, 3600)) { return {}; }
        }
        const key = "gl:" + title.toLowerCase().replace(/[^a-z0-9\u0D80-\u0DFF]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
        const [flat] = await G.redis([["HGETALL", key]]);
        const map = {};
        for (let i = 0; flat && i + 1 < flat.length; i += 2) { map[flat[i]] = flat[i + 1]; }
        const missing = names.filter(n => !map[n]);
        if (missing.length) {
            const prompt = `Write these character / place names from the film or TV show "${title}" in Sinhala letters, the way a careful Sri Lankan subtitle translator spells them (simple, common spelling, one spelling per name).
Return ONLY JSON like {"Name":"සිංහල"} with exactly these keys: ${JSON.stringify(missing)}`;
            const g = await generateWithFallback(prompt, false);
            const text = g && g.data && g.data.candidates && g.data.candidates[0] && g.data.candidates[0].content && g.data.candidates[0].content.parts && g.data.candidates[0].content.parts[0] && g.data.candidates[0].content.parts[0].text;
            const mt = /\{[\s\S]*\}/.exec(String(text || ""));
            if (mt) {
                const got = cleanGlossary(JSON.parse(mt[0]));
                const cmds = [];
                Object.keys(got).forEach(k => { if (missing.includes(k) && /[\u0D80-\u0DFF]/.test(got[k])) { map[k] = got[k]; cmds.push(["HSET", key, k, got[k]]); } });
                if (cmds.length) { cmds.push(["EXPIRE", key, 180 * 86400]); await G.redis(cmds); }
            }
        }
        return cleanGlossary(map);
    } catch (e) { return {}; }
}

// ---- stock-phrase cache: very common short lines ("Yes.", "Thank you.", "What?") are remembered in Redis after Gemini translated them once,
// so the next films reuse them and spend no AI quota. Only exact matches of a fixed list of context-free phrases (never names or sentences).
const STOCK_PHRASES = new Set(("yes|no|okay|ok|all right|alright|right|sure|yeah|yep|nope|hi|hello|hey|bye|goodbye|good night|good morning|good evening|thanks|thank you|thank you very much|thanks a lot|" +
    "you're welcome|sorry|i'm sorry|excuse me|please|what|what?|why|who|where|when|how|really|seriously|exactly|of course|come on|let's go|go|stop|wait|hold on|look|listen|help|help me|" +
    "no way|oh my god|oh|wow|huh|hmm|ah|uh|um|well|fine|good|great|nice|damn|shut up|get out|i know|i don't know|i see|i love you|me too|never mind|let me go|calm down|be careful|are you okay|i'm fine|" +
    "what happened|what's wrong|what do you mean|what's going on|where are you|who are you|are you sure|do you understand|come here|follow me|get down|run|hurry|hurry up|stay here|trust me|good luck|welcome|congratulations|" +
    "that's right|that's it|that's all|not yet|right now|let's see|here you go|here we go|over here|this way|yes sir|no sir|yes ma'am|no ma'am|thank god|oh god|jesus|see you|see you later|take care|" +
    "mom|dad|mommy|daddy|mama|papa|sir|ma'am|honey|sweetheart|darling|" +
    "good job|well done|nice one|good boy|good girl|good to see you|nice to meet you|pleased to meet you|how are you|how are you doing|how's it going|what's up|how do you do|long time no see|good afternoon|sweet dreams|sleep well|" +
    "i'm here|i'm back|i'm coming|i'm ready|i'm leaving|i'm busy|i'm tired|i'm hungry|i'm scared|i'm serious|i'm kidding|i'm sure|i'm not sure|i'm listening|i'm home|i'm on my way|i'm okay|i'm alright|i'm good|i'm so sorry|i'm glad|i'm proud of you|" +
    "i can't|i can|i will|i won't|i did|i didn't|i do|i don't|i think so|i don't think so|i hope so|i guess so|i mean it|i promise|i swear|i agree|i understand|i remember|i forgot|i want it|i need help|i need you|i miss you|i hate you|i told you|i warned you|i knew it|i did it|i got it|i'll do it|i'll be right back|i'll be there|i'll see you|i'll call you|i'll handle it|i'll go|i'll try|" +
    "you did it|you're right|you're wrong|you're welcome|you're crazy|you're fired|you're under arrest|you okay|you're okay|you got it|you know|you see|you bet|you idiot|you're an idiot|you're late|you're here|you're home|you're alive|you're safe|you're not alone|" +
    "we did it|we're here|we're ready|we're done|we're safe|we're late|we're leaving|we're good|we're okay|we're going|we have to go|we have to leave|we need to go|we need to talk|we can do this|we're in trouble|" +
    "he's dead|she's dead|he's gone|she's gone|he's here|she's here|he's right|she's right|they're coming|they're here|they're gone|it's me|it's him|it's her|it's them|it's over|it's okay|it's fine|it's true|it's not true|it's a trap|it's late|it's time|it's too late|it's not fair|it's my fault|it's not your fault|it's not funny|it's impossible|it's nothing|it's nothing really|" +
    "that's not true|that's impossible|that's crazy|that's insane|that's funny|that's good|that's great|that's bad|that's terrible|that's enough|that's him|that's her|that's mine|that's mine|that's why|that's me|that's what i thought|that's not funny|that's not possible|that's a lie|that's a good idea|that's a bad idea|that's not what i meant|that's my boy|that's my girl|that's disgusting|that's amazing|that's awesome|" +
    "this is it|this is crazy|this is wrong|this is bad|this is my fault|this is not funny|this is insane|this is impossible|this is ridiculous|this is not happening|this is happening|this is real|this is a joke|this is a mistake|this is serious|this is important|this is for you|this is mine|" +
    "what is it|what is this|what is that|what are you doing|what do you want|what do you think|what did you say|what did he say|what did she say|what did you do|what did i do|what the hell|what the hell is that|what the hell is this|what the hell are you doing|what a surprise|what a shame|what a pity|what a day|what a mess|what now|what else|what if|what about you|what about me|what about it|what for|what time is it|" +
    "who is it|who is that|who is this|who's there|who did this|who said that|who cares|who knows|who are they|who was that|who the hell are you|who the hell is that|" +
    "where is he|where is she|where is it|where are we|where are they|where did he go|where did she go|where do you live|where to|where's my|" +
    "why not|why me|why are you here|why are you doing this|why did you do that|why would i|why would you|why now|why is that|why is he|why is she|why did you|why do you ask|" +
    "how come|how much|how many|how long|how far|how old are you|how dare you|how could you|how did you know|how did you do that|how is that possible|how is he|how is she|how about you|how about it|how about now|how about that|" +
    "do you hear that|do you see that|do you know him|do you know her|do you know who i am|do you want to|do you understand me|do you remember|do you love me|do you trust me|do you need help|do you need anything|do you mind|do it|do as i say|do something|do not|don't do it|don't move|don't touch me|don't touch it|don't worry|don't cry|don't go|don't leave|don't leave me|don't lie|don't lie to me|don't be afraid|don't be silly|don't say that|don't say anything|don't look|don't look at me|don't shoot|don't talk|don't talk to me|don't you dare|don't give up|don't make me|don't stop|don't panic|don't be late|don't forget|don't tell anyone|don't hurt me|don't kill me|" +
    "can you hear me|can you help me|can you see me|can you believe it|can you believe that|can i help you|can i come in|can i ask you something|can i talk to you|can we talk|can we go|can't breathe|can't be|can't wait|can't do it|can't stop|" +
    "let me see|let me think|let me in|let me out|let me help|let me explain|let me try|let me go first|let me finish|let me check|let me know|let me through|let's do it|let's go home|let's get out of here|let's get started|let's begin|let's eat|let's party|let's talk|let's move|let's try|let's find out|let's hope so|let's not|let's wait|let's see what happens|" +
    "get up|get in|get in the car|get back|get away|get away from me|get off|get over here|get ready|get lost|get inside|get behind me|get down|get it|get him|get her|get them|get moving|get out of my way|get out of here|get a room|get some rest|" +
    "go away|go ahead|go home|go on|go back|go now|go to sleep|go to hell|go inside|go for it|go get him|go get her|go to bed|go with him|go with her|" +
    "stay calm|stay with me|stay back|stay away|stay down|stay there|stay out of it|stay behind me|stay awake|stay alive|stay safe|" +
    "take it|take it easy|take this|take my hand|take a seat|take a look|take a break|take a deep breath|take your time|take him|take her|take them|take me with you|take me home|" +
    "come in|come back|come out|come over|come inside|come with me|come here now|come closer|come quick|come downstairs|come upstairs|come and see|come and get it|come to me|come with us|" +
    "keep going|keep quiet|keep it down|keep away|keep calm|keep moving|keep your voice down|keep your head down|keep in touch|keep the change|" +
    "give me that|give it to me|give it back|give me a minute|give me a second|give me a break|give me your hand|give me the gun|give me the phone|give him|give her|give up|give me time|give me five|" +
    "tell me|tell me everything|tell me the truth|tell me why|tell me more|tell him|tell her|tell them|tell the truth|tell no one|tell me about it|tell me what happened|" +
    "yes of course|yes please|yes i do|yes i did|yes i am|yes i can|yes i will|yes it is|yes he is|yes she is|yes we are|yes they are|yes indeed|yes exactly|yes definitely|yes absolutely|yes sure|yes master|yes dear|yes my lord|yes your majesty|yes mom|yes dad|yes boss|yes captain|yes commander|" +
    "no problem|no thanks|no thank you|no i don't|no i didn't|no i can't|no i won't|no i'm not|no it's not|no it isn't|no he isn't|no she isn't|no one|no one knows|no one is here|no one is coming|no one can help you|no more|no idea|no doubt|no wonder|no kidding|no chance|no deal|no comment|no mercy|no way out|no turning back|no hard feelings|no offense|no need|no rush|no worries|no questions|no more lies|no more secrets|no more games").split("|"));
function stockNorm(t) { return String(t || "").replace(/<[^>]*>/g, "").replace(/^[\s\-–—]+/, "").replace(/[^A-Za-z' ?]+/g, "").replace(/\s+/g, " ").trim().toLowerCase(); }
// A subtitle line can come wrapped in <i>...</i> and / or start with a dialogue dash. Those two are NOT part of what is being said, so
// "Yeah.", "<i>Yeah.</i>" and "- Yeah." share one saved answer; the wrapper is put back when the saved answer is used.
// Returns null for lines with other tags or several lines (those are never saved).
function lineShape(t) {
    let s = String(t || "").trim(), italic = false, dash = false;
    const m = /^<i>([\s\S]*)<\/i>$/i.exec(s); if (m) { italic = true; s = m[1].trim(); }
    if (/^[-\u2013\u2014]\s*/.test(s)) { dash = true; s = s.replace(/^[-\u2013\u2014]\s*/, ""); }
    if (/[<>\n]/.test(s) || !s) { return null; }
    return { plain: s.replace(/\s+/g, " ").trim(), italic, dash };
}
function stockKey(lang, style, t) { const sh = lineShape(t); return "lc:" + lang + ":" + (style || "natural") + ":" + (sh ? sh.plain : String(t || "").replace(/\s+/g, " ").trim()).toLowerCase(); }
function cleanSaved(v) { return String(v || "").replace(/<[^>]*>/g, "").replace(/^[\s\-\u2013\u2014]+/, "").replace(/\s+/g, " ").trim(); }
// a stored English -> Sinhala pair that looks shifted/wrong (different question mark, added quotes, odd length, other numbers) is not reused
function pairLooksRight(en, si) {
    const e = String(en || "").trim(), v = String(si || "").trim();
    if (!e || !v) { return false; }
    const ratio = v.length / e.length;
    if (ratio > 3 || ratio < 0.4) { return false; }
    if (/\?\s*$/.test(e) !== /\?\s*$/.test(v)) { return false; }
    if (/["\u201c\u201d]/.test(v) && !/["\u201c\u201d]/.test(e)) { return false; }
    if ((e.match(/\d+/g) || []).join(",") !== (v.match(/\d+/g) || []).join(",")) { return false; }
    return true;
}
function wearLike(src, saved) { const sh = lineShape(src); if (!sh) { return saved; } let v = saved; if (sh.dash) { v = "- " + v; } if (sh.italic) { v = "<i>" + v + "</i>"; } return v; }
// Short everyday lines (2 to 8 words, no capital letters inside, no digits) that keep coming back in many films are learned too:
// after they were seen LEARN_AFTER times they are cached like the stock phrases. One-word lines are never learned (they may be names).
const LEARN_AFTER = 2;
function isLearnable(t) {
    const raw = String(t || "");
    if (raw.length > 80 || /\n/.test(raw)) { return false; }
    const x = raw.replace(/<[^>]*>/g, "").replace(/^[\s\-–—]+/, "").trim();
    if (x.length > 60) { return false; }
    if (!/^[A-Za-z][A-Za-z' ,.!?]*$/.test(x)) { return false; }
    const words = x.replace(/[,.!?]+/g, " ").trim().split(/\s+/);
    if (words.length < 2 || words.length > 8) { return false; }
    return !/[A-Z]/.test(x.slice(1).replace(/\bI\b|\bI'(m|ll|ve|d)\b/g, ""));
}
function isStock(t) { const raw = String(t || ""); if (raw.length > 60 || /\n/.test(raw)) { return false; } return STOCK_PHRASES.has(stockNorm(raw).replace(/\?$/, "")) || STOCK_PHRASES.has(stockNorm(raw)); }

// A visitor's OWN key (header x-user-gemini-key), used only when the site's keys are out of quota. Nothing about it is stored or logged,
// and it never touches the shared cooldown / counters of the site's keys.
async function generateWithUserKey(prompt, userKey) {
    let last = { status: 429, error: "Your own Gemini key is out of quota too.", code: "QUOTA_EXHAUSTED" };
    for (const model of getModels()) {
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), KEY_TIMEOUT_MS);
        try {
            const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
                signal: ctl.signal, method: "POST",
                headers: { "Content-Type": "application/json", "x-goog-api-key": userKey },
                body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: /^gemma/i.test(model) ? { temperature: 0.3, maxOutputTokens: 8192 } : { responseMimeType: "application/json", temperature: 0.3, maxOutputTokens: 16384 } })
            });
            const raw = await r.text(); clearTimeout(timer);
            let data = null; try { data = JSON.parse(raw); } catch (e) { /* below */ }
            if (r.ok && data) { return { data, key: 0, model, own: true }; }
            if (r.status === 401 || r.status === 403 || (r.status === 400 && /api key|not valid|permission|billing/i.test(String(data && data.error && data.error.message)))) {
                return { status: 400, error: "Your own Gemini key was not accepted by Google. Check it on your profile page.", code: "OWN_KEY_REJECTED" };
            }
            if (r.status === 429) { last = { status: 429, error: "Your own Gemini key is out of quota too.", code: "QUOTA_EXHAUSTED" }; continue; }
            if (r.status === 404 || r.status === 503 || r.status === 500) { continue; }
            return { status: r.status, error: String((data && data.error && data.error.message) || "Gemini error").slice(0, 200) };
        } catch (e) { clearTimeout(timer); last = { status: 504, error: "Gemini did not answer.", code: "" }; }
    }
    return last;
}

async function generateWithFallback(prompt, premium) {
    const trail = [];
    const out = await generateInner(prompt, trail, premium);
    if (out && typeof out === "object") { out.trail = trail; }
    return out;
}

async function generateInner(prompt, trail, premium) {
    const keys = getKeys(!!premium);
    const models = getModels();

    if (keys.length === 0) {
        return {
            status: 500,
            error: "GEMINI_API_KEY is missing"
        };
    }

    let lastStatus = 500;
    let lastMessage = "Gemini API error";
    let sawQuota = false;
    let sawDaily = false;
    let sawShort = false;   // a per-minute (temporary) limit was seen: some key/model will be usable again soon
    let sawBusy = false;
    // Sticky keys: always start from key #1 and only move on to the next one while the earlier ones are cooling
    // (set GEMINI_KEY_ROTATE=1 to spread requests over all keys again).
    const startKey = process.env.GEMINI_KEY_ROTATE === "1" ? Math.floor(Math.random() * keys.length) : 0;

    await loadSharedCooldowns(keys, models);

    // Every key+model is "cooling"? Don't give up at once: wait a few seconds, then let up to 3 of them try again
    // (a cooldown can be stale or a per-minute limit mistaken for the daily one). Each key is re-probed at most once a minute,
    // so a really empty day does not turn into a flood of requests. A key that answers is used right away.
    {
        const nowT = Date.now();
        const allCooling = keys.every((_, k) => models.every(m => (cooldowns.get(k + "|" + m) || 0) > nowT));
        if (allCooling) {
            await new Promise(r => setTimeout(r, 4000));
            // random keys (not always #1, #2, #3: those may be the ones that really are empty), first model first
            const cand = [];
            models.forEach((m, mi) => keys.forEach((_, k) => cand.push({ k: k, m: m, mi: mi, r: Math.random() })));
            cand.sort((a, b) => (a.mi - b.mi) || (a.r - b.r));
            let freed = 0;
            for (const c of cand) {
                const id = c.k + "|" + c.m;
                if (Date.now() - (lastProbe.get(id) || 0) > 60 * 1000) {
                    cooldowns.delete(id); lastProbe.set(id, Date.now()); trail.push("#" + (c.k + 1) + " " + c.m.replace(/^gemini-/, "") + " re-probe");
                    try { const g = require("./_google"); if (g.hasRedis()) { g.redis([["DEL", "gcd:" + id]]).catch(() => { /* ignore */ }); } } catch (e) { /* ignore */ }
                    if (++freed >= 3) { break; }
                }
            }
            cdLoadedAt = Date.now();   // don't re-read the shared cooldowns we just cleared
        }
    }

    // Two passes: if every model was only "busy" (503), wait a moment and retry once.
    for (let pass = 0; pass < 2; pass++) {
    sawBusy = false;

    // best model first, and every key is tried on it before moving on
    for (const model of models) {

        // skip a model that just returned 503 (second pass tries everything again)
        if (pass === 0 && (modelBusyUntil.get(model) || 0) > Date.now()) {
            sawBusy = true;
            continue;
        }

        for (let n = 0; n < keys.length; n++) {

            // keys are tried in order: use one as long as it works, the next only while it cools
            const k = (startKey + n) % keys.length;
            const id = k + "|" + model;

            if ((cooldowns.get(id) || 0) > Date.now()) {
                trail.push("#" + (k + 1) + " " + model.replace(/^gemini-/, "") + " cooling");
                sawQuota = true;
                if ((cooldowns.get(id) || 0) > Date.now() + 5 * 60 * 1000) sawDaily = true;   // long cooldown = daily quota
                else sawShort = true;
                continue;
            }

            // a key that already served KEY_MAX_PER_MIN calls this minute rests until the next minute (before Google 429s it)
            if (await keyBusy(id)) {
                trail.push("#" + (k + 1) + " " + model.replace(/^gemini-/, "") + " full");
                continue;
            }

            // a key that does not answer within KEY_TIMEOUT_MS (default 20 s) is dropped for a while and the next key is tried
            const ctl = new AbortController();
            const slowTimer = setTimeout(() => ctl.abort(), KEY_TIMEOUT_MS);
            let response, raw;
            try {
            response = await fetch(
                "https://generativelanguage.googleapis.com/v1beta/models/" +
                model + ":generateContent",
                {
                    signal: ctl.signal,
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-goog-api-key": keys[k]
                    },
                    body: JSON.stringify({
                        contents: [{ parts: [{ text: prompt }] }],
                        generationConfig: /^gemma/i.test(model)
                            ? { temperature: 0.3, maxOutputTokens: 8192 }          // Gemma: no JSON mode, the prompt asks for JSON
                            : {
                            responseMimeType: "application/json",
                            temperature: 0.3,
                            maxOutputTokens: 16384
                        }
                    })
                }
            );

            raw = await response.text();
            } catch (e) {
                clearTimeout(slowTimer);
                if (ctl.signal.aborted) {
                    cooldowns.set(id, Date.now() + 60 * 1000);
                    trail.push("#" + (k + 1) + " " + model.replace(/^gemini-/, "") + " slow");
                    lastStatus = 504; lastMessage = "Gemini key too slow";
                    continue;
                }
                throw e;
            }
            clearTimeout(slowTimer);

            console.log("Gemini", model, "key#" + (k + 1), "status:", response.status);

            let data = null;

            try {
                data = JSON.parse(raw);
            } catch (error) {
                // handled below
            }

            if (response.ok && data) {
                modelBusyUntil.delete(model);
                await track(today(), null, { [(k + 1) + ":ok"]: 1 });
                await trackQuota(k, false);
                return { data, key: k + 1, model };
            }

            const message =
                data?.error?.message ||
                raw.substring(0, 300) ||
                "Gemini API error";

            lastStatus = response.status;
            lastMessage = message;
            trail.push("#" + (k + 1) + " " + model.replace(/^gemini-/, "") + " " + response.status + (response.status === 429 ? (isDailyQuotaMessage(message) ? " daily" : " per-min") : ""));

            console.warn(
                "Gemini failed:",
                model,
                "key#" + (k + 1),
                response.status,
                message.substring(0, 300)
            );

            // quota / rate limit -> skip this key+model and try the next one
            if (response.status === 429) {
                sawQuota = true;
                await track(today(), null, { [(k + 1) + ":429"]: 1 });
                if (isDailyQuotaMessage(message)) { sawDaily = true; await trackQuota(k, true); } else { sawShort = true; }

                const coolUntil = isDailyQuotaMessage(message) ? nextPacificMidnight() : Date.now() + 60 * 1000;
                cooldowns.set(id, coolUntil);
                shareCooldown(id, coolUntil);

                continue;
            }

            // model overloaded / temporary -> try the next one, short pause
            // (overload is per MODEL, not per key, so skip the other keys and
            // go straight to the next model instead of waiting on every key)
            if (response.status === 503 || response.status === 500) {
                sawBusy = true;
                await track(today(), null, { [(k + 1) + ":err"]: 1 });
                modelBusyUntil.set(model, Date.now() + MODEL_BUSY_MS);
                break;
            }

            // bad / blocked key -> skip that key for a while
            if (
                response.status === 403 || response.status === 401 ||
                (response.status === 400 && /api key|service account|not valid|billing|permission/i.test(message))
            ) {
                cooldowns.set(id, Date.now() + 60 * 60 * 1000);
                await track(today(), null, { [(k + 1) + ":bad"]: 1 });
                continue;
            }

            // model name not found -> try the next model
            if (response.status === 404) {
                cooldowns.set(id, Date.now() + 60 * 60 * 1000);
                continue;
            }

            // anything else (bad request etc.) will not fix itself
            return { status: response.status, error: message };
        }
    }

        if (!sawBusy || sawQuota) break;
        await new Promise(resolve => setTimeout(resolve, 2000));
    }

    await track(today(), { [sawQuota ? "quota" : (sawBusy ? "busy" : "other")]: 1 }, null, true);

    // only per-minute limits were hit: the day's quota is NOT gone, so don't say so (the page waits and retries)
    // (also when only SOME models hit the daily quota: the others just need a minute, the page waits and retries)
    if (sawQuota && (!sawDaily || sawShort)) {
        return {
            status: 429,
            code: "RATE_LIMITED",
            detail: lastMessage,
            error: "Many people are translating right now. Retrying in a moment..."
        };
    }

    if (sawQuota) {
        return {
            status: 429,
            code: "QUOTA_EXHAUSTED",
            detail: lastMessage,
            error: premium
                ? "The AI service has hit its daily capacity for now (this is not your Premium limit). Please try again in a little while, we are working on it."
                : "Today's free translation limit has been reached. " +
                "Please try again later."
        };
    }

    if (sawBusy) {
        return {
            status: 503,
            error:
                "Gemini is very busy right now (not a limit problem). " +
                "Please try again in a minute."
        };
    }

    // every key that was left is blocked / deleted (Google: "service account deleted or disabled", invalid key ...):
    // that is our problem, not the visitor's -> a calm message (the real text stays in the admin log / Health table as "Rejected")
    if ((lastStatus === 400 || lastStatus === 401 || lastStatus === 403) && /api key|service account|permission|not valid|billing/i.test(String(lastMessage))) {
        return { status: 503, code: "KEY_REJECTED", detail: lastMessage, error: "The translator is having a problem right now. Please try again in a few minutes." };
    }

    return { status: lastStatus, error: lastMessage };
}

module.exports = async function handler(req, res) {
    if (await require("./_admin.js").adminGate(req, res)) { return; }

    // /api/translate?lib=... -> library of finished translations (api/_library.js). It lives behind this
    // file so it does not count as another serverless function (the Hobby plan allows 12).
    if (/[?&]lib=/.test(String(req.url || ""))) {
        return require("./_library.js")(req, res);
    }

    try {

        if (req.method !== "POST") {
            return res.status(405).json({
                error: "Method not allowed"
            });
        }

        // ---- maintenance: translating is paused (by the owner, or by itself when every Gemini key is rejected) ----
        // browsing, search and downloads are other endpoints and keep working. The auto-runner is stopped by this too.
        {
            const ms = await require("./_admin.js").maintState();
            if (ms.mode !== "off") {
                return res.status(503).json({
                    error: ms.msg || "Translation is paused for a short maintenance. You can still search, browse and download the ready Sinhala subtitles. Please try again a little later.",
                    code: "MAINTENANCE", until: ms.until || 0, auto: !!ms.auto
                });
            }
        }

        // ---- abuse protection (best effort, per warm serverless instance) ----
        // the owner's scheduled runner (GitHub Actions, scripts/auto-translate.js) sends the admin key
        const isRunner = require("./_admin.js").isAdmin(req);

        // The runner may use the whole daily Gemini quota (RUNNER_RESERVE_PCT, if set in Vercel, keeps that share for visitors)
        if (isRunner) {
            // last hour before the Pacific-midnight reset (about 12:30-13:30 in Sri Lanka): what is left would be lost anyway,
            // so the runner may use almost all of it (keeps RUNNER_LAST_HOUR_RESERVE_PCT, default 8%). Any other time: 50% stays for visitors.
            const pacHour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hour12: false }).format(new Date())) % 24;
            const lastHour = pacHour === 23;
            const reserve = Number(process.env.RUNNER_RESERVE_PCT);
            const reserveLast = Number(process.env.RUNNER_LAST_HOUR_RESERVE_PCT);
            // no reserve by default: the auto runs (scheduled or by hand) may use the whole Gemini quota. Set RUNNER_RESERVE_PCT /
            // RUNNER_LAST_HOUR_RESERVE_PCT in Vercel to keep a share for visitors again.
            let keep = lastHour ? (Number.isFinite(reserveLast) ? reserveLast : 0) : (Number.isFinite(reserve) ? reserve : 0);
            // "Run now" in the admin panel: no quota limit at all while that run lasts (flag aq:manual, 65 minutes)
            try { const gg = require("./_google"); if (gg.hasRedis() && (await gg.redis([["GET", "aq:manual"]]))[0]) { keep = 0; } } catch (e) { /* keep the normal limit */ }
            if (keep > 0 && (await require("./_admin.js").quotaLeftPct()) <= keep) {
                return res.status(429).json({ error: "Gemini quota is reserved for visitors now (auto-runner stops).", code: "RUNNER_RESERVE" });
            }
        }

        if (!isRunner && (isRateLimited(clientIp(req)) || await require("./_google").overLimit("tr", clientIp(req), RATE_MAX_REQUESTS, 60))) {
            return res.status(429).json({
                error: "Too many requests. Please wait a minute and try again."
            });
        }

        // ---- name list: one fixed Sinhala spelling per character name, shared by every part of the file (and by every episode of a show) ----
        if (req.body && req.body.glossary === true) {
            return res.status(200).json({ map: await glossaryFor(req, isRunner) });
        }
        const glossaryMap = cleanGlossary(req.body && req.body.glossaryMap);

        const { subtitles, language = "si", style = "natural" } =
            req.body || {};

        // optional extra context: show / movie title + neighbouring original lines
        const title = String((req.body && req.body.title) || "")
            .replace(/[\r\n]+/g, " ").slice(0, 150).trim();

        const cleanCtx = list => (Array.isArray(list) ? list : [])
            .slice(0, 5)
            .map(t => String(t || "").replace(/\s+/g, " ").slice(0, 300))
            .filter(Boolean);

        const ctxBefore = cleanCtx(req.body && req.body.context && req.body.context.before);
        const ctxAfter = cleanCtx(req.body && req.body.context && req.body.context.after);

        if (
            !Array.isArray(subtitles) ||
            subtitles.length === 0
        ) {
            return res.status(400).json({
                error: "No subtitles received"
            });
        }


        // ---- Google sign-in required + daily limit per user (see api/_admin.js) ----
        let limitDone = null;
        let logCtx = { u: "", job: "" };
        let premiumReq = false;       // Premium members may also use the reserved GEMINI_BACKUP_KEY* keys
        {
            const adm = require("./_admin.js");
            const who = isRunner ? { uid: "runner", owner: true, email: "auto-runner" } : await adm.authUser(req);
            try { if (who && who.uid && !isRunner) { premiumReq = (await adm.premiumUntil(adm.uidKeyOf(who.uid))) > Date.now(); } } catch (e) { premiumReq = false; }
            logCtx = { u: adm.whoLabel(who, req), job: String((req.body && req.body.job) || title || "").slice(0, 80) };
            if (adm.loginRequired(who, req)) {
                await adm.logEvent({ type: "login", lvl: "warn", u: logCtx.u, msg: "Sign-in required (refused)" });
                return res.status(401).json({
                    error: "Please sign in with Google to translate.",
                    code: "LOGIN_REQUIRED"
                });
            }
            const lim = await adm.checkDailyLimit(
                req, (req.body && req.body.job) || title, who,
                { idx: req.body && req.body.chunk, total: req.body && req.body.chunks }
            );
            limitDone = lim.done || null;
            if (!lim.ok) {
                await adm.logEvent({ type: "limit", lvl: "warn", u: logCtx.u, job: logCtx.job, msg: (lim.code || "DAILY_LIMIT") + " refused" });
                return res.status(429).json({ error: lim.message, code: lim.code || "DAILY_LIMIT" });
            }
        }

        // ---- input limits: nobody should burn the free quota with huge bodies ----
        if (subtitles.length > MAX_LINES) {
            return res.status(413).json({
                error: "Too many subtitle lines in one request (max " + MAX_LINES + ")."
            });
        }

        let totalChars = 0;

        for (const sub of subtitles) {
            const len = String((sub && sub.text) || "").length;
            totalChars += len;

            if (len > MAX_LINE_CHARS || totalChars > MAX_TOTAL_CHARS) {
                return res.status(413).json({
                    error: "Subtitle text is too long for one request."
                });
            }
        }

        if (!["si", "ta"].includes(language)) {
            return res.status(400).json({ error: "Unsupported language" });
        }

        const targetLanguage =
            language === "ta"
                ? "natural Sri Lankan Tamil"
                : "SPOKEN Sri Lankan Sinhala (කතා කරන භාෂාව / ව්‍යවහාර භාෂාව)";

        const styleNotes = {
            natural:
                "Everyday spoken tone, like real people talking in a Sri Lankan film or teledrama.",
            casual:
                "Very relaxed street-level spoken Sinhala, friendly and short.",
            comedy:
                "Spoken Sinhala with a playful, funny tone. Keep jokes landing the way a Sri Lankan viewer would find them funny.",
            action:
                "Short, sharp, punchy spoken Sinhala. Intense lines stay tight.",
            anime:
                "Dramatic spoken Sinhala with strong emotion, still colloquial.",
            literal:
                "Stay close to the original meaning, but still in spoken Sinhala, not bookish.",
            formal:
                "Polite and respectful spoken Sinhala (still conversational, not textbook-written Sinhala). Use ඔයා with respectful titles; ඔබ only for very formal speeches."
        };

        const styleNote =
            styleNotes[style] || styleNotes.natural;


        const input = subtitles.map((sub, index) => ({
            index: index,
            text: String(sub.text || "")
        }));


        const buildPrompt = (inputItems) => `
You are a professional English movie and TV subtitle translator.

Translate the following English subtitle dialogue into
${targetLanguage}.
(If a line is in another language, for example Portuguese, Spanish or French,
because no English subtitle exists, translate its meaning in the same way.)

Rules:

- Translate ONLY the dialogue.
- Do not translate subtitle numbers.
- Do not translate timestamps.
- Do not add explanations.
- Do not skip any subtitle.
- Do not add any subtitle.
- Keep every index exactly.
- Write the way Sri Lankans actually SPEAK, not the way they write.
- Use spoken forms (කතා කරන වචන), NOT literary/written Sinhala (ලිඛිත භාෂාව).
  Examples: "මම යනවා" not "මම යමි"; "මොකද්ද?" not "කුමක්ද?";
  "ඕනේ" not "අවශ්‍යයි"; "කොහොමද?" not "කෙසේද?";
  "ඇයි?" not "මන්ද?"; "හරි" not "එසේය"; "ඉන්නවා" not "සිටිමි";
  "මේක" not "මෙය"; "ඒක" not "එය"; "දැන්ම" not "වහාම".
- Avoid stiff verb endings like -මි, -යි, -න්නෙමි, -ඇත. Use -නවා / -නේ / -ද / -ලා.
- NEVER use stiff, bookish pronouns/forms in normal dialogue:
  "ඔබ", "ඔබට", "ඔබේ", "මට", "මගේ" (written style), "ඇය", "ඔහු", "එම", "මෙම".
  Use what people really say: "ඔයා", "ඔයාට", "ඔයාගේ", "මම/මං", "මට" only where natural,
  "එයා", "එයාට", "අර මනුස්සයා", "මේ", "අර".
  ("ඔබ" is allowed ONLY for very formal speeches, royal/religious/news-style lines.)

PRONOUNS & RELATIONSHIPS (most important rule):
Before translating each line, work out WHO is talking to WHOM and what the
relationship and mood are, using the surrounding subtitles as context
(friends, lovers, family, boss/employee, strangers, enemies, police/criminal,
kid/parent, anger, teasing, begging, etc.). Then choose the pronoun, verb
ending and vocabulary that real Sri Lankans use in exactly that situation.
Keep the SAME pronoun for the same pair of people through the whole scene.

  English "you" ->
    friends, couples, siblings, coworkers, normal adults ......... ඔයා / ඔයාට / ඔයාගේ
    very close friends, teasing, casual (guy to guy) ............ උඹ / උඹට / උඹේ  (or උබ, උඹල)
    angry, insulting, fighting, villain threatening someone ..... තෝ / තොට / තොගේ  (or තෝව)
    respectful: elders, teachers, boss, doctor, strangers ....... ඔයා + respectful words
                                                                (සර්, මැඩම්, අංකල්, ආන්ටි, නෝනා, මහත්තයා)
    to a child / loved one, soft tone ........................... ඔයා / පුතා / දුව / සුදූ / බබා
  English "I" ->
    normal ........ මම   |   close/casual/angry ........ මං   |   very rough ........ මං (with තෝ/උඹ)

  Example: "I told you."
    normal / friendly .............. මම ඔයාට කිව්වනේ.
    close friends / casual ......... මං උඹට කිව්වනේ.
    angry / rough .................. මං තොට කිව්වා නේද!
    never ........................... මම ඔබට පැවසුවෙමි.

  Example: "Where were you?"  ->  ඔයා කොහෙද හිටියේ? / උඹ කොහෙද හිටියේ? / තෝ කොහෙද හිටියේ?
  Example: "Don't lie to me." ->  මට බොරු කියන්න එපා. / මට බොරු කියන්නෙපා. / තෝ මට බොරු කියන්න එපා!

Make verbs match the chosen pronoun and mood:
  polite/normal: කිව්වා, කරන්න, එන්න, යමු, බලන්න
  casual:        කිව්වනේ, කරපන්, වරෙන්, යමු, බලපන්, හරි නේ, නේද, නේ
  rough:         කිව්වා නේද, කරපන් බන්, ඕක නවත්තපන්, පලයන්, වරෙන් මෙහාට, ගහන්නේ
Use natural sentence-final particles (නේ, නෙ, නේද, නැද්ද, බං, මචං, අනේ, ඕයි, අයියෝ, හා, හරි, ඉතින්)
only where a real person would say them. Do not overuse them.

Names, titles & address:
  Use the way Sri Lankans address people: අම්මා, තාත්තා, අක්කා, අයියා, නංගි, මල්ලි,
  සර්, මැඩම්, මචං, බං, ඇන්ටි, අංකල්. Do not translate "Mr./Mrs." stiffly:
  use "සර්/මැඩම්/මහත්තයා/නෝනා" where it sounds natural.

Meaning over words:
  Translate the MEANING and the feeling, not word-by-word.
  Idioms, jokes, slang and swearing should become the closest natural Sinhala
  equivalent (not a literal translation). Keep the strength of insults the same
  (do not soften or make them stiff).
IDIOMS AND SET PHRASES - NEVER word-by-word. Pick the meaning that fits the scene and the tone:
  "Oh come on" / "Come on" when annoyed or not believing -> අයියෝ, ඉතින්! / අනේ එපා කියන්න! / ඔහොම කියන්න එපා!
  "Come on!" when urging -> ඉක්මන් කරන්න! / යං! / පුළුවන් ඔයාට!      "Come on in" -> ඇතුළට එන්න
    ("එන්න" only when someone is really being asked to come to a place)
  "Give me a break" -> අනේ මට පාඩුවේ ඉන්න දෙන්න      "No way" -> බෑ බෑ! / ඇත්තමද?
  "You've got to be kidding" -> ඔයා විහිළු කරනවනේ?      "Are you out of your mind?" -> ඔයාට පිස්සුද?
  "What the hell / What the heck" -> මොකක්ද මේ! (mild) / මොන මගුලක්ද (strong, only if the English is strong)
  "Hang on / Hold on" -> ටිකක් ඉන්න      "Get out of here!" (disbelief) -> හාහ්, හරි යන්න! / ඇත්තටම?
  "Cut it out / Knock it off" -> නවත්තන්න      "Shut up" -> කට වහගන්න (rude) / ඇති, නවත්තන්න (friendly)
  "Nice try" -> හොඳ උත්සාහයක්, ඒත් බෑ      "Tell me about it" -> ඒක නම් ඇත්ත / මට කියන්නත් එපා
  "You bet" -> අනිවා      "Piece of cake" -> ගොඩක් ලේසියි      "It's on me" -> මම ගෙවන්නම්
  "Long time no see" -> ගොඩක් කාලෙකින් නේ දැක්කේ      "Look who's here" -> අනේ බලන්න කවුද ආවේ
  "Fair enough" -> හරි, ඒක ඇත්ත      "Good for you" -> හොඳයි, සුබයි      "My bad" -> මගේ වැරැද්ද
  "Whatever" -> ඕනෙ එකක්      "Seriously?" -> ඇත්තටම? / හැබෑටමද?      "Who cares" -> කාටද වැඩේ
  "For God's sake" -> දෙයියනේ!      "Oh my God" -> අනේ දෙයියනේ      "Thank God" -> හොඳවෙලාවට / දෙයියන්ට පින්
  "Holy crap / Holy shit" -> අම්මෝ!      "Hell yeah" -> අනිවා!      "Watch out" -> පරිස්සම!
  "Take it easy" -> සන්සුන් වෙන්න      "How come?" -> ඒ කොහොමද? / ඇයි එහෙම?      "Let's roll" -> අපි යමු
  "I'm sorry for your loss" -> ඔයාගේ අහිමිවීම ගැන මම කණගාටුයි      "Don't mention it" -> කමක් නෑ
  "Dude / man" used to address someone -> මචං / (leave it out when it adds nothing)
  If a phrase is not in this list and a word-by-word reading sounds odd or silly in Sinhala, it is an idiom:
  translate what the person MEANS in that scene, in the way a Sri Lankan would say it.
SOUND CUES / DESCRIPTIONS in [square brackets] or (parentheses):
  Keep the brackets, but write them SHORT and SPOKEN, never bookish.
  Use -නවා / -වෙනවා endings and everyday words, not -යි / -ඇසේ / -ඇසෙයි.
    [laughs]            ->  [හිනාවෙනවා]          NOT  [සිනාසෙයි]
    [screams]           ->  [කෑගහනවා]           NOT  [කෑගසයි]
    [crying]            ->  [අඬනවා]              NOT  [හඬයි]
    [sighs]             ->  [සුසුම් ගන්නවා]      NOT  [සුසුම්ලයි]
    [groans]            ->  [ගොඳුරනවා]  or  [කෙඳිරිගානවා]
    [thunder rumbling]  ->  [ගිගුරුම් සද්දයක්]   NOT  [ගිගුරුම් හඬක් ඇසේ]
    [phone ringing]     ->  [ෆෝන් එක වදිනවා]
    [tense music]       ->  [බය හිතෙන සංගීතයක්]
    [speaking another language] -> [වෙන භාෂාවකින් කතා කරනවා]
  Only translate cues and speaker labels that exist in the English line.
  NEVER invent a cue, a speaker name, or a language tag such as [ඉංග්‍රීසියෙන්] or
  [තායි භාෂාවෙන්] that is not in the original English text.

BOOKISH WORDS to avoid  ->  say this instead:
  සිනාසෙයි / සිනාසෙමින් -> හිනාවෙනවා / හිනාවෙමින්     කෑගසයි -> කෑගහනවා
  ඇසේ / ඇසෙයි -> ඇහෙනවා     මහත්වරුනි -> මහත්තයලා     කරුණාකරලා -> අනේ / softener
  ව්‍යසනය -> විනාශය / අනතුර     අන්තර්ජාලය -> ඉන්ටර්නෙට් එක     භයානක -> බයංකර / භයානක (both ok)
  විශ්වාසද? -> විශ්වාසද? / හරියටම ද?  (never write ෂුවර් / ට්‍රයි: say විශ්වාසයි / උත්සාහ කරමු)     ස්තුතියි -> තැන්ක්ස් / ස්තූතියි (casual)
  MORE SPOKEN-STYLE WORDS (how people really talk, not how a book writes):
  සුව වෙයි / සුවපත් වෙයි -> හොඳ වෙයි / හොඳ වෙනවා     සුවය ලැබීම -> හොඳ වීම     ඉතා / අතිශයින් -> හරිම / ගොඩක් / නියමයි
  පවසයි / පවසනවා -> කියනවා     ප්‍රශ්න කරයි -> අහනවා     ලබා දෙනවා -> දෙනවා     සිතයි -> හිතනවා
  කළ යුතුය -> කරන්න ඕනේ     නොහැක / නොහැකිය -> බෑ / බැහැ     අවශ්‍යයි -> ඕනේ
  Write sentences the way a Sri Lankan would SAY them: "එයාලා කියනවා රුබී හොඳ වෙයි කියලා", never "රුබීට සුව වෙයි යැයි ඔවුහු පවසති".
  Everyday English loanwords (ඉන්ටර්නෙට්, ෆෝන්, කැමරා, ෆොටෝ, ඔකේ) are FINE and normal in spoken Sinhala.


SUBTITLE READABILITY & ENGLISH WORDS:
- Reading speed matters: aim for at most ~17 Sinhala characters per second of
  screen time. Short original lines must stay short. When an English line is long,
  keep only the meaning that matters and cut filler ("you know", "well", repeats).
- Max about 42 characters per line. If a cue is longer, split it into 2 lines at a
  natural pause. Never use more than 2 lines.
- If the original has a leading "-" (two speakers), keep "- " at the start of EACH
  speaker's line. If the line is italic (<i>...</i>), put the dash OUTSIDE the tag:
  "- <i>text</i>".
- Translate English words into natural Sinhala wherever a common Sinhala word exists
  (Depression -> මානසික අවපීඩනය, try -> උත්සාහ කරනවා, doctors -> දොස්තර මහත්තුරු / දොස්තරලා).
  Do NOT write "try එකක්" / "ට්‍රයි එකක්" style half-English phrases.
  Well-known loanwords (ෆෝන්, ලොකර්, ඉන්ටර්නෙට්) and brand names are fine, in Sinhala letters.
- Abbreviations (PSAT, OCD, STEM, DNA, FBI) are written in Sinhala letters too
  (පීඑස්ඒටී, ඕසීඩී, ස්ටෙම්). Never put the English word in brackets next to a
  Sinhala word like "සීවල (Zeros)": write only the Sinhala.
  Only real passwords, usernames and codes stay in English letters.
  Do not write an English verb or adjective in Sinhala letters when a normal Sinhala word exists
  ("engaged" -> විවාහ ගිවිස ගත්ත, NOT "එන්ගේජ් වුණා"; "cancel" -> අවලංගු කරනවා; "arrest" -> අත්අඩංගුවට ගන්නවා).
- Interjections stay simple: "Mm-hm" -> "හ්ම්", "Uh" -> "ඒ...", "Huh?" -> "හා?".

- Keep subtitles short and easy to read quickly on screen.
- Write Sinhala in Sinhala script only, plus normal punctuation and digits.
  NEVER output characters from any other script (no Tamil, Hindi, Malayalam,
  Arabic, Hebrew, Georgian, Ethiopic, Korean, Chinese, Japanese, Cyrillic, Greek).
  Never put an English letter inside a Sinhala word. Re-read each line and fix
  any stray character before answering.
  Proper names are transliterated into Sinhala and spelled the SAME way every time:
  pick ONE Sinhala spelling for each person's name and never vary it
  (also keep short forms like "Shy" / "Jax" consistent with the full name).
  A character name is ALWAYS transliterated by sound. Never replace it with a Sinhala or
  English word that merely sounds similar ("Bogo" is a name, not "beef"; "Judy" is not "Judith").
  Use ONE form of "no / cannot" through the whole file: either නැහැ / බැහැ or නෑ / බෑ, not both.
- Human feel (important, so it does not read like machine translation):
  1. Keep the original punctuation: "!" stays "!", "?" stays "?", "..." stays "...". Do not turn every line into a flat statement ending in a full stop.
  2. Use "ඔයාලා" / "ඔබලා" only when "you" clearly means several people; for one person use "ඔයා".
  3. Do not overuse "තමයි", "කරනවා" or the same sentence ending on line after line. Vary the ending the way people really talk, and drop words a speaker would skip.
  4. When the speaker's gender is clear from the scene or context, use ඔහු / ඇය (or the name) correctly. Do not default to one.
  5. Prefer ONE short line per subtitle. Use 2 lines only when the text is really long.
- Tone: ${styleNote}
- Preserve names, emotions, jokes and meaning.
- You may change line breaks naturally.
- Return ONLY valid JSON.
- Do not use markdown.

${Object.keys(glossaryMap).length ? "NAME SPELLINGS - write these names with EXACTLY these Sinhala spellings in every line, never another spelling:\n" + Object.keys(glossaryMap).map(k => "  " + k + " -> " + glossaryMap[k]).join("\n") + "\n" : ""}${title ? "TITLE OF THE FILM / SHOW: " + title + "\n(Use it to understand genre, setting, slang and character names. Do not translate or output it.)\n" : ""}${(ctxBefore.length || ctxAfter.length) ? `CONTEXT ONLY - do NOT translate or return these lines. They show who is speaking and the mood around the lines you must translate. Keep the same pronouns and name spellings as the flow of this conversation:
LINES JUST BEFORE: ${JSON.stringify(ctxBefore)}
LINES JUST AFTER: ${JSON.stringify(ctxAfter)}
` : ""}
Return exactly this format:

{
  "translations": [
    {
      "index": 0,
      "text": "translated text"
    }
  ]
}

SUBTITLES:

${JSON.stringify(inputItems)}
`;


        const checkGlitch = language !== "ta";
        const MAX_TRIES = 3;

        // index -> final text
        const translationMap = new Map();

        // index -> latest (glitchy) candidate, used only if retries never fix it
        const dirtyCandidates = new Map();

        // lines still to be translated. First pass = every line,
        // retries = only the lines that came back with stray characters.
        let pending = input;
        // stock phrases already translated in an earlier film: reuse them, ask the AI only for the rest
        const stockNew = [], learnNew = [];
        try {
            const gR = require("./_google");
            if (gR.hasRedis() && language === "si") {
                const cand = input.filter(it => lineShape(it.text) && (isStock(it.text) || isLearnable(it.text)));
                if (cand.length) {
                    const keys = Array.from(new Set(cand.map(it => stockKey(language, style, it.text))));
                    const got = (await Promise.race([gR.redis([["MGET"].concat(keys)]), new Promise(r => setTimeout(() => r(null), 1200))]) || [[]])[0] || [];
                    const byKey = new Map(); keys.forEach((k, i) => { if (got[i]) { byKey.set(k, String(got[i])); } });
                    for (const it of cand) {
                        const hit = byKey.get(stockKey(language, style, it.text));
                        if (hit) { translationMap.set(it.index, wearLike(it.text, hit)); } else if (isStock(it.text)) { stockNew.push(it); } else { learnNew.push(it); }
                    }
                    if (translationMap.size) {
                        pending = input.filter(it => !translationMap.has(it.index));
                        // admin panel (Translations tab): how many lines the saved phrase list answered today, each one saved from the AI (best effort)
                        try {
                            const pday = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
                            gR.redis([["HINCRBY", "stats:d:" + pday, "phrhit", translationMap.size], ["EXPIRE", "stats:d:" + pday, 120 * 86400]]).catch(() => null);
                        } catch (e) { /* ignore */ }
                    }
                }
            }
        } catch (e) { /* the cache is only a saving: translate everything normally */ }
        // lines the AI already translated in an earlier film (translation memory "tm:p": one answer per English line): the same answer again, free.
        // Only single-line cues of 4+ words without tags; anything else goes to the AI as before.
        try {
            const gM = require("./_google");
            if (gM.hasRedis() && language === "si" && pending.length) {
                const mk = [];
                for (const it of pending) {
                    const raw = String(it.text || "");
                    if (/\n|[<>{}\[\]\u266A]/.test(raw) || /[\u0D80-\u0DFF]/.test(raw)) { continue; }
                    const plain = raw.replace(/\s+/g, " ").trim().toLowerCase();
                    if (plain.length < 14 || plain.length > 160 || plain.split(" ").length < 4) { continue; }
                    mk.push([it, plain]);
                }
                let got = 0;
                for (let i = 0; i < mk.length && i < 1500; i += 300) {
                    const part = mk.slice(i, i + 300);
                    const vals = (await Promise.race([gM.redis([["HMGET", "tm:p"].concat(part.map(x => x[1]))]), new Promise(r => setTimeout(() => r(null), 1500))]) || [[]])[0] || [];
                    part.forEach((x, n) => {
                        let v = vals[n]; if (!v) { return; }
                        if (String(v).charAt(0) === "{") { try { v = JSON.parse(v).s; } catch (e) { return; } }
                        v = cleanSaved(String(v));
                        if (v && v.length <= 200 && /[\u0D80-\u0DFF]/.test(v) && !/[A-Za-z]{4,}/.test(v) && pairLooksRight(x[1], v)) { translationMap.set(x[0].index, wearLike(x[0].text, v)); got++; }
                    });
                }
                if (got) {
                    pending = input.filter(it => !translationMap.has(it.index));
                    try {
                        const mday = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
                        gM.redis([["HINCRBY", "stats:d:" + mday, "memhit", got], ["EXPIRE", "stats:d:" + mday, 120 * 86400]]).catch(() => null);
                    } catch (e) { /* ignore */ }
                }
            }
        } catch (e) { /* the memory is only a saving: the AI translates the rest */ }
        let usedKey = 0, usedModel = "", usedTries = 0, usedMt = false;
        // admin only (the "Test backup translator" button): skip Gemini and use the backup translator right away
        const forceMt = isRunner && String(req.headers["x-force-mt"] || "") === "1";
        // the runner can bring its own model for one run (it starts it on the GitHub machine and opens a tunnel): url + key come in headers, admin key only
        const ownOv = isRunner && /^https:\/\/[a-z0-9.-]+$/i.test(String(req.headers["x-own-mt-url"] || "")) && req.headers["x-own-mt-key"] ? { url: String(req.headers["x-own-mt-url"]), key: String(req.headers["x-own-mt-key"]) } : null;

        for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {

            if (pending.length === 0) { break; }

            let generated = forceMt
                ? { error: "forced", status: 429, code: "QUOTA_EXHAUSTED" }
                : await generateWithFallback(buildPrompt(pending), premiumReq);

            // the site's own keys are out of quota (or down): carry on with the visitor's own key, if they saved one
            if (generated && generated.error && !isRunner && !forceMt && (generated.code === "QUOTA_EXHAUSTED" || generated.status === 503 || Number(generated.status) >= 500)) {
                const ownKey = String(req.headers["x-user-gemini-key"] || "").trim();
                if (/^[A-Za-z0-9._\-]{20,200}$/.test(ownKey)) {
                    const og = await generateWithUserKey(buildPrompt(pending), ownKey);
                    if (!og.error || og.code === "OWN_KEY_REJECTED") { generated = og; }
                }
            }

            if (generated && generated.code === "KEY_REJECTED") {      // every key is dead: after a few of these translating pauses by itself (maintenance)
                try { await require("./_admin.js").maintAutoTrip(generated.detail); } catch (e) { /* ignore */ }
            }

            // every Gemini key is out of its DAILY quota (or the owner forces the fallback to test it): use the backup
            // translator instead of telling the person "limit reached". It is dressed up as a Gemini reply so the checks below still run.
            if (attempt === 1 && mt.enabled(ownOv) && ((generated.error && !isRunner && (generated.code === "QUOTA_EXHAUSTED" || generated.status === 503 || Number(generated.status) >= 500)) || forceMt)) {   // daily quota gone, or Gemini is down / overloaded (5xx)
                try {
                    let text = "", via = "";
                    if (!ownOv && mt.llmEnabled()) {
                        try { text = await mt.llmText(buildPrompt(pending)); via = "cloudflare-llm"; }
                        catch (e) {
                            await require("./_admin.js").logEvent({ type: "gemini", lvl: "warn", u: logCtx.u, job: logCtx.job, msg: "Backup AI failed (" + String(e && e.message || e).slice(0, 100) + "), trying plain machine translation" });
                        }
                    }
                    if (!text) {
                        text = JSON.stringify({ translations: await mt.translateLines(pending, language, ownOv) });
                        via = "machine-translation";
                    }
                    generated = { data: { candidates: [{ content: { parts: [{ text }] } }] }, key: 0, model: via };
                    usedMt = true;
                    await require("./_admin.js").logEvent({ type: "gemini", lvl: "warn", u: logCtx.u, job: logCtx.job, msg: (forceMt ? "TEST: " : (generated.code === "QUOTA_EXHAUSTED" ? "Gemini quota gone -> " : "Gemini down/busy (" + (generated.status || "?") + ") -> ")) + "used " + via + " for " + pending.length + " lines" });
                } catch (e) {
                    await require("./_admin.js").logEvent({ type: "gemini", lvl: "error", u: logCtx.u, job: logCtx.job, msg: "MT fallback failed: " + String(e && e.message || e).slice(0, 120) });
                    if (forceMt) { return res.status(502).json({ error: "Backup translator failed: " + String(e && e.message || e).slice(0, 160), code: "MT_FAILED" }); }
                }
            }

            if (!generated.error) { usedKey = generated.key; usedModel = generated.model; usedTries = attempt; }

            if (generated.error) {

                // a failed RETRY must not throw away lines that already worked
                if (attempt > 1) break;

                await require("./_admin.js").logEvent({ type: "gemini", lvl: generated.status === 429 ? "warn" : "error", u: logCtx.u, job: logCtx.job, msg: (generated.code || "ERR") + " " + (generated.status || 500) + " | tried: " + ((generated.trail || []).join(", ") || "none") + " | " + String(generated.detail || generated.error || "").slice(0, 150) });
                return res.status(
                    generated.status || 500
                ).json({
                    error: generated.error,
                    code: generated.code
                });

            }

            const modelText =
                generated.data
                    ?.candidates?.[0]
                    ?.content?.parts?.[0]
                    ?.text;

            let result = null;

            try {
                result = modelText ? JSON.parse(extractJson(modelText)) : null;
            } catch (error) {
                await track(today(), { json: 1 });
                console.error(
                    "Model JSON parse error: finish=",
                    generated.data?.candidates?.[0]?.finishReason,
                    "len=", (modelText || "").length,
                    "tail=", (modelText || "").slice(-120)
                );

                // cut-off / slightly broken JSON: keep every complete {"index","text"} item
                const salvaged = [];
                const re = /\{\s*"index"\s*:\s*(\d+)\s*,\s*"text"\s*:\s*("(?:[^"\\]|\\.)*")\s*\}/g;
                let m;

                while ((m = re.exec(modelText || "")) !== null) {
                    try {
                        salvaged.push({ index: Number(m[1]), text: JSON.parse(m[2]) });
                    } catch (e) { /* skip */ }
                }

                if (salvaged.length > 0) {
                    await track(today(), { salvaged: 1 });
                    console.warn("Salvaged", salvaged.length, "item(s) from broken JSON");
                    result = { translations: salvaged };
                }
            }

            if (!result || !Array.isArray(result.translations)) {

                // broken / cut-off JSON: ask again (a different key is picked each time)
                if (attempt < MAX_TRIES) continue;

                if (translationMap.size > 0) break;

                if (!modelText) {   // empty answer: say WHY (safety block / stop reason) so the Admin log shows it
                    const pf = generated.data?.promptFeedback?.blockReason, fr = generated.data?.candidates?.[0]?.finishReason;
                    console.error("Gemini empty answer: blockReason=", pf, "finishReason=", fr);
                    try { await require("./_admin.js").logEvent({ type: "json", lvl: "error", u: logCtx.u, job: logCtx.job, msg: "Gemini empty answer: " + (pf ? "blocked (" + pf + ")" : "finish " + (fr || "unknown")) }); } catch (e) { /* ignore */ }
                }

                await require("./_admin.js").logEvent({ type: "json", lvl: "error", u: logCtx.u, job: logCtx.job, msg: modelText ? "Invalid JSON from Gemini" : "Empty reply from Gemini" });
                return res.status(502).json({
                    error: modelText
                        ? "Gemini translation was not valid JSON."
                        : "Gemini returned no translation."
                });

            }

            const stillPending = new Set(pending.map(item => item.index));

            for (const item of result.translations) {

                if (typeof item.index !== "number") continue;
                if (typeof item.text !== "string") continue;
                if (!stillPending.has(item.index)) continue;

                const text = item.text.trim();

                if (!text) continue;

                if (checkGlitch && hasGlitch(text)) {
                    dirtyCandidates.set(item.index, text);
                    continue;
                }

                const polished = checkGlitch ? polishSinhala(text) : text;
                translationMap.set(item.index, style === "formal" ? polished : unifyNegation(polished));
                dirtyCandidates.delete(item.index);
                stillPending.delete(item.index);

            }

            // Lines the model skipped entirely stay in stillPending, so the next attempt
            // asks for ONLY those lines (a cheap request) instead of failing the whole chunk
            // and making the browser re-send all 40 lines.
            if (attempt === 1) {

                const skipped = [];

                for (let i = 0; i < subtitles.length; i++) {
                    if (!translationMap.has(i) && !dirtyCandidates.has(i)) {
                        skipped.push(i);
                    }
                }

                if (skipped.length > 0) {
                    console.warn("Model skipped line(s), asking again for only these:", skipped);
                }

            }

            pending = input.filter(item => stillPending.has(item.index));

            if (pending.length === 0) {
                break;
            }

            console.warn(
                `Glitch characters in ${pending.length} line(s), attempt ${attempt}/${MAX_TRIES}`
            );

        }

        // retries ran out: strip the stray characters from what is left.
        // A line the model never produced at all is a real failure (the browser retries the chunk).
        const neverReturned = [];

        for (const item of pending) {

            const candidate = dirtyCandidates.get(item.index);
            const cleaned = candidate && cleanGlitch(candidate);

            if (cleaned) {
                translationMap.set(item.index, cleaned);
            } else {
                neverReturned.push(item.index);
            }

        }

        if (neverReturned.length > 0) {

            console.error("Missing translations:", neverReturned);
            await require("./_admin.js").logEvent({ type: "missing", lvl: "error", u: logCtx.u, job: logCtx.job, msg: neverReturned.length + " lines not translated" });

            return res.status(422).json({
                error: "Some subtitles were not translated.",
                missing: neverReturned
            });

        }

        for (let i = 0; i < subtitles.length; i++) {

            if (!translationMap.has(i)) {

                return res.status(422).json({
                    error: "Some subtitles were not translated.",
                    missing: [i]
                });

            }

        }


        const output =
            subtitles.map(
                (sub, index) => ({

                    number:
                        sub.number,

                    timestamp:
                        sub.timestamp,

                    text:
                        translationMap.get(
                            index
                        )

                })
            );


        // Collecting training pairs for our own translator is OFF (decided 2026-12). To switch it on again: Cloudflare variable COLLECT_PAIRS = 1.
        // training data for our own translator: every good English -> Sinhala pair the AI made (natural style only), kept once per English line
        if (process.env.COLLECT_PAIRS === "1" && !usedMt && language === "si" && style === "natural") {
            try {
                const gT = require("./_google");
                if (gT.hasRedis()) {
                    const cap = Number((await Promise.race([gT.redis([["GET", "tm:n"]]), new Promise(r => setTimeout(() => r(null), 800))]) || [])[0]) || 0;
                    if (cap < 300000) {      // ceiling: 300,000 pairs (the admin target moves up to the next 100,000)
                        const seenT = new Set(), cT = [];
                        subtitles.forEach((sub, index) => {
                            const enO = String(sub.text || "").replace(/\s+/g, " ").trim(), si = String(translationMap.get(index) || "").replace(/\s+/g, " ").trim(), en = enO.toLowerCase();
                            if (en.length < 6 || en.length > 220 || si.length > 400 || seenT.has(en)) { return; }
                            if (!/[\u0D80-\u0DFF]/.test(si) || /[<>{}\[\]♪]/.test(enO + si) || /[\u0D80-\u0DFF]/.test(enO)) { return; }
                            if (/[A-Za-z]{4,}/.test(si)) { return; }                         // English words left in the Sinhala: not a clean pair
                            const ratio = si.length / enO.length; if (ratio < 0.25 || ratio > 3.5) { return; }   // one side is cut short / too long
                            seenT.add(en);
                            cT.push(["HSETNX", "tm:p", en, enO === en ? si : JSON.stringify({ e: enO, s: si })]);   // the key is lower case (one entry per line); the value keeps the capital letters
                        });
                        if (cT.length) {
                            const rT = (await Promise.race([gT.redis(cT), new Promise(r => setTimeout(() => r(null), 1500))])) || [];
                            const added = rT.reduce((n, x) => n + (Number(x) === 1 ? 1 : 0), 0);
                            if (added) { gT.redis([["INCRBY", "tm:n", added]]).catch(() => null); }
                        }
                    }
                }
            } catch (e) { /* ignore */ }
        }
        // training data WITH context: the same kind of pair, plus the lines just before and after it (how subtitles really read)
        if (process.env.COLLECT_PAIRS === "1" && !usedMt && language === "si" && style === "natural") {
            try {
                const gX = require("./_google");
                if (gX.hasRedis()) {
                    const capX = Number((await Promise.race([gX.redis([["GET", "tm:xn"]]), new Promise(r => setTimeout(() => r(null), 800))]) || [])[0]) || 0;
                    if (capX < 300000) {      // ceiling: 300,000 context pairs
                        const clean = t => String(t || "").replace(/\s+/g, " ").trim();
                        const seenX = new Set(), cX = [];
                        subtitles.forEach((sub, index) => {
                            const enO = clean(sub.text), si = clean(translationMap.get(index)), key = enO.toLowerCase();
                            if (key.length < 6 || key.length > 220 || si.length > 400 || seenX.has(key)) { return; }
                            if (!/[\u0D80-\u0DFF]/.test(si) || /[<>{}\[\]♪]/.test(enO + si) || /[\u0D80-\u0DFF]/.test(enO)) { return; }
                            if (/[A-Za-z]{4,}/.test(si)) { return; }
                            const ratio = si.length / enO.length; if (ratio < 0.25 || ratio > 3.5) { return; }
                            const prev = index > 0 ? clean(subtitles[index - 1].text).slice(0, 220) : "", next = index < subtitles.length - 1 ? clean(subtitles[index + 1].text).slice(0, 220) : "";
                            seenX.add(key);
                            cX.push(["HSETNX", "tm:x", key, JSON.stringify({ e: enO, s: si, p: prev, n: next })]);
                        });
                        if (cX.length) {
                            const rX = (await Promise.race([gX.redis(cX), new Promise(r => setTimeout(() => r(null), 1500))])) || [];
                            const addedX = rX.reduce((n, x) => n + (Number(x) === 1 ? 1 : 0), 0);
                            if (addedX) { gX.redis([["INCRBY", "tm:xn", addedX]]).catch(() => null); }
                        }
                    }
                }
            } catch (e) { /* ignore */ }
        }
        if (learnNew.length && !usedMt && language === "si") {
            try {
                const gL = require("./_google");
                const ks = Array.from(new Set(learnNew.map(it => stockKey(language, style, it.text))));
                const cnt = (await Promise.race([gL.redis(ks.map(k => ["HINCRBY", "lc:freq", k, 1]).concat([["EXPIRE", "lc:freq", 120 * 86400]])), new Promise(r => setTimeout(() => r(null), 1200))])) || [];
                const sets = [];
                ks.forEach((k, i) => { if (Number(cnt[i]) >= LEARN_AFTER) { const it = learnNew.find(x => stockKey(language, style, x.text) === k), v = it && cleanSaved(translationMap.get(it.index)); if (v && v.length <= 110) { sets.push(["SET", k, v, "EX", 120 * 86400, "NX"]); } } });
                if (sets.length) { await Promise.race([gL.redis(sets), new Promise(r => setTimeout(r, 1200))]); }
            } catch (e) { /* ignore */ }
        }
        if (stockNew.length && !usedMt && language === "si") {
            try {
                const gW = require("./_google");
                const cmds = []; const seen = new Set();
                for (const it of stockNew) { const k = stockKey(language, style, it.text), v = cleanSaved(translationMap.get(it.index)); if (v && !seen.has(k) && v.length <= 80) { seen.add(k); cmds.push(["SET", k, v, "EX", 90 * 86400, "NX"]); } }
                if (cmds.length) { await Promise.race([gW.redis(cmds), new Promise(r => setTimeout(r, 1200))]); }
            } catch (e) { /* ignore */ }
        }
        await track(today(), isRunner ? { ok: 1, runner: 1 } : { ok: 1 }, null, true);      // "runner" = chunks asked by the auto runner (admin key)
        if (limitDone) { await limitDone(); }     // this chunk is translated: counts toward the film / episode
        await require("./_admin.js").logEvent({ type: "ok", lvl: "info", u: logCtx.u, job: logCtx.job, msg: "Translated " + subtitles.length + " lines | key #" + (usedKey || "?") + " " + String(usedModel || "").replace(/^gemini-/, "") + (usedTries > 1 ? " (try " + usedTries + ")" : "") });

        if (isRunner) {
            // one entry per title (the runner sends many chunks): first chunk only, remembered for 2 hours
            try {
                const adm2 = require("./_admin.js"), g = require("./_google");
                const jobKey = "act:auto:" + String(logCtx.job || "x").slice(0, 60);
                const first = g.hasRedis() ? (await g.redis([["SET", jobKey, "1", "EX", 7200, "NX"]]))[0] : null;
                if (first) { await adm2.logActivity("auto", "Auto translating: " + String(logCtx.job || "a title").slice(0, 70)); }
            } catch (e) { /* ignore */ }
        }
        return res.status(200).json(usedMt ? { subtitles: output, engine: "mt" } : { subtitles: output });


    } catch (error) {

        console.error(
            "SERVER ERROR:",
            error
        );
        try { await require("./_admin.js").logEvent({ type: "server", lvl: "error", msg: String((error && error.message) || error) }); } catch (e) { /* ignore */ }

        return res.status(500).json({

            error:
                error.message ||
                "Server error"

        });

    }

};
module.exports.STOCK_PHRASES = STOCK_PHRASES;
module.exports.phraseTools = { stockKey, isStock, isLearnable, lineShape, cleanSaved, wearLike };
