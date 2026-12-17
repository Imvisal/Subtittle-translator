/* SinSubz Premium page: shows the plan + bank details, takes the slip photo and the reference, shows the status.
   Everything is written with textContent. The photo is shrunk in the browser to a small JPEG before it is sent. */
(function () {
    "use strict";
    var box = document.getElementById("plBox");
    function el(tag, text, css) { var n = document.createElement(tag); if (text != null) { n.textContent = text; } if (css) { n.style.cssText = css; } return n; }
    function token() { return window.__sinsubzIdToken ? window.__sinsubzIdToken().catch(function () { return ""; }) : Promise.resolve(""); }
    function api(method, body) {
        return token().then(function (tk) {
            var h = { "Content-Type": "application/json" };
            if (tk) { h.Authorization = "Bearer " + tk; }
            return fetch("/api/stats?plan=1", { method: method, headers: h, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
        }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { if (!r.ok) { throw new Error(d.error || "Failed"); } return d; }); });
    }
    function btn(text, primary) {
        var b = el("button", text, "padding:12px 20px;border:0;border-radius:12px;font:inherit;font-weight:700;cursor:pointer;" +
            (primary ? "background:#8f86ff;color:#fff" : "background:transparent;color:inherit;border:1px solid rgba(128,128,160,.5)"));
        b.type = "button"; return b;
    }

    // shrink a photo to max 1100 px, JPEG, about 150-300 KB
    function shrink(file) {
        return new Promise(function (resolve, reject) {
            var url = URL.createObjectURL(file), img = new Image();
            img.onload = function () {
                var s = Math.min(1, 1100 / Math.max(img.width, img.height));
                var c = document.createElement("canvas");
                c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
                c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                var q = 0.75, out = c.toDataURL("image/jpeg", q);
                while (out.length > 450000 && q > 0.35) { q -= 0.1; out = c.toDataURL("image/jpeg", q); }
                out.length > 600000 ? reject(new Error("Photo is too big")) : resolve(out);
            };
            img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("Could not read that photo")); };
            img.src = url;
        });
    }

    function cls(tag, c, text) { var n = el(tag, text); n.className = c; return n; }
    function card(title) { var c = cls("section", "pm-card"); if (title) { c.appendChild(el("h2", title)); } return c; }

    function render(d) {
        box.textContent = "";
        if (!d.enabled && !d.until) {
            var c0 = card(); c0.appendChild(el("p", "Premium is not open yet. Please check again soon.")); box.appendChild(c0);
            return;
        }

        if (d.until) {
            box.appendChild(cls("div", "pm-active", "✅ Your Premium is active until " + new Date(d.until).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })));
        }

        // Free vs Premium
        var cmp = card("What you get");
        var tb = el("table"); tb.className = "pm-table";
        var hr = el("tr"); ["", "Free", "Premium"].forEach(function (t, i) { var th = el("th", t); if (i === 2) { th.className = "pro"; } hr.appendChild(th); });
        var th0 = el("thead"); th0.appendChild(hr); tb.appendChild(th0);
        var tbody = el("tbody");
        [["Films per day", String(d.freeMovies), String(d.movies)], ["TV episodes per day", String(d.freeEpisodes), String(d.episodes)],
         ["Title requests per day", "5", "15 (and they count 3x)"], ["Download a whole season as one .zip", "–", "✓"], ["Priority when the AI is busy", "–", "✓"], ["Priority support", "–", "✓"], ["Premium badge on comments", "–", "✓"]].forEach(function (r) {
            var tr = el("tr");
            r.forEach(function (t, i) { var td = el("td", t); if (i === 2) { td.className = "pro"; if (t === "✓" || t === "None") { td.classList.add("pm-yes"); } } if (i === 1 && t === "–") { td.className = "pm-no"; } tr.appendChild(td); });
            tbody.appendChild(tr);
        });
        tb.appendChild(tbody); cmp.appendChild(tb); box.appendChild(cmp);

        // the plan (1 / 3 / 12 months) is chosen once, here; every payment method below shows the amount for it
        setPlans(d);
        var curMethod = "";
        var priceEls = [];
        if (PLANS.length > 1) {
            box.appendChild(cls("h2", "pm-pick-h", "Choose your plan"));
            var prow = cls("div", "pm-plans");
            prow.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:8px;margin:0 0 16px";
            var baseP = Number(PLANS[0].usd) / Math.max(1, PLANS[0].days);
            var paintPlans = function () { Array.prototype.forEach.call(prow.children, function (x) { var on = x.__id === selPlan.id; x.style.borderColor = on ? "#a5b4fc" : "rgba(165,180,252,.35)"; x.style.background = on ? "rgba(99,102,241,.2)" : "transparent"; x.setAttribute("aria-pressed", on ? "true" : "false"); }); };
            PLANS.forEach(function (p) {
                var pb = cls("button", "pm-plan"); pb.type = "button"; pb.__id = p.id;
                pb.style.cssText = "position:relative;cursor:pointer;text-align:center;padding:16px 6px 12px;border-radius:12px;border:1.5px solid rgba(165,180,252,.35);background:transparent;color:inherit;font:inherit;line-height:1.3";
                var save = Math.round(100 - (Number(p.usd) / (baseP * p.days)) * 100);
                pb.appendChild(cls("div", "", p.label));
                var pr = cls("div", "", "$" + p.usd); pr.style.cssText = "font-weight:800;font-size:18px"; pb.appendChild(pr);
                if (save > 0) {
                    // red discount tag on the top edge of the card
                    var tag = cls("span", "pm-save", save + "% off");
                    tag.style.cssText = "position:absolute;top:-10px;left:50%;transform:translateX(-50%);white-space:nowrap;padding:3px 10px;border-radius:99px;font-size:12px;font-weight:800;color:#fff;background:linear-gradient(135deg,#ff4d5e,#e11d2e);box-shadow:0 3px 10px rgba(225,29,46,.45)";
                    pb.appendChild(tag);
                }
                pb.addEventListener("click", function () {
                    selPlan = p; paintPlans();
                    priceEls.forEach(function (f) { f(); });
                    if (curMethod) { pick(curMethod); }
                });
                prow.appendChild(pb);
            });
            paintPlans();
            box.appendChild(prow);
        }

        // two ways to pay: the buyer picks one first, then only that part is shown
        var isBn = function (n) { return /binance\s*pay/i.test((n && n.net) || ""); };
        var hasCrypto = !!(d.cryptoOn && (d.cryptoNets || []).length);          // the Crypto tile lists every network, Binance Pay included
        var hasBinance = !!(d.cryptoOn && (d.cryptoNets || []).some(isBn));
        var nMethods = (d.paypal ? 1 : 0) + (d.bankOn ? 1 : 0) + (hasCrypto ? 1 : 0) + (hasBinance ? 1 : 0);
        var both = nMethods > 1;
        var area = cls("div", "pm-area");
        var tiles = {};
        function pick(m) {
            curMethod = m;
            area.textContent = "";
            Object.keys(tiles).forEach(function (k) { tiles[k].classList.toggle("on", k === m); tiles[k].setAttribute("aria-pressed", k === m ? "true" : "false"); });
            if (m === "paypal") { area.appendChild(paypalCard(d)); } else if (m === "bank") { renderBank(d, area); } else if (m === "crypto") { renderCrypto(d, area, false); } else if (m === "binance") { renderCrypto(d, area, true); }
            else { area.appendChild(cls("p", "pm-choose", "Choose how you want to pay 👆")); }
            if (m && both) { try { area.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) { /* ignore */ } }
        }
        function tile(key, icon, title, sub, price) {
            var b = cls("button", "pm-method"); b.type = "button";
            var ic = cls("span", "pm-m-ico");
            if (icon === "coin") { ic.innerHTML = '<svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#f5b731"/><circle cx="16" cy="16" r="10.5" fill="none" stroke="#b9780b" stroke-width="2"/><path d="M13 10.5h4.2a2.7 2.7 0 0 1 0 5.4H13m0 0h4.8a2.8 2.8 0 0 1 0 5.6H13m0-11v11m2-13v2m0 11v2" fill="none" stroke="#7a4a05" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'; }   // fixed markup
            else if (icon === "binance") { var bi = new Image(); bi.src = "/binance-logo.png"; bi.alt = ""; bi.width = 28; bi.height = 28; ic.appendChild(bi); }
            else { ic.textContent = icon; }
            b.appendChild(ic);
            var t = cls("span", "pm-m-txt"); t.appendChild(cls("b", "", title)); t.appendChild(cls("small", "", sub)); b.appendChild(t);
            if (price) {
                var pe = cls("span", "pm-m-price", typeof price === "function" ? price() : price); b.appendChild(pe);
                if (typeof price === "function") { priceEls.push(function () { pe.textContent = price(); }); }
            }
            b.addEventListener("click", function () { pick(key); });
            tiles[key] = b; return b;
        }
        if (both) {
            box.appendChild(cls("h2", "pm-pick-h", "How do you want to pay?"));
            var row = cls("div", "pm-methods");
            if (d.paypal) { row.appendChild(tile("paypal", "💳", "Card or PayPal", "Instant, Premium switches on at once", function () { return "$" + selPlan.usd; })); }
            if (d.bankOn) { row.appendChild(tile("bank", "🏦", "Bank transfer", "Send a slip, we approve within a day", d.price ? function () { return scaleText(d.price); } : "")); }
            if (hasBinance) { var bnn = d.cryptoNets.filter(isBn)[0]; row.appendChild(tile("binance", "binance", "Binance Pay", "Scan the QR in the Binance app. We approve within a day", bnn && bnn.amount ? function () { return scaleText(bnn.amount); } : "")); }
            if (hasCrypto) { var c0 = (d.cryptoNets || [])[0] || {}; row.appendChild(tile("crypto", "coin", "Crypto", "USDT, Litecoin, Binance Pay and more. We approve within a day", c0.amount ? function () { return scaleText(c0.amount); } : "")); }
            box.appendChild(row);
        }
        box.appendChild(area);
        pick(!both ? (d.paypal ? "paypal" : (d.bankOn ? "bank" : "crypto")) : (d.request && d.request.status !== "approved" ? (d.request.method === "crypto" ? (/binance\s*pay/i.test(d.request.net || "") ? "binance" : "crypto") : "bank") : ""));
    }

    // plans: the server owns the ids, days and USD prices; amounts saved for the 1-month price (bank, crypto) are scaled to the chosen plan
    var PLANS = [], selPlan = null;
    function setPlans(d) {
        PLANS = (d.plans && d.plans.length) ? d.plans : [{ id: "m1", days: d.days || 30, usd: d.usd || "", label: (d.days || 30) + " days" }];
        var keep = selPlan && PLANS.filter(function (p) { return p.id === selPlan.id; })[0];
        selPlan = keep || (PLANS.length > 1 ? PLANS[1] : PLANS[0]);
    }
    function scaleText(txt) {
        txt = String(txt || "");
        var m = /(\d[\d,]*(?:\.\d+)?)/.exec(txt), base = PLANS.length ? Number(PLANS[0].usd) : 0;
        if (!m || !selPlan || !(base > 0)) { return txt; }
        var n = Number(m[1].replace(/,/g, ""));
        if (!(n > 0)) { return txt; }
        var v = n * (Number(selPlan.usd) / base), s;
        if (n >= 50) { s = String(Math.round(v / 10) * 10).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
        else { s = String(Math.round(v * 100) / 100); }
        return txt.slice(0, m.index) + s + txt.slice(m.index + m[1].length);
    }

    function renderBank(d, box) {
        // how to pay
        var how = card("How to pay");
        if (d.price && selPlan) { how.appendChild(cls("p", "pm-msg", "Plan: " + selPlan.label + ". Amount to send: " + scaleText(d.price))); }
        var ol = cls("ol", "pm-steps");
        ["Send the amount by bank transfer to the account below.", "Take a photo or screenshot of the slip.", "Sign in with Google, add the slip and the transfer reference, and send.", "We check the payment and switch Premium on, usually within a day."].forEach(function (t) { ol.appendChild(el("li", t)); });
        how.appendChild(ol);

        var bank = cls("div", "pm-bank");
        [["Account name", d.holder], ["Bank", d.bankName], ["Branch", d.branch], ["Account number", d.account]].forEach(function (x) {
            if (!x[1]) { return; }
            var row = cls("div", "pm-row");
            var txt = el("div");
            txt.appendChild(el("small", x[0]));
            txt.appendChild(el("strong", x[1]));
            var cp = cls("button", "pm-copy", "Copy"); cp.type = "button";
            cp.addEventListener("click", function () {
                var done = function () { cp.textContent = "Copied ✓"; cp.classList.add("ok"); setTimeout(function () { cp.textContent = "Copy"; cp.classList.remove("ok"); }, 1500); };
                if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(x[1]).then(done).catch(function () { cp.textContent = "Hold to copy"; }); }
                else { var ta = document.createElement("textarea"); ta.value = x[1]; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ } ta.remove(); }
            });
            row.appendChild(txt); row.appendChild(cp);
            bank.appendChild(row);
        });
        if (d.bank) { bank.appendChild(cls("div", "pm-note", d.bank)); }
        how.appendChild(bank);
        box.appendChild(how);

        // send the slip
        var send = card("Send your slip");
        if (!d.signedIn) {
            send.appendChild(el("p", "Sign in so we know which account to upgrade.", "color:inherit;opacity:.8;margin:0"));
            var b = cls("button", "pm-btn g", "Sign in"); b.type = "button";
            b.addEventListener("click", function () {
                b.disabled = true;
                (window.__sinsubzSignIn ? window.__sinsubzSignIn() : Promise.resolve()).catch(function () { /* ignore */ }).then(load);
            });
            send.appendChild(b);
            box.appendChild(send);
            box.appendChild(tgLink());
            return;
        }
        if (d.request && d.request.status === "pending") {
            box.appendChild(cls("div", "pm-pending", "⏳ Your request (" + d.request.ref + ") is waiting for approval. We usually check within a day."));
            box.appendChild(tgLink());
            return;
        }
        if (d.request && d.request.status === "rejected") {
            send.appendChild(cls("div", "pm-bad", "Your last request was not approved. Check the slip and send it again."));
        }

        send.appendChild(cls("label", "pm-label", "Transfer reference or the name on the transfer"));
        var ref = cls("input", "pm-input"); ref.maxLength = 80; ref.placeholder = "e.g. Kasun Perera / ref 12345";
        send.appendChild(ref);
        send.appendChild(cls("label", "pm-label", "Photo of the slip"));
        var drop = cls("label", "pm-drop");
        var hint = el("span", "📷  Tap to choose the slip photo");
        var file = el("input"); file.type = "file"; file.accept = "image/*";
        drop.appendChild(hint); drop.appendChild(file);
        file.addEventListener("change", function () {
            var f = file.files[0]; if (!f) { return; }
            var u = URL.createObjectURL(f), im = new Image();
            im.onload = function () { URL.revokeObjectURL(u); };
            im.src = u; im.alt = "Slip preview";
            drop.textContent = ""; drop.appendChild(im); drop.appendChild(el("span", f.name)); drop.appendChild(file);
        });
        send.appendChild(drop);
        var msg = cls("p", "pm-msg");
        var go = cls("button", "pm-btn", "Send for approval"); go.type = "button";
        go.addEventListener("click", function () {
            msg.textContent = "";
            if (ref.value.trim().length < 3) { msg.textContent = "Write the transfer reference or the name."; return; }
            if (!file.files[0]) { msg.textContent = "Choose the photo of the slip."; return; }
            go.disabled = true; go.textContent = "Sending…";
            shrink(file.files[0]).then(function (slip) { return api("POST", { ref: ref.value.trim(), slip: slip, plan: selPlan ? selPlan.id : "m1" }); })
                .then(function () { load(); })
                .catch(function (e) { msg.textContent = e.message; go.disabled = false; go.textContent = "Send for approval"; });
        });
        send.appendChild(go); send.appendChild(msg);
        box.appendChild(send);
        box.appendChild(tgLink());
    }

    // Crypto: the buyer picks a network, sends the coin to our wallet for it, then pastes the transaction ID and / or adds a screenshot; we check it on the blockchain and approve
    function renderCrypto(d, box, binanceOnly) {
        var nets = (d.cryptoNets || []).filter(function (n) { return !binanceOnly || /binance\s*pay/i.test(n.net || ""); });
        var cur = 0;
        var how = card(binanceOnly ? "How to pay with Binance Pay" : "How to pay with crypto");
        var ol = cls("ol", "pm-steps");
        [].concat(nets.length > 1 ? ["Choose the network you will use."] : [], binanceOnly ? ["Open the Binance app, scan the QR code and pay exactly the amount."] : ["Send exactly the amount to the address shown for that network."], [ "Sign in, then paste the transaction ID (TxID / hash) or add a screenshot of the payment.", "We check the payment and switch Premium on, usually within a day."]).forEach(function (t) { ol.appendChild(el("li", t)); });
        how.appendChild(ol);
        var chips = cls("div", "pm-methods"); chips.style.marginBottom = "10px";
        var info = cls("div", "pm-bank");
        function copyRow(label, value) {
            var row = cls("div", "pm-row");
            var txt = el("div");
            txt.appendChild(el("small", label));
            var st = el("strong", value); st.style.wordBreak = "break-all";
            txt.appendChild(st);
            var cp = cls("button", "pm-copy", "Copy"); cp.type = "button";
            cp.addEventListener("click", function () {
                var done = function () { cp.textContent = "Copied ✓"; cp.classList.add("ok"); setTimeout(function () { cp.textContent = "Copy"; cp.classList.remove("ok"); }, 1500); };
                if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(value).then(done).catch(function () { cp.textContent = "Hold to copy"; }); }
                else { var ta = document.createElement("textarea"); ta.value = value; document.body.appendChild(ta); ta.select(); try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ } ta.remove(); }
            });
            row.appendChild(txt); row.appendChild(cp);
            return row;
        }
        function paintInfo() {
            info.textContent = "";
            var n = nets[cur] || {};
            var bn = /binance\s*pay/i.test(n.net || "");
            if (bn) {
                var qb = cls("div", "pm-qr");
                qb.style.cssText = "text-align:center;padding:6px 0 12px";
                var qi = new Image(); qi.src = "/binance-pay-qr.png?v=2"; qi.alt = "Binance Pay QR code";
                qi.width = 220; qi.height = 220; qi.style.cssText = "background:#fff;border-radius:14px;padding:8px;max-width:100%;height:auto";
                qb.appendChild(qi);
                info.appendChild(qb);
                info.appendChild(copyRow("Pay to", "SinSubZ"));
                if (n.amount) { info.appendChild(copyRow("Amount", scaleText(n.amount))); }
                info.appendChild(copyRow("Binance Pay ID", n.addr || "407410515"));   // the admin address wins; this is the default Pay ID
                info.appendChild(cls("div", "pm-note", "Open the Binance app, tap Scan, scan this QR code (or use the Pay ID) and pay the amount in USDT. Then send the order number or a screenshot below." + (d.cryptoNote ? "\n" + d.cryptoNote : "")));
                return;
            }
            info.appendChild(copyRow("Network", n.net || ""));
            if (n.amount) { info.appendChild(copyRow("Amount", scaleText(n.amount))); }
            info.appendChild(copyRow("Wallet address", n.addr || ""));
            var wb = cls("div", "pm-warn");
            var wi = cls("span", "pm-warn-ic");
            wi.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 3 2.5 20h19L12 3z" fill="#f5b731" stroke="#f5b731" stroke-width="2" stroke-linejoin="round"/><path d="M12 9.5v5M12 17.2v.1" stroke="#1b1300" stroke-width="2.2" stroke-linecap="round"/></svg>';   // fixed markup
            var wt = cls("div", "pm-warn-tx");
            wt.appendChild(cls("b", "", "Important"));
            var wp = cls("span", "", "Send only on the ");
            wp.appendChild(cls("strong", "", n.net || "selected"));
            wp.appendChild(document.createTextNode(" network. Coins sent on a wrong network cannot be recovered."));
            wt.appendChild(wp);
            if (d.cryptoNote) { wt.appendChild(cls("span", "pm-warn-extra", d.cryptoNote)); }
            wb.appendChild(wi); wb.appendChild(wt);
            info.appendChild(wb);
        }
        // a small round icon per coin (Binance Pay uses the Binance logo file)
        function coinIcon(name) {
            var n = String(name || "");
            var w = el("span"); w.style.cssText = "flex:0 0 30px;width:30px;height:30px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:#fff;font:800 16px/1 system-ui,sans-serif;overflow:hidden";
            if (/binance\s*pay|binance/i.test(n)) { w.style.background = "#1e2329"; var im = new Image(); im.src = "/binance-logo.png"; im.alt = ""; im.style.cssText = "width:20px;height:20px"; w.appendChild(im); return w; }
            var map = [[/ltc|litecoin/i, "#345d9d", "Ł"], [/btc|bitcoin/i, "#f7931a", "₿"], [/eth|erc20/i, "#627eea", "Ξ"], [/usdc/i, "#2775ca", "$"], [/usdt|tether|trc20|bep20/i, "#26a17b", "₮"], [/trx|tron/i, "#eb0029", "T"], [/bnb/i, "#f3ba2f", "B"]];
            for (var k = 0; k < map.length; k++) { if (map[k][0].test(n)) { w.style.background = map[k][1]; w.textContent = map[k][2]; return w; } }
            w.style.background = "#6b6f99"; w.textContent = "¤"; return w;
        }
        if (nets.length > 1) {
            nets.forEach(function (n, i) {
                var b = cls("button", "pm-method" + (i === 0 ? " on" : "")); b.type = "button";
                b.style.minWidth = "0"; b.style.flex = "1 1 120px"; b.style.alignItems = "center"; b.style.gap = "10px";
                b.appendChild(coinIcon(n.net));
                var t = cls("span", "pm-m-txt"); t.appendChild(cls("b", "", n.net));
                b.appendChild(t);
                b.addEventListener("click", function () {
                    cur = i;
                    Array.prototype.forEach.call(chips.children, function (c, j) { c.classList.toggle("on", j === i); });
                    paintInfo();
                });
                chips.appendChild(b);
            });
            how.appendChild(chips);
        }
        paintInfo();
        how.appendChild(info);
        box.appendChild(how);

        var send = card("Send your payment proof");
        if (!d.signedIn) {
            send.appendChild(el("p", "Sign in so we know which account to upgrade.", "color:inherit;opacity:.8;margin:0"));
            var b0 = cls("button", "pm-btn g", "Sign in"); b0.type = "button";
            b0.addEventListener("click", function () {
                b0.disabled = true;
                (window.__sinsubzSignIn ? window.__sinsubzSignIn() : Promise.resolve()).catch(function () { /* ignore */ }).then(load);
            });
            send.appendChild(b0);
            box.appendChild(send);
            box.appendChild(tgLink());
            return;
        }
        if (d.request && d.request.status === "pending") {
            box.appendChild(cls("div", "pm-pending", "⏳ Your request (" + d.request.ref + ") is waiting for approval. We usually check within a day."));
            box.appendChild(tgLink());
            return;
        }
        if (d.request && d.request.status === "rejected") {
            send.appendChild(cls("div", "pm-bad", "Your last request was not approved. Check the TxID and the amount, then send it again."));
        }
        send.appendChild(cls("label", "pm-label", "Transaction ID (TxID / hash)"));
        var tx = cls("input", "pm-input"); tx.maxLength = 120; tx.placeholder = "Paste the transaction ID"; tx.autocomplete = "off"; tx.spellcheck = false;
        send.appendChild(tx);
        send.appendChild(cls("div", "pm-or", "OR"));
        send.appendChild(cls("label", "pm-label", "Screenshot of the payment"));
        var drop = cls("label", "pm-drop");
        var hint = el("span", "📷  Tap to choose a screenshot");
        var file = el("input"); file.type = "file"; file.accept = "image/*";
        drop.appendChild(hint); drop.appendChild(file);
        file.addEventListener("change", function () {
            var f = file.files[0]; if (!f) { return; }
            var u = URL.createObjectURL(f), im = new Image();
            im.onload = function () { URL.revokeObjectURL(u); };
            im.src = u; im.alt = "Screenshot preview";
            drop.textContent = ""; drop.appendChild(im); drop.appendChild(el("span", f.name)); drop.appendChild(file);
        });
        send.appendChild(drop);
        var msg = cls("p", "pm-msg");
        var go = cls("button", "pm-btn", "Send for approval"); go.type = "button";
        go.addEventListener("click", function () {
            msg.textContent = "";
            var id = tx.value.replace(/\s+/g, "");
            if (!id && !file.files[0]) { msg.textContent = "Paste the transaction ID or add a screenshot."; return; }
            if (id && !/^[A-Za-z0-9:_-]{16,120}$/.test(id)) { msg.textContent = "That transaction ID does not look right. Paste the full TxID."; return; }
            go.disabled = true; go.textContent = "Sending…";
            (file.files[0] ? shrink(file.files[0]) : Promise.resolve("")).then(function (shot) {
                var body = { method: "crypto", ref: id, net: (nets[cur] || {}).net || "", plan: selPlan ? selPlan.id : "m1" };
                if (shot) { body.slip = shot; }
                return api("POST", body);
            }).then(function () { load(); })
                .catch(function (e) { msg.textContent = e.message; go.disabled = false; go.textContent = "Send for approval"; });
        });
        send.appendChild(go); send.appendChild(msg);
        box.appendChild(send);
        box.appendChild(tgLink());
    }

    // PayPal: the buyer leaves for PayPal, pays (PayPal account or card), and comes back to /premium.html?pp=return&token=<order>
    function paypalCard(d) {
        var c = cls("section", "pm-card pm-pay");
        var head = cls("div", "pm-pay-head");
        head.appendChild(cls("h2", "", "Pay online"));
        head.appendChild(cls("span", "pm-pay-badge", "⚡ Instant"));
        c.appendChild(head);

        // the plan is chosen once, above the payment methods (selPlan)
        var chosen = selPlan || { id: "m1", days: d.days || 30, usd: d.usd, label: (d.days || 30) + " days" };
        var price = cls("div", "pm-pay-price");
        price.appendChild(cls("b", "", "$" + chosen.usd));
        price.appendChild(cls("small", "", "for " + chosen.label + " of Premium"));
        var goBtn = null, goLabel = function () { return "🔒  Pay $" + chosen.usd + " securely"; };
        c.appendChild(price);

        var ul = cls("ul", "pm-pay-list");
        ["Premium switches on the moment you pay", "Visa, Mastercard or your PayPal balance", "No slip to send, nothing to wait for"].forEach(function (t) {
            var li = cls("li", "", t); ul.appendChild(li);
        });
        c.appendChild(ul);

        var msg = cls("p", "pm-msg");
        if (!d.signedIn) {
            var s1 = cls("button", "pm-btn g", "Sign in to pay"); s1.type = "button";
            s1.addEventListener("click", function () { s1.disabled = true; (window.__sinsubzSignIn ? window.__sinsubzSignIn() : Promise.resolve()).catch(function () { /* ignore */ }).then(load); });
            c.appendChild(s1);
        } else {
            var go = cls("button", "pm-btn pm-pay-go", goLabel()); go.type = "button"; goBtn = go;
            go.addEventListener("click", function () {
                msg.textContent = ""; go.disabled = true; go.textContent = "Opening PayPal…";
                api("POST", { paypal: "create", plan: chosen.id }).then(function (r) { window.location.href = r.url; })
                    .catch(function (e) { msg.textContent = e.message; go.disabled = false; go.textContent = goLabel(); });
            });
            c.appendChild(go); c.appendChild(msg);
        }
        var chips = cls("div", "pm-pay-chips");
        [["fa-cc-visa", "Visa", "#1a1f71"], ["fa-cc-mastercard", "Mastercard", "#eb001b"], ["fa-cc-paypal", "PayPal", "#00457c"]].forEach(function (t) {
            var chip = cls("span", "pm-chip pm-chip-ic"); chip.title = t[1]; chip.setAttribute("aria-label", t[1]);
            if (t[1] === "Mastercard") { var im = document.createElement("img"); im.src = "/mastercard-logo.png"; im.alt = ""; im.height = 28; im.width = 36; chip.appendChild(im); }
            else { var i = document.createElement("i"); i.className = "fa-brands " + t[0]; chip.appendChild(i); }
            chips.appendChild(chip);
        });
        c.appendChild(chips);
        c.appendChild(cls("small", "pm-pay-note", "You pay on PayPal's own secure page. We never see your card details."));
        return c;
    }

    function tgLink() {
        var a = cls("a", "pm-tg", "Need help? Message us on Telegram");
        a.href = "https://t.me/sinsubz"; a.target = "_blank"; a.rel = "noopener";
        return a;
    }

    var note = "";
    function load() {
        api("GET").then(function (d) {
            render(d);
            if (note) { var n = cls("div", note.indexOf("✅") === 0 ? "pm-active" : "pm-bad", note); box.insertBefore(n, box.firstChild); }
        }).catch(function () { box.textContent = ""; box.appendChild(el("p", "Could not load. Try again.")); });
    }

    // coming back from PayPal: take the payment, then show the result above the page
    function afterPayPal(done) {
        var q = new URLSearchParams(location.search), mode = q.get("pp"), order = q.get("token");
        if (!mode) { done(); return; }
        try { history.replaceState(null, "", location.pathname); } catch (e) { /* ignore */ }
        if (mode === "cancel") { note = "The PayPal payment was cancelled. You were not charged."; done(); return; }
        if (!order) { done(); return; }
        box.textContent = "Finishing your payment…";
        api("POST", { paypal: "capture", orderId: order }).then(function () { note = "✅ Payment received. Your Premium is active. Thank you!"; })
            .catch(function (e) { note = e.message; }).then(done);
    }

    // the Google sign-in state is restored by web-account.js; give it a moment, then load
    (function wait(n) {
        if (window.__sinsubzAuthReady) { window.__sinsubzAuthReady().then(function () { afterPayPal(load); }); } else if (n > 40) { afterPayPal(load); } else { setTimeout(function () { wait(n + 1); }, 100); }
    })(0);
})();
