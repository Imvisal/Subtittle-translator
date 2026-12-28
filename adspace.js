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
    st.textContent = ".adsp{max-width:728px;margin:14px auto;padding:0 12px;text-align:center;font-family:inherit}" +
        ".adsp small{display:block;font-size:10px;letter-spacing:.08em;color:#8a90a2;margin:0 0 4px}" +
        ".adsp a.adsp-i{display:block;line-height:0}.adsp img{max-width:100%;height:auto;border-radius:10px}" +
        ".adsp a.adsp-w{display:block;text-decoration:none;color:inherit;border:1px dashed rgba(138,144,162,.55);border-radius:12px;padding:14px 12px;line-height:1.4;font-size:14px}" +
        ".adsp a.adsp-w b{display:block;font-size:15px;margin-bottom:2px}.adsp a.adsp-w span{opacity:.8;font-size:13px}" +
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
        a.innerHTML = "<b>Advertise here</b><span>Reach Sri Lankan movie and TV fans. Tap to contact us on WhatsApp.</span>";
        box.appendChild(a); box.hidden = false;
    }
    fetch("/api/stats?ready=adslot&pos=" + pos).then(function (r) { return r.json(); }).then(function (d) {
        var l = (d && d.ads) || [];
        if (l.length && https(l[0].img) && https(l[0].url)) { showAd(l[Math.floor(Math.random() * l.length)]); } else { showWanted(); }
    }).catch(function () { showWanted(); });
})();
