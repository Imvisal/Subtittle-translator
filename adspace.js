/* SinSubz - direct ad space (website only). Ads are added in Admin > Ads (image + link + dates).
 * Home page: under the search card. Film / TV pages: top of the page. Ready list: above the list.
 * When no ad is booked, the space shows "Advertise here - contact us on WhatsApp". Premium members never see it. */
(function () {
    "use strict";
    if (/^(capacitor|file|app):/.test(location.protocol) || !document.body) { return; }
    try { if (localStorage.getItem("sinsubz-web-premium") > String(Date.now())) { return; } } catch (e) { /* no storage: show it */ }
    if (document.documentElement.classList.contains("is-premium")) { return; }
    var WA = "94774789096", p = location.pathname.toLowerCase();
    if (/^\/(admin|login|premium|privacy|terms|cookie|dmca|advertise)/.test(p)) { return; }
    var pos = "", anchor = null, mode = "after";
    var s = document.getElementById("search"), tp = document.querySelector(".tp-wrap"), rd = document.getElementById("readyTitles");
    if (s && s.classList.contains("search-section")) { pos = "home"; anchor = s; }
    else if (tp) { pos = "title"; anchor = tp; mode = "first"; }
    else if (rd) { pos = "ready"; anchor = rd; mode = "before"; }
    if (!pos || document.querySelector(".adsp")) { return; }

    var st = document.createElement("style");
    st.textContent = ".adsp{max-width:728px;margin:14px auto;padding:0 12px;text-align:center;font-family:'Noto Sans Sinhala','Plus Jakarta Sans',system-ui,sans-serif}" +
        ".adsp small{display:block;font-size:10px;letter-spacing:.08em;color:#8a90a2;margin:0 0 4px}" +
        ".adsp a.adsp-i{display:block;line-height:0}.adsp img{max-width:100%;height:auto;border-radius:10px}" +
        ".adsp.adsp-wanted small{display:none}" +
        ".adsp a.adsp-w{display:flex;align-items:center;gap:14px;text-align:left;text-decoration:none;color:#fff;border-radius:16px;padding:16px 18px;line-height:1.35;background:linear-gradient(135deg,rgba(37,211,102,.22),rgba(99,102,241,.28));border:1.5px solid rgba(37,211,102,.75);box-shadow:0 8px 26px rgba(37,211,102,.18);transition:transform .15s,box-shadow .15s}" +
        ".adsp a.adsp-w:hover{transform:translateY(-2px);box-shadow:0 12px 30px rgba(37,211,102,.3)}" +
        ".adsp a.adsp-w .adsp-lg{flex:none;width:52px;height:52px;border-radius:50%;background:#25d366;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(0,0,0,.3)}.adsp a.adsp-w .adsp-lg svg{display:block;width:30px;height:30px;fill:#fff}" +
        ".adsp a.adsp-w .adsp-tx b{display:block;font-size:19px;font-weight:800;margin:0 0 2px}.adsp a.adsp-w .adsp-tx span{display:block;opacity:.9;font-size:14px}" +
        ".adsp a.adsp-w em{display:inline-block;margin-top:6px;font-style:normal;font-weight:700;font-size:13px;background:#25d366;color:#06220f;padding:5px 12px;border-radius:999px}" +
        "@media (max-width:480px){.adsp a.adsp-w{padding:14px}.adsp a.adsp-w .adsp-tx b{font-size:17px}}" +
        ".is-premium .adsp{display:none!important}";
    document.head.appendChild(st);

    var box = document.createElement("div"); box.className = "adsp"; box.hidden = true;
    var tag = document.createElement("small"); tag.textContent = "ADVERTISEMENT"; box.appendChild(tag);
    if (mode === "first") { anchor.insertBefore(box, anchor.firstChild); }
    else if (mode === "before") { anchor.parentNode.insertBefore(box, anchor); }
    else { anchor.parentNode.insertBefore(box, anchor.nextSibling); }

    function hit(id, t) { try { navigator.sendBeacon("/api/stats?ready=adhit&id=" + encodeURIComponent(id) + "&t=" + t); } catch (e) { /* optional */ } }
    function https(u) { return /^https:\/\//i.test(u || ""); }
    function showAd(ad) {
        var a = document.createElement("a"); a.className = "adsp-i"; a.href = ad.url; a.target = "_blank"; a.rel = "sponsored noopener noreferrer";
        var pic = document.createElement("picture");
        if (ad.imgM && https(ad.imgM)) { var so = document.createElement("source"); so.media = "(max-width:600px)"; so.srcset = ad.imgM; pic.appendChild(so); }
        var im = document.createElement("img"); im.src = ad.img; im.alt = ad.alt || "Advertisement"; im.loading = "lazy"; im.decoding = "async";
        pic.appendChild(im); a.appendChild(pic); box.appendChild(a); box.hidden = false;
        var seen = false;
        function count() { if (seen) { return; } seen = true; hit(ad.id, "i"); }
        if ("IntersectionObserver" in window) {
            var io = new IntersectionObserver(function (e) { if (e[0] && e[0].isIntersecting) { io.disconnect(); count(); } }, { threshold: 0.4 });
            io.observe(box);
        } else { count(); }
        a.addEventListener("click", function () { hit(ad.id, "c"); });
    }
    function showWanted() {
        var a = document.createElement("a"); a.className = "adsp-w"; a.target = "_blank"; a.rel = "noopener noreferrer";
        a.href = "https://wa.me/" + WA + "?text=" + encodeURIComponent("Hi SinSubz, I want to advertise on your website (" + pos + " ad space).");
        a.innerHTML = '<span class="adsp-lg"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"/></svg></span><span class="adsp-tx"><b>ඔබේ ඇඩ් එකට අපෙන් ඉඩක්</b><span>පහසු මිලකට. ශ්‍රී ලාංකික චිත්‍රපට සහ ටීවී රසිකයන්ට දිනපතා ඔබේ ව්‍යාපාරය පෙන්වන්න.</span><em>WhatsApp එකෙන් අපට කතා කරන්න</em></span>';
        box.classList.add("adsp-wanted");
        box.appendChild(a); box.hidden = false;
    }
    fetch("/api/stats?ready=adslot&pos=" + pos).then(function (r) { return r.json(); }).then(function (d) {
        var l = (d && d.ads) || [];
        if (l.length && https(l[0].img) && https(l[0].url)) { showAd(l[Math.floor(Math.random() * l.length)]); } else { showWanted(); }
    }).catch(function () { showWanted(); });
})();
