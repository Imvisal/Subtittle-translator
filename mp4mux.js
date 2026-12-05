"use strict";
/* SinSubz - mp4mux.js: adds a subtitle track (tx3g / mov_text) to an MP4 file in the browser WITHOUT loading the video
   into memory. Only the small "moov" box is read and rewritten; the rest of the file is reused as slices of the original File,
   and the result is a Blob made of those slices + the new subtitle data + the new moov. So even a multi-GB video works on a phone.
   window.SinMp4.merge(file, srtText) -> Promise<Blob>. It throws when the file is not a plain (non-fragmented) MP4: the caller falls back. */
(function () {
    var enc = new TextEncoder();

    function u32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
    function u16(n) { return [(n >>> 8) & 255, n & 255]; }
    function str4(s) { return [s.charCodeAt(0), s.charCodeAt(1), s.charCodeAt(2), s.charCodeAt(3)]; }
    function cat(parts) {
        var n = 0, i, o, p;
        for (i = 0; i < parts.length; i++) { n += parts[i].length; }
        o = new Uint8Array(n); p = 0;
        for (i = 0; i < parts.length; i++) { o.set(parts[i], p); p += parts[i].length; }
        return o;
    }
    function box(type, payloadParts) {
        var body = cat(payloadParts.map(function (x) { return x instanceof Uint8Array ? x : new Uint8Array(x); }));
        return cat([new Uint8Array(u32(body.length + 8)), new Uint8Array(str4(type)), body]);
    }
    function zeros(n) { return new Uint8Array(n); }

    // ---- SRT -> cues ----
    function parseSrt(text) {
        var out = [], blocks = String(text || "").replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/);
        var re = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;
        blocks.forEach(function (b) {
            var lines = b.split("\n");
            for (var i = 0; i < lines.length; i++) {
                var m = re.exec(lines[i]);
                if (!m) { continue; }
                var t = lines.slice(i + 1).join("\n").replace(/<[^>]+>/g, "").replace(/\{\\[^}]*\}/g, "").trim();
                var a = ((+m[1]) * 3600 + (+m[2]) * 60 + (+m[3])) * 1000 + Number((m[4] + "00").slice(0, 3));
                var z = ((+m[5]) * 3600 + (+m[6]) * 60 + (+m[7])) * 1000 + Number((m[8] + "00").slice(0, 3));
                if (t && z > a) { out.push({ a: a, b: z, t: t }); }
                break;
            }
        });
        out.sort(function (x, y) { return x.a - y.a; });
        for (var k = 1; k < out.length; k++) { if (out[k].a < out[k - 1].b) { out[k - 1].b = Math.max(out[k - 1].a + 1, out[k].a); } }
        return out;
    }

    // ---- read the top-level boxes of the file (headers only) ----
    async function readBytes(file, a, b) { return new Uint8Array(await file.slice(a, b).arrayBuffer()); }

    async function topBoxes(file) {
        var list = [], pos = 0, size = file.size;
        while (pos + 8 <= size) {
            var h = await readBytes(file, pos, Math.min(pos + 16, size));
            var dv = new DataView(h.buffer);
            var len = dv.getUint32(0), type = String.fromCharCode(h[4], h[5], h[6], h[7]), hl = 8;
            if (len === 1) { if (h.length < 16) { break; } len = Number(dv.getBigUint64(8)); hl = 16; }
            else if (len === 0) { len = size - pos; }
            if (len < hl || pos + len > size) { throw new Error("broken mp4"); }
            list.push({ type: type, start: pos, size: len, hl: hl });
            pos += len;
        }
        if (pos !== size && size - pos > 16) { throw new Error("broken mp4"); }
        return list;
    }

    function children(buf, start, end) {
        var out = [], p = start;
        while (p + 8 <= end) {
            var dv = new DataView(buf.buffer, buf.byteOffset + p, 8), len = dv.getUint32(0);
            var type = String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]);
            if (len < 8 || p + len > end) { throw new Error("broken moov"); }
            out.push({ type: type, start: p, end: p + len });
            p += len;
        }
        return out;
    }
    function find(buf, parent, type) { var c = children(buf, parent.start + 8, parent.end); for (var i = 0; i < c.length; i++) { if (c[i].type === type) { return c[i]; } } return null; }

    // ---- the new track ----
    function buildTrak(cues, movieMs, trackId, movieTimescale, opt) {
        opt = opt || {};
        var trackName = String(opt.title || "Sinhala"), code = String(opt.lang || "sin");
        var samples = [], times = [], cursor = 0, i;
        function addSample(bytes, dur) { if (dur > 0) { samples.push(bytes); times.push(dur); } }
        var empty = new Uint8Array([0, 0]);
        cues.forEach(function (c) {
            if (c.a > cursor) { addSample(empty, c.a - cursor); }
            var tb = enc.encode(c.t);
            if (tb.length > 60000) { tb = tb.slice(0, 60000); }
            addSample(cat([new Uint8Array(u16(tb.length)), tb]), c.b - Math.max(c.a, cursor));
            cursor = c.b;
        });
        if (movieMs > cursor) { addSample(empty, movieMs - cursor); cursor = movieMs; }
        if (!samples.length) { throw new Error("no subtitle lines"); }
        var N = samples.length, total = cursor;

        var tx3g = box("tx3g", [zeros(6), u16(1), u32(0), [1, 255], u32(0), zeros(8), u16(0), u16(0), u16(1), [0, 18], u32(0xFFFFFFFF),
            box("ftab", [u16(1), u16(1), [5], Array.prototype.map.call("Serif", function (ch) { return ch.charCodeAt(0); })])]);
        var stsd = box("stsd", [u32(0), u32(1), tx3g]);

        var sttsRuns = [], j;
        for (j = 0; j < N; j++) { var last = sttsRuns[sttsRuns.length - 1]; if (last && last[1] === times[j]) { last[0]++; } else { sttsRuns.push([1, times[j]]); } }
        var stts = box("stts", [u32(0), u32(sttsRuns.length)].concat(sttsRuns.map(function (r) { return u32(r[0]).concat(u32(r[1])); })));
        var stsc = box("stsc", [u32(0), u32(1), u32(1), u32(N), u32(1)]);
        var stsz = box("stsz", [u32(0), u32(0), u32(N)].concat(samples.map(function (s) { return u32(s.length); })));
        var dataLen = 0; for (j = 0; j < N; j++) { dataLen += samples[j].length; }

        var hdlr = box("hdlr", [u32(0), u32(0), str4("sbtl"), zeros(12), Array.prototype.map.call(trackName, function (ch) { return ch.charCodeAt(0) & 127; }).concat([0])]);
        var lang = ((code.charCodeAt(0) - 0x60) << 10) | ((code.charCodeAt(1) - 0x60) << 5) | (code.charCodeAt(2) - 0x60);          // ISO 639-2/T code, "sin" or "eng"
        var mdhd = box("mdhd", [u32(0), u32(0), u32(0), u32(1000), u32(total), u16(lang), u16(0)]);
        var dinf = box("dinf", [box("dref", [u32(0), u32(1), box("url ", [u32(1)])])]);
        var tkhdDur = Math.round(total / 1000 * movieTimescale);
        var tkhd = box("tkhd", [u32(3), u32(0), u32(0), u32(trackId), u32(0), u32(tkhdDur), zeros(8), u16(0), u16(0), u16(0), u16(0),
            u32(0x10000), u32(0), u32(0), u32(0), u32(0x10000), u32(0), u32(0), u32(0), u32(0x40000000), u32(0), u32(0)]);

        return {
            data: cat([cat(samples)]), dataLen: dataLen,
            // the chunk-offset box is added later (it needs the final file position of the data)
            make: function (offset) {
                var co = offset > 0xFFFFFFFF
                    ? box("co64", [u32(0), u32(1), u32(Math.floor(offset / 4294967296)), u32(offset >>> 0)])
                    : box("stco", [u32(0), u32(1), u32(offset)]);
                var stbl = box("stbl", [stsd, stts, stsc, stsz, co]);
                var minf = box("minf", [box("nmhd", [u32(0)]), dinf, stbl]);
                return box("trak", [tkhd, box("mdia", [mdhd, hdlr, minf])]);
            }
        };
    }

    // existing chunk offsets move down when the old moov (before the media data) is cut out
    function shiftOffsets(moov, moovStart, moovSize) {
        var dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
        var root = { start: 0, end: moov.length };
        var traks = children(moov, 8, moov.length).filter(function (c) { return c.type === "trak"; });
        traks.forEach(function (t) {
            var mdia = find(moov, t, "mdia"), minf = mdia && find(moov, mdia, "minf"), stbl = minf && find(moov, minf, "stbl");
            if (!stbl) { return; }
            children(moov, stbl.start + 8, stbl.end).forEach(function (c) {
                if (c.type === "stco") {
                    var n = dv.getUint32(c.start + 12);
                    for (var i = 0; i < n; i++) { var p = c.start + 16 + i * 4, v = dv.getUint32(p); if (v >= moovStart + moovSize) { dv.setUint32(p, v - moovSize); } }
                } else if (c.type === "co64") {
                    var n2 = dv.getUint32(c.start + 12);
                    for (var k = 0; k < n2; k++) { var q = c.start + 16 + k * 8, w = dv.getBigUint64(q); if (w >= BigInt(moovStart + moovSize)) { dv.setBigUint64(q, w - BigInt(moovSize)); } }
                }
            });
        });
        return root;
    }

    async function merge(file, srtText, opt, onP) {
        var rep = function (f) { try { if (onP) { onP(f); } } catch (e) { /* ignore */ } };
        var cues = parseSrt(srtText);
        if (!cues.length) { throw new Error("The subtitle has no lines."); }
        rep(0.1);
        var boxes = await topBoxes(file);
        rep(0.5);
        var moovB = boxes.filter(function (b) { return b.type === "moov"; });
        if (moovB.length !== 1 || boxes.some(function (b) { return b.type === "moof"; })) { throw new Error("not a plain mp4"); }
        var mb = moovB[0];
        if (mb.size > 200 * 1024 * 1024) { throw new Error("moov too big"); }
        var moov = await readBytes(file, mb.start, mb.start + mb.size);
        var top = { start: 0, end: moov.length };
        var kids = children(moov, 8, moov.length);
        if (kids.some(function (c) { return c.type === "cmov"; })) { throw new Error("compressed moov"); }
        var mvhd = kids.filter(function (c) { return c.type === "mvhd"; })[0];
        if (!mvhd) { throw new Error("no mvhd"); }
        var dv = new DataView(moov.buffer, moov.byteOffset, moov.byteLength);
        var ver = moov[mvhd.start + 8], tsOff = mvhd.start + 8 + (ver === 1 ? 20 : 12);
        var timescale = dv.getUint32(tsOff);
        var dur = ver === 1 ? Number(dv.getBigUint64(tsOff + 4)) : dv.getUint32(tsOff + 4);
        var movieMs = Math.round(dur / timescale * 1000);
        if (!timescale || !movieMs) { throw new Error("no duration"); }

        // highest existing track id
        var maxId = 0;
        kids.filter(function (c) { return c.type === "trak"; }).forEach(function (t) {
            var tk = find(moov, t, "tkhd"); if (!tk) { return; }
            var v = moov[tk.start + 8]; maxId = Math.max(maxId, dv.getUint32(tk.start + 8 + (v === 1 ? 20 : 12)));
        });
        var newId = maxId + 1;

        rep(0.8);
        // other subtitle tracks are switched to "not enabled" so players select the Sinhala one by default
        kids.filter(function (c) { return c.type === "trak"; }).forEach(function (t) {
            var mdia = find(moov, t, "mdia"), hd = mdia && find(moov, mdia, "hdlr"), tk = find(moov, t, "tkhd");
            if (!hd || !tk) { return; }
            var ht = String.fromCharCode(moov[hd.start + 16], moov[hd.start + 17], moov[hd.start + 18], moov[hd.start + 19]);
            if (ht === "sbtl" || ht === "subt" || ht === "text" || ht === "clcp") { moov[tk.start + 11] &= 0xFE; }
        });
        shiftOffsets(moov, mb.start, mb.size);

        // layout: every box except moov (original order), then the subtitle data (mdat), then the new moov
        var keep = boxes.filter(function (b) { return b.type !== "moov"; });
        var keepLen = keep.reduce(function (s, b) { return s + b.size; }, 0);
        var track = buildTrak(cues, movieMs, newId, timescale, opt);
        var mdatHdr = new Uint8Array(u32(track.dataLen + 8).concat(str4("mdat")));
        var dataOffset = keepLen + 8;
        var trak = track.make(dataOffset);

        // next_track_ID (the last 4 bytes of mvhd) and the moov size
        var nextOff = mvhd.end - 4;
        if (dv.getUint32(nextOff) <= newId) { dv.setUint32(nextOff, newId + 1); }
        // the new track goes before the first existing subtitle track (players that pick the first subtitle then pick Sinhala)
        var insertAt = moov.length;
        kids.some(function (c) {
            if (c.type !== "trak") { return false; }
            var mdia = find(moov, c, "mdia"), hd = mdia && find(moov, mdia, "hdlr");
            if (!hd) { return false; }
            var ht = String.fromCharCode(moov[hd.start + 16], moov[hd.start + 17], moov[hd.start + 18], moov[hd.start + 19]);
            if (ht === "sbtl" || ht === "subt" || ht === "text" || ht === "clcp") { insertAt = c.start; return true; }
            return false;
        });
        var newMoov = cat([moov.subarray(0, insertAt), trak, moov.subarray(insertAt)]);
        new DataView(newMoov.buffer).setUint32(0, newMoov.length);

        var parts = keep.map(function (b) { return file.slice(b.start, b.start + b.size); });
        parts.push(mdatHdr, track.data, newMoov);
        return new Blob(parts, { type: "video/mp4" });
    }

    window.SinMp4 = { merge: merge };
})();
