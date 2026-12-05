"use strict";
/* SinSubz - mkvmux.js: adds a subtitle track to an MKV (Matroska) file in the browser WITHOUT loading the video into memory.
   The subtitle lines are inserted into the clusters they belong to (so players find them while playing), the Tracks, SeekHead and
   Cues elements are rewritten, and every cluster is reused as a slice of the original File. Result = a Blob of slices + small new pieces.
   window.SinMkv.merge(file, srtText) -> Promise<Blob>. Throws for files it cannot handle (the caller then falls back to ffmpeg). */
(function () {
    var enc = new TextEncoder();
    var ID = { EBML: 0x1A45DFA3, SEGMENT: 0x18538067, SEEKHEAD: 0x114D9B74, SEEK: 0x4DBB, SEEKID: 0x53AB, SEEKPOS: 0x53AC, INFO: 0x1549A966, TSCALE: 0x2AD7B1,
        TRACKS: 0x1654AE6B, TRACKENTRY: 0xAE, TRACKNUM: 0xD7, CLUSTER: 0x1F43B675, TIMECODE: 0xE7, CUES: 0x1C53BB6B, CUEPOINT: 0xBB, CUETRACKPOS: 0xB7, CUECLUSTERPOS: 0xF1 };

    function cat(parts) { var n = 0, i, o, p; for (i = 0; i < parts.length; i++) { n += parts[i].length; } o = new Uint8Array(n); p = 0; for (i = 0; i < parts.length; i++) { o.set(parts[i], p); p += parts[i].length; } return o; }
    function idBytes(id) { var b = []; while (id > 0) { b.unshift(id & 255); id = Math.floor(id / 256); } return new Uint8Array(b); }
    function size8(n) { var b = new Uint8Array(8); b[0] = 1; for (var i = 7; i >= 1; i--) { b[i] = n % 256; n = Math.floor(n / 256); } return b; }
    function uintBytes(n) { var b = []; if (n === 0) { return new Uint8Array([0]); } while (n > 0) { b.unshift(n % 256); n = Math.floor(n / 256); } return new Uint8Array(b); }
    function uint8(n) { var b = new Uint8Array(8); for (var i = 7; i >= 0; i--) { b[i] = n % 256; n = Math.floor(n / 256); } return b; }
    function el(id, payload) { return cat([idBytes(id), size8(payload.length), payload]); }
    function elMin(id, payload) {                          // minimal-length size field (small elements)
        var n = payload.length, sz;
        if (n < 127) { sz = new Uint8Array([0x80 | n]); } else if (n < 16383) { sz = new Uint8Array([0x40 | (n >> 8), n & 255]); } else { sz = size8(n); }
        return cat([idBytes(id), sz, payload]);
    }

    // vint at pos: returns { len, val, unknown }; for IDs pass keepMarker = true
    function vint(b, pos, keepMarker) {
        var first = b[pos]; if (first === undefined || first === 0) { throw new Error("bad vint"); }
        var len = 1, mask = 0x80; while (!(first & mask)) { len++; mask >>= 1; }
        if (pos + len > b.length) { throw new Error("short vint"); }
        var val = keepMarker ? first : (first & (mask - 1)), allOnes = !keepMarker && (first & (mask - 1)) === (mask - 1);
        for (var i = 1; i < len; i++) { val = val * 256 + b[pos + i]; if (!keepMarker && b[pos + i] !== 255) { allOnes = false; } }
        return { len: len, val: val, unknown: allOnes };
    }
    function readUint(b, pos, n) { var v = 0; for (var i = 0; i < n; i++) { v = v * 256 + b[pos + i]; } return v; }
    async function readBytes(file, a, b) { return new Uint8Array(await file.slice(a, b).arrayBuffer()); }

    // children of an in-memory element payload
    function kids(b, start, end) {
        var out = [], p = start;
        while (p < end) {
            var i = vint(b, p, true), s = vint(b, p + i.len, false);
            var dataStart = p + i.len + s.len, dataEnd = s.unknown ? end : dataStart + s.val;
            if (dataEnd > end) { throw new Error("broken element"); }
            out.push({ id: i.val, start: p, ds: dataStart, de: dataEnd });
            p = dataEnd;
        }
        return out;
    }

    function parseSrt(text) {
        var out = [], blocks = String(text || "").replace(/^﻿/, "").replace(/\r/g, "").split(/\n{2,}/);
        var re = /(\d+):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d+):(\d{2}):(\d{2})[,.](\d{1,3})/;
        blocks.forEach(function (b) {
            var lines = b.split("\n");
            for (var i = 0; i < lines.length; i++) {
                var m = re.exec(lines[i]); if (!m) { continue; }
                var t = lines.slice(i + 1).join("\n").replace(/\{\\[^}]*\}/g, "").trim();
                var a = ((+m[1]) * 3600 + (+m[2]) * 60 + (+m[3])) * 1000 + Number((m[4] + "00").slice(0, 3));
                var z = ((+m[5]) * 3600 + (+m[6]) * 60 + (+m[7])) * 1000 + Number((m[8] + "00").slice(0, 3));
                if (t && z > a) { out.push({ a: a, b: z, t: t }); }
                break;
            }
        });
        return out.sort(function (x, y) { return x.a - y.a; });
    }

    async function merge(file, srtText, opt, onP) {
        opt = opt || {};
        var rep = function (f) { try { if (onP) { onP(Math.max(0, Math.min(0.99, f))); } } catch (e) { /* ignore */ } };
        var cues = parseSrt(srtText);
        if (!cues.length) { throw new Error("The subtitle has no lines."); }

        // ---- EBML header + Segment header ----
        var head = await readBytes(file, 0, Math.min(file.size, 64));
        var e0 = vint(head, 0, true);
        if (e0.val !== ID.EBML) { throw new Error("not matroska"); }
        var es = vint(head, e0.len, false), segPos = e0.len + es.len + es.val;
        var sh = await readBytes(file, segPos, Math.min(file.size, segPos + 16));
        var si = vint(sh, 0, true);
        if (si.val !== ID.SEGMENT) { throw new Error("no segment"); }
        var ss = vint(sh, si.len, false);
        var dataStart = segPos + si.len + ss.len, dataEnd = ss.unknown ? file.size : Math.min(file.size, dataStart + ss.val);
        var segUnknown = ss.unknown;

        // ---- top-level children (headers only) ----
        var ch = [], pos = dataStart;
        while (pos < dataEnd) {
            var h = await readBytes(file, pos, Math.min(dataEnd, pos + 16));
            if (h.length < 2) { break; }
            var ii = vint(h, 0, true), s2 = vint(h, ii.len, false);
            if (s2.unknown) { throw new Error("unknown-size element"); }
            var ds = pos + ii.len + s2.len, de = ds + s2.val;
            if (de > dataEnd) { throw new Error("broken segment"); }
            ch.push({ id: ii.val, start: pos, ds: ds, de: de, hl: ii.len + s2.len });
            pos = de;
            rep(0.6 * (pos - dataStart) / Math.max(1, dataEnd - dataStart));
        }
        if (!ch.length) { throw new Error("empty segment"); }
        var clusters = ch.filter(function (c) { return c.id === ID.CLUSTER; });
        var tracksEl = ch.filter(function (c) { return c.id === ID.TRACKS; })[0], infoEl = ch.filter(function (c) { return c.id === ID.INFO; })[0];
        if (!clusters.length || !tracksEl || !infoEl) { throw new Error("no clusters/tracks"); }

        // ---- timestamp scale, tracks ----
        var info = await readBytes(file, infoEl.ds, infoEl.de), scale = 1000000;
        kids(info, 0, info.length).forEach(function (k) { if (k.id === ID.TSCALE) { scale = readUint(info, k.ds, k.de - k.ds); } });
        var tracks = await readBytes(file, tracksEl.ds, tracksEl.de), maxNum = 0;
        kids(tracks, 0, tracks.length).forEach(function (k) {
            if (k.id !== ID.TRACKENTRY) { return; }
            kids(tracks, k.ds, k.de).forEach(function (t) { if (t.id === ID.TRACKNUM) { maxNum = Math.max(maxNum, readUint(tracks, t.ds, t.de - t.ds)); } });
        });
        var num = maxNum + 1;
        if (num > 126) { throw new Error("too many tracks"); }
        var uid = Math.floor(Math.random() * 0xFFFFFFFFFFFF) + 1;
        var text = function (s) { return enc.encode(s); };
        var entry = elMin(ID.TRACKENTRY, cat([elMin(ID.TRACKNUM, uintBytes(num)), elMin(0x73C5, uintBytes(uid)), elMin(0x83, new Uint8Array([17])),
            elMin(0x88, new Uint8Array([1])), elMin(0x55AA, new Uint8Array([0])), elMin(0x9C, new Uint8Array([0])), elMin(0x86, text("S_TEXT/UTF8")),
            elMin(0x22B59C, text(String(opt.lang || "sin"))), elMin(0x536E, text(String(opt.title || "Sinhala")))]));
        // the other subtitle tracks must not be "default" any more, or players keep showing them instead of the Sinhala one
        var oldEntries = kids(tracks, 0, tracks.length).map(function (k) {
            if (k.id !== ID.TRACKENTRY) { return tracks.slice(k.start, k.de); }
            var ks = kids(tracks, k.ds, k.de), isSub = ks.some(function (t) { return t.id === 0x83 && tracks[t.ds] === 17; });
            if (!isSub) { return tracks.slice(k.start, k.de); }
            var keepParts = ks.filter(function (t) { return t.id !== 0x88; }).map(function (t) { return tracks.slice(t.start, t.de); });
            keepParts.push(elMin(0x88, new Uint8Array([0])));
            return el(ID.TRACKENTRY, cat(keepParts));
        });
        // the Sinhala track goes BEFORE the other subtitle tracks: players that simply pick the first subtitle track then pick it
        var firstSub = -1;
        kids(tracks, 0, tracks.length).forEach(function (k, i) {
            if (firstSub >= 0 || k.id !== ID.TRACKENTRY) { return; }
            if (kids(tracks, k.ds, k.de).some(function (t) { return t.id === 0x83 && tracks[t.ds] === 17; })) { firstSub = i; }
        });
        if (firstSub < 0) { oldEntries.push(entry); } else { oldEntries.splice(firstSub, 0, entry); }
        var newTracks = el(ID.TRACKS, cat(oldEntries));

        // ---- cluster times (first child of each cluster is its Timecode) ----
        var times = [], tcEnd = [];
        for (var c = 0; c < clusters.length; c++) {
            var cb = await readBytes(file, clusters[c].ds, Math.min(clusters[c].de, clusters[c].ds + 24)), t = -1;
            var p = 0;
            while (p < cb.length - 2) {
                var ei = vint(cb, p, true), es2 = vint(cb, p + ei.len, false);
                if (ei.val === ID.TIMECODE) { t = readUint(cb, p + ei.len + es2.len, es2.val); tcEnd.push(p + ei.len + es2.len + es2.val); break; }
                p += ei.len + es2.len + es2.val;
            }
            if (t < 0) { throw new Error("cluster without timecode"); }
            times.push(t);
            rep(0.6 + 0.35 * (c + 1) / clusters.length);
        }
        for (var q = 1; q < times.length; q++) { if (times[q] < times[q - 1]) { throw new Error("clusters not in order"); } }

        // ---- subtitle blocks per cluster ----
        var extra = clusters.map(function () { return []; });
        var ci = 0;
        cues.forEach(function (cu) {
            var a = Math.round(cu.a * 1e6 / scale), d = Math.max(1, Math.round((cu.b - cu.a) * 1e6 / scale));
            while (ci + 1 < times.length && times[ci + 1] <= a) { ci++; }
            var rel = a - times[ci];
            if (rel < -32768 || rel > 32767) { throw new Error("cluster too long"); }
            var blockBody = cat([new Uint8Array([0x80 | num, (rel >> 8) & 255, rel & 255, 0]), enc.encode(cu.t)]);
            extra[ci].push(elMin(0xA0, cat([elMin(0xA1, blockBody), elMin(0x9B, uintBytes(d))])));
        });
        var extraBytes = extra.map(function (l) { return l.length ? cat(l) : new Uint8Array(0); });

        // ---- SeekHead(s) and Cues: parsed now, rebuilt after the layout is known ----
        var seekHeads = [], cuesEl = null;
        for (var x = 0; x < ch.length; x++) {
            if (ch[x].id === ID.SEEKHEAD) {
                var sb = await readBytes(file, ch[x].ds, ch[x].de), ents = [];
                kids(sb, 0, sb.length).forEach(function (k) {
                    if (k.id !== ID.SEEK) { return; }
                    var sid = null, spos = null;
                    kids(sb, k.ds, k.de).forEach(function (m) { if (m.id === ID.SEEKID) { sid = sb.slice(m.ds, m.de); } else if (m.id === ID.SEEKPOS) { spos = readUint(sb, m.ds, m.de - m.ds); } });
                    if (sid && spos !== null) { ents.push({ sid: sid, pos: spos }); }
                });
                ch[x].seek = ents;
            }
            if (ch[x].id === ID.CUES) { cuesEl = ch[x]; }
        }
        var cuePoints = [];
        if (cuesEl) {
            var cb2 = await readBytes(file, cuesEl.ds, cuesEl.de);
            kids(cb2, 0, cb2.length).forEach(function (cp) {
                if (cp.id !== ID.CUEPOINT) { return; }
                var pt = { items: [] };
                kids(cb2, cp.ds, cp.de).forEach(function (m) {
                    if (m.id === ID.CUETRACKPOS) {
                        var tp = [];
                        kids(cb2, m.ds, m.de).forEach(function (n) { tp.push(n.id === ID.CUECLUSTERPOS ? { pos: readUint(cb2, n.ds, n.de - n.ds) } : { raw: cb2.slice(n.start, n.de) }); });
                        pt.items.push({ tp: tp });
                    } else { pt.items.push({ raw: cb2.slice(m.start, m.de) }); }
                });
                cuePoints.push(pt);
            });
        }
        function buildCues(map) {
            var pts = cuePoints.map(function (pt) {
                return el(ID.CUEPOINT, cat(pt.items.map(function (it) {
                    if (!it.tp) { return it.raw; }
                    return el(ID.CUETRACKPOS, cat(it.tp.map(function (n) {
                        return n.raw ? n.raw : cat([idBytes(ID.CUECLUSTERPOS), size8(8), uint8(map(n.pos))]);
                    })));
                })));
            });
            return el(ID.CUES, cat(pts));
        }
        function buildSeek(ents, map) { return el(ID.SEEKHEAD, cat(ents.map(function (e) { return el(ID.SEEK, cat([el(ID.SEEKID, e.sid), el(ID.SEEKPOS, uint8(map(e.pos)))])); }))); }

        // ---- layout (positions are relative to the segment data start) ----
        var ident = function (v) { return v; };
        var newLen = ch.map(function (c, k) {
            if (c.id === ID.TRACKS) { return newTracks.length; }
            if (c.id === ID.CLUSTER) { return 4 + 8 + (c.de - c.ds) + extraBytes[clusters.indexOf(c)].length; }
            if (c.id === ID.CUES) { return buildCues(ident).length; }
            if (c.id === ID.SEEKHEAD) { return buildSeek(c.seek || [], ident).length; }
            return c.de - c.start;
        });
        var newRel = [], acc = 0, byOld = {};
        ch.forEach(function (c, k) { newRel.push(acc); byOld[c.start - dataStart] = acc; acc += newLen[k]; });
        var map = function (oldRel) { if (byOld[oldRel] === undefined) { throw new Error("seek target not found"); } return byOld[oldRel]; };
        // (a stale SeekHead pointer to something that is not a top-level element is dropped instead of failing)
        var safeMap = function (oldRel) { return byOld[oldRel] === undefined ? 0 : byOld[oldRel]; };

        var parts = [file.slice(0, dataStart)];
        var segSize = acc, segHdr = cat([idBytes(ID.SEGMENT), segUnknown ? new Uint8Array([1, 255, 255, 255, 255, 255, 255, 255]) : size8(segSize)]);
        // the original Segment header is replaced: its size field changes
        parts = [file.slice(0, segPos), segHdr];
        ch.forEach(function (c, k) {
            if (c.id === ID.TRACKS) { parts.push(newTracks); }
            else if (c.id === ID.CLUSTER) {
                var idx = clusters.indexOf(c);
                parts.push(cat([idBytes(ID.CLUSTER), size8((c.de - c.ds) + extraBytes[idx].length)]));
                // the subtitle blocks go right after the cluster's Timecode (the start of the cluster), so players receive them before the
                // video of that cluster is shown; at the end of the cluster they would arrive too late for the first lines
                if (extraBytes[idx].length) { parts.push(file.slice(c.ds, c.ds + tcEnd[idx]), extraBytes[idx], file.slice(c.ds + tcEnd[idx], c.de)); }
                else { parts.push(file.slice(c.ds, c.de)); }
            }
            else if (c.id === ID.CUES) { parts.push(buildCues(safeMap)); }
            else if (c.id === ID.SEEKHEAD) { parts.push(buildSeek(c.seek || [], safeMap)); }
            else { parts.push(file.slice(c.start, c.de)); }
        });
        return new Blob(parts, { type: "video/x-matroska" });
    }

    window.SinMkv = { merge: merge };
})();
