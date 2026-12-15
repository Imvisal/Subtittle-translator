/* Timer (cron-job.org / GitHub schedule; was Vercel cron) -> starts the "Auto translate" GitHub workflow.
   GitHub's own schedule is often late or skipped, so Vercel (vercel.json "crons", twice a day) asks GitHub to start it.
   The workflow itself checks that it is the last hour before the Gemini reset and does nothing otherwise.

   Admin panel (x-admin-key), same URL /api/stats?cron=runner :
     &act=start   start a MANUAL run now (ignores the last-hour rule, stops by itself after 60 minutes)
     &act=stop    ask a running job to stop (flag aq:stop, checked by the runner between episodes) and cancel the GitHub run
     &act=status  { running: bool, since } from GitHub; &act=flag  { stop: bool } (read by the runner)

   Env (Vercel):  CRON_SECRET             any long random text; Vercel sends it as "Authorization: Bearer <CRON_SECRET>"
                  GITHUB_DISPATCH_TOKEN   fine-grained GitHub token for the repo with "Actions: Read and write"
                  GITHUB_REPO             optional, default visalhmg123-cell/sinsubz-runner1 */
"use strict";

const crypto = require("crypto");

function same(a, b) {
    const x = crypto.createHash("sha256").update(String(a)).digest(), y = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(x, y);
}

module.exports = async function runnerCron(req, res) {
    const secret = process.env.CRON_SECRET;
    const token = process.env.GITHUB_DISPATCH_TOKEN;
    const got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    const adminOk = require("./_admin.js").isAdmin(req);
    if (!adminOk && !(secret && got && same(got, secret))) { return res.status(401).json({ error: "Unauthorized" }); }
    const act = (String(req.url || "").match(/[?&]act=([a-z]+)/) || [])[1] || "";
    // an outside timer (cron-job.org) holding only CRON_SECRET may start the daily FILMS run and the gap filler as well, nothing else
    const cronActs = ["startfilms", "startgaps"];
    if (act && !adminOk && cronActs.indexOf(act) === -1) { return res.status(401).json({ error: "Unauthorized" }); }
    const timer = !adminOk;                      // started by a timer, not by a person: the normal quota reserve for visitors stays (no "manual" flag)
    const g = require("./_google");

    if (act === "summary" || act === "link") { return require("./_daily.js").adminAct(req, res, act); }

    if (act === "flag") {
        try { const [v, a, o] = await g.redis([["GET", "aq:stop"], ["GET", "aq:all"], ["GET", "aq:only"]]); return res.status(200).json({ stop: !!v, all: !!a, only: o || "" }); } catch (e) { return res.status(200).json({ stop: false, all: false, only: "" }); }
    }

    if (!token) { return res.status(503).json({ error: "GITHUB_DISPATCH_TOKEN is not set" }); }
    const repo = /^[\w.-]+\/[\w.-]+$/.test(process.env.GITHUB_REPO || "") ? process.env.GITHUB_REPO : "visalhmg123-cell/sinsubz-runner1";
    const gh = (path, opt) => fetch("https://api.github.com/repos/" + repo + path, Object.assign({
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "sinsubz-cron", "Content-Type": "application/json" },
        signal: AbortSignal.timeout(8000)
    }, opt || {}));
    // GitHub's own reason is shown with the status, so a 403 / 401 says what is wrong with the token
    const ghMsg = async r => {
        let m = ""; try { m = String((await r.json()).message || "").slice(0, 160); } catch (e) { /* no body */ }
        return "GitHub answered " + r.status + (m ? ": " + m : "") + ((r.status === 403 || r.status === 401) ? ". Check GITHUB_DISPATCH_TOKEN: it must belong to the owner of " + repo + " and have Actions: Read and write on it" : "");
    };
    const active = async () => {
        const out = [];
        for (const wf of ["auto-translate.yml", "auto-films.yml"]) {       // the series run and the separate films run
            for (const st of ["in_progress", "queued"]) {
                const r = await gh("/actions/workflows/" + wf + "/runs?status=" + st + "&per_page=10").catch(() => null);
                if (r && r.ok) { const j = await r.json(); (j.workflow_runs || []).forEach(x => out.push({ id: x.id, since: x.run_started_at || x.created_at, status: x.status })); }
            }
        }
        return out;
    };

    try {
        if (act === "status") {
            const runs = await active();
            return res.status(200).json({ ok: true, running: runs.length > 0, runs });
        }
        if (act === "runlog") {
            // the log of the newest runner run (a live one if any), read from GitHub so the admin page can show it
            let best = null;
            for (const wf of ["auto-translate.yml", "auto-films.yml", "auto-gaps.yml"]) {
                const r = await gh("/actions/workflows/" + wf + "/runs?per_page=3").catch(() => null);
                if (r && r.ok) { const j = await r.json(); (j.workflow_runs || []).forEach(x => { if (!best || String(x.created_at) > String(best.created_at)) { best = x; } }); }
            }
            if (!best) { return res.status(200).json({ ok: true, run: null, text: "" }); }
            const jr = await gh("/actions/runs/" + best.id + "/jobs?per_page=5");
            const jj = jr.ok ? await jr.json() : { jobs: [] };
            const job = (jj.jobs || [])[0];
            let text = "";
            if (job) {
                const lr = await gh("/actions/jobs/" + job.id + "/logs", { signal: AbortSignal.timeout(9000) }).catch(() => null);
                if (lr && lr.ok) { text = await lr.text(); }
            }
            text = text.replace(/\r/g, "").replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, "").replace(/\x1b\[[0-9;]*m/g, "");
            const i = text.indexOf("Run node scripts/");
            if (i > 0) { text = text.slice(i); }
            if (text.length > 60000) { text = "...\n" + text.slice(-60000); }
            const steps = job ? (job.steps || []).map(s => s.name + ": " + (s.conclusion || s.status)) : [];
            return res.status(200).json({ ok: true, run: { id: best.id, name: best.name, status: best.status, conclusion: best.conclusion, started: best.run_started_at || best.created_at, url: best.html_url }, steps, text });
        }
        if (act === "stop") {
            try { await g.redis([["SET", "aq:stop", "1", "EX", "7200"], ["DEL", "aq:manual", "aq:gapnew"]]); } catch (e) { /* the cancel below still works */ }
            const runs = await active();
            for (const r of runs) { await gh("/actions/runs/" + r.id + "/cancel", { method: "POST" }).catch(() => null); }
            return res.status(200).json({ ok: true, stopped: runs.length });
        }
        if (act === "startfilms") {
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            try { await g.redis(timer ? [["DEL", "aq:stop", "aq:only", "aq:manual"]] : [["DEL", "aq:stop", "aq:only"], ["SET", "aq:manual", "1", "EX", "5700"]]); } catch (e) { /* ignore */ }   // "Run films now": no quota reserve for ~95 minutes (like Run now)
            const r = await gh("/actions/workflows/auto-films.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
            if (r.status !== 204) { return res.status(502).json({ error: r.status === 404 ? "auto-films.yml is not in the runner repo yet" : await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "startgaps") {
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            try { await g.redis(timer ? [["DEL", "aq:stop", "aq:only", "aq:gapnew", "aq:manual"]] : [["DEL", "aq:stop", "aq:only", "aq:gapnew"], ["SET", "aq:manual", "1", "EX", "5700"]]); } catch (e) { /* ignore */ }
            const r = await gh("/actions/workflows/auto-gaps.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
            if (r.status !== 204) { return res.status(502).json({ error: r.status === 404 ? "auto-gaps.yml is not in the runner repo yet" : await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "startnew") {
            // "Run new list": the gap filler, but it only works the New episodes & seasons list (aq:gapnew is read by ?autoq=gaps)
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            try { await g.redis([["DEL", "aq:stop", "aq:only"], ["SET", "aq:manual", "1", "EX", "5700"], ["SET", "aq:gapnew", "1", "EX", "5700"]]); } catch (e) { /* ignore */ }
            const r = await gh("/actions/workflows/auto-gaps.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
            if (r.status !== 204) { return res.status(502).json({ error: r.status === 404 ? "auto-gaps.yml is not in the runner repo yet" : await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "startone") {
            // "Run" on one row of the Auto list: only that title is translated (flag aq:only = its IMDb id, read by the runner)
            const imdb = (String(req.url || "").match(/[?&]imdb=(tt\d{5,10})/) || [])[1];
            if (!imdb) { return res.status(400).json({ error: "Bad title id" }); }
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going. Stop it first, or wait." }); }
            try { await g.redis([["DEL", "aq:stop"], ["SET", "aq:manual", "1", "EX", "3900"], ["SET", "aq:all", "1", "EX", "3900"], ["SET", "aq:only", imdb, "EX", "3900"]]); } catch (e) { /* ignore */ }
            const r = await gh("/actions/workflows/auto-translate.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { source: "manual" } }) });
            if (r.status !== 204) { return res.status(502).json({ error: await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "startfilmlist") {
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            // "Run films list": only the films of the Auto list (aq:only = "@films", read by the runner)
            try { await g.redis([["DEL", "aq:stop"], ["SET", "aq:manual", "1", "EX", "3900"], ["SET", "aq:all", "1", "EX", "3900"], ["SET", "aq:only", "@films", "EX", "3900"]]); } catch (e) { /* ignore */ }
            const r = await gh("/actions/workflows/auto-translate.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { source: "manual" } }) });
            if (r.status !== 204) { return res.status(502).json({ error: await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "startall") {
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            // "Run whole list": the series run, but it also translates the films of the list (flag aq:all, read by the runner)
            try { await g.redis([["DEL", "aq:stop"], ["SET", "aq:manual", "1", "EX", "3900"], ["SET", "aq:all", "1", "EX", "3900"], ["DEL", "aq:only"]]); } catch (e) { /* ignore */ }
            const r = await gh("/actions/workflows/auto-translate.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { source: "manual" } }) });
            if (r.status !== 204) { return res.status(502).json({ error: await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }
        if (act === "start") {
            if ((await active()).length) { return res.status(200).json({ ok: false, error: "A run is already going" }); }
            try { await g.redis([["DEL", "aq:stop", "aq:all", "aq:only"], ["SET", "aq:manual", "1", "EX", "3900"]]); } catch (e) { /* ignore */ }   // "Run now": no quota limit for ~65 minutes
            const r = await gh("/actions/workflows/auto-translate.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { source: "manual" } }) });
            if (r.status !== 204) { return res.status(502).json({ error: await ghMsg(r) }); }
            return res.status(200).json({ ok: true, started: true });
        }

        // GitHub's own schedule (or the earlier timer call) may have started a run already: then no second one is started, but the checks below still happen
        let already = false;
        try { already = (await active()).length > 0; } catch (e) { /* unknown: start one as before */ }
        if (!already) {
            try { await g.redis([["DEL", "aq:manual", "aq:all", "aq:only"]]); } catch (e) { /* ignore */ }      // a scheduled run keeps the normal limits
            const r = await fetch("https://api.github.com/repos/" + repo + "/actions/workflows/auto-translate.yml/dispatches", {
                method: "POST",
                headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "sinsubz-cron", "Content-Type": "application/json" },
                body: JSON.stringify({ ref: "main", inputs: { source: "cron" } }),
                signal: AbortSignal.timeout(8000)
            });
            if (r.status !== 204) { return res.status(502).json({ error: await ghMsg(r) }); }
        }
        // the housekeeping of the scheduled call (story intros, reminders, Telegram) runs AFTER the workflow is started and is cut off
        // after 15 s, so a slow step can never keep the workflow from starting (cron-job.org gives up after 30 s)
        const housekeeping = async () => {
            try { await require("./_ready.js").fillMissingIntros(6, 8000); } catch (e) { /* never blocks the runner */ }
            try { await require("./_admin.js").premiumReminders(); } catch (e) { /* "Premium ends soon" e-mails; never blocks the runner */ }
            try { await require("./_telegram.js").keepHook(); } catch (e) { /* the join-channel rule is re-armed here; never blocks the runner */ }
            try { await require("./_daily.js").sendIfDue(); } catch (e) { /* the daily Telegram summary never blocks the runner */ }
        };
        await Promise.race([housekeeping(), new Promise(ok => setTimeout(ok, 15000))]);
        // every day: look for new episodes / seasons of Ready series (time-boxed; the 20 h rule spreads it over the two daily calls).
        // The second call of the day (after the Gemini reset) also starts the gap filler for ONLY that list, once a day.
        try {
            const fresh = await require("./_autoq.js").scanNew(8000);
            if (new Date().getUTCHours() >= 7 && fresh.some(x => x.eps.length)) {
                const day = new Date().toISOString().slice(0, 10);
                const first = (await g.redis([["SET", "aq:newauto", day, "NX", "EX", "86000"]]))[0];
                let busy = false;
                for (const st of ["in_progress", "queued"]) {
                    const rr = await gh("/actions/workflows/auto-gaps.yml/runs?status=" + st + "&per_page=5").catch(() => null);
                    if (rr && rr.ok) { const j = await rr.json(); if ((j.workflow_runs || []).length) { busy = true; } }
                }
                if (first && !busy) {
                    await g.redis([["DEL", "aq:stop", "aq:only"], ["SET", "aq:gapnew", "1", "EX", "5400"]]);
                    await gh("/actions/workflows/auto-gaps.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
                }
            }
        } catch (e) { /* the new-episode step never blocks the normal run */ }
        return res.status(200).json({ ok: true, started: !already, running: already });
    } catch (e) {
        return res.status(502).json({ error: "Could not reach GitHub" });
    }
};
