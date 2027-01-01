/**
 * Mega Grab — Image Provenance Metadata Embedder (EXIF APP1 + XMP + PNG tEXt)
 *
 * Adapted from orphic (MIT License, https://github.com/martesi/orphic).
 * Pure zero-dependency binary manipulation — runs in MAIN world and Node.js.
 * Exposes `globalThis.__LGH_META__`.
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_META__) return;

  const MAX_FIELD_LEN = 2048;
  const SENSITIVE_PARAMS = /^(?:token|sig|signature|auth|key|expires|exp|oe|oh|ccb|_nc_ohc|_nc_ht|x-amz-[a-z0-9-]+|policy|key-pair-id|hash|hmac|session|jwt|access_token)$/i;

  const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes, start = 0, end = bytes.length) {
    let crc = 0xffffffff;
    for (let i = start; i < end; i++) {
      crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  const encoder = new TextEncoder();

  function sanitizeText(val, maxLen = MAX_FIELD_LEN) {
    if (typeof val !== "string") return "";
    const trimmed = val.replace(/\0/g, "").trim();
    return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
  }

  function redactUrl(rawUrl) {
    const clean = sanitizeText(rawUrl, MAX_FIELD_LEN);
    if (!clean) return "";
    try {
      const u = new URL(clean);
      const toDelete = [];
      u.searchParams.forEach((_, k) => {
        if (SENSITIVE_PARAMS.test(k)) toDelete.push(k);
      });
      for (const k of toDelete) u.searchParams.delete(k);
      return u.href;
    } catch {
      return clean;
    }
  }

  function escapeXml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function normalizeMeta(meta = {}) {
    return {
      sourceUrl: redactUrl(meta.sourceUrl || meta.url || ""),
      pageUrl: redactUrl(meta.pageUrl || ""),
      author: sanitizeText(meta.author || "", 512),
      caption: sanitizeText(meta.caption || meta.title || "", MAX_FIELD_LEN),
      capturedAt: sanitizeText(meta.capturedAt || new Date().toISOString(), 64),
      software: "Mega Grab",
    };
  }

  function toAsciiZ(str) {
    const ascii = String(str || "").replace(/[^\x20-\x7e]/g, "?");
    const out = new Uint8Array(ascii.length + 1);
    for (let i = 0; i < ascii.length; i++) out[i] = ascii.charCodeAt(i);
    out[ascii.length] = 0;
    return out;
  }

  function buildExifSegment(norm) {
    // Minimal little-endian TIFF header + IFD0 with ImageDescription (0x010E),
    // Software (0x0131), Artist (0x013B), Copyright/Source (0x8298)
    const entries = [];
    const desc = [norm.caption, norm.sourceUrl ? `Source: ${norm.sourceUrl}` : ""].filter(Boolean).join(" | ");
    if (desc) entries.push({ tag: 0x010e, data: toAsciiZ(desc) });
    entries.push({ tag: 0x0131, data: toAsciiZ(norm.software) });
    if (norm.author) entries.push({ tag: 0x013b, data: toAsciiZ(norm.author) });
    if (norm.pageUrl) entries.push({ tag: 0x8298, data: toAsciiZ(norm.pageUrl) });
    entries.sort((a, b) => a.tag - b.tag);

    const ifdOffset = 8;
    const ifdSize = 2 + entries.length * 12 + 4;
    let dataCursor = ifdOffset + ifdSize;
    const dataOffsets = [];
    for (const e of entries) {
      if (e.data.length <= 4) {
        dataOffsets.push(null);
      } else {
        dataOffsets.push(dataCursor);
        dataCursor += e.data.length;
      }
    }

    const tiffLen = dataCursor;
    const exifHeader = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
    const payloadLen = exifHeader.length + tiffLen;
    if (payloadLen + 2 > 0xffff) return null;

    const seg = new Uint8Array(4 + payloadLen);
    const view = new DataView(seg.buffer);
    seg[0] = 0xff;
    seg[1] = 0xe1; // APP1
    view.setUint16(2, payloadLen + 2, false);
    seg.set(exifHeader, 4);

    const base = 4 + exifHeader.length;
    // "II" little-endian TIFF header
    seg[base] = 0x49;
    seg[base + 1] = 0x49;
    view.setUint16(base + 2, 42, true);
    view.setUint32(base + 4, ifdOffset, true);

    view.setUint16(base + ifdOffset, entries.length, true);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const off = base + ifdOffset + 2 + i * 12;
      view.setUint16(off, e.tag, true);
      view.setUint16(off + 2, 2, true); // ASCII
      view.setUint32(off + 4, e.data.length, true);
      if (dataOffsets[i] === null) {
        seg.set(e.data, off + 8);
      } else {
        view.setUint32(off + 8, dataOffsets[i], true);
        seg.set(e.data, base + dataOffsets[i]);
      }
    }
    view.setUint32(base + ifdOffset + 2 + entries.length * 12, 0, true);
    return seg;
  }

  function buildXmpSegment(norm) {
    const xmpXml = [
      `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
      `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
      `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`,
      `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">`,
      `<xmp:CreatorTool>${escapeXml(norm.software)}</xmp:CreatorTool>`,
      norm.capturedAt ? `<xmp:CreateDate>${escapeXml(norm.capturedAt)}</xmp:CreateDate>` : "",
      norm.sourceUrl ? `<dc:source>${escapeXml(norm.sourceUrl)}</dc:source>` : "",
      norm.author ? `<dc:creator><rdf:Seq><rdf:li>${escapeXml(norm.author)}</rdf:li></rdf:Seq></dc:creator>` : "",
      norm.caption ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(norm.caption)}</rdf:li></rdf:Alt></dc:description>` : "",
      `</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`,
    ].join("");

    const ns = encoder.encode("http://ns.adobe.com/xap/1.0/\0");
    const body = encoder.encode(xmpXml);
    const payloadLen = ns.length + body.length;
    if (payloadLen + 2 > 0xffff) return null;

    const seg = new Uint8Array(4 + payloadLen);
    const view = new DataView(seg.buffer);
    seg[0] = 0xff;
    seg[1] = 0xe1;
    view.setUint16(2, payloadLen + 2, false);
    seg.set(ns, 4);
    seg.set(body, 4 + ns.length);
    return seg;
  }

  function embedJpegMetadata(bytes, norm) {
    if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
    const exifSeg = buildExifSegment(norm);
    const xmpSeg = buildXmpSegment(norm);
    const inserts = [exifSeg, xmpSeg].filter(Boolean);
    if (inserts.length === 0) return bytes;

    // Insert right after SOI (or after initial JFIF APP0 if present)
    let insertAt = 2;
    if (bytes.byteLength >= 6 && bytes[2] === 0xff && bytes[3] === 0xe0) {
      const app0Len = (bytes[4] << 8) | bytes[5];
      if (app0Len >= 2 && 4 + app0Len <= bytes.byteLength) {
        insertAt = 4 + app0Len;
      }
    }

    const extraLen = inserts.reduce((sum, s) => sum + s.byteLength, 0);
    const out = new Uint8Array(bytes.byteLength + extraLen);
    out.set(bytes.subarray(0, insertAt), 0);
    let cursor = insertAt;
    for (const seg of inserts) {
      out.set(seg, cursor);
      cursor += seg.byteLength;
    }
    out.set(bytes.subarray(insertAt), cursor);
    return out;
  }

  function buildPngTextChunk(keyword, value) {
    const keyBytes = encoder.encode(keyword);
    const valBytes = encoder.encode(value);
    const isAscii = Array.from(valBytes).every((c) => c >= 0x20 && c <= 0x7e);
    let typeStr = "tEXt";
    let data;
    if (isAscii) {
      data = new Uint8Array(keyBytes.length + 1 + valBytes.length);
      data.set(keyBytes, 0);
      data[keyBytes.length] = 0;
      data.set(valBytes, keyBytes.length + 1);
    } else {
      // iTXt: keyword\0 + compressionFlag(0) + compressionMethod(0) + lang\0 + translatedKey\0 + UTF-8 text
      typeStr = "iTXt";
      data = new Uint8Array(keyBytes.length + 5 + valBytes.length);
      data.set(keyBytes, 0);
      data[keyBytes.length] = 0;
      data[keyBytes.length + 1] = 0;
      data[keyBytes.length + 2] = 0;
      data[keyBytes.length + 3] = 0;
      data[keyBytes.length + 4] = 0;
      data.set(valBytes, keyBytes.length + 5);
    }

    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i++) chunk[4 + i] = typeStr.charCodeAt(i);
    chunk.set(data, 8);
    const crc = crc32(chunk, 4, 8 + data.length);
    view.setUint32(8 + data.length, crc, false);
    return chunk;
  }

  function embedPngMetadata(bytes, norm) {
    if (bytes.byteLength < 33) return bytes;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    if (!isPng) return bytes;

    const pairs = [
      ["Software", norm.software],
      ["Source", norm.sourceUrl],
      ["Author", norm.author],
      ["Description", norm.caption],
      ["Creation Time", norm.capturedAt],
    ].filter(([, v]) => Boolean(v));
    if (pairs.length === 0) return bytes;

    const chunks = pairs.map(([k, v]) => buildPngTextChunk(k, v));

    // Locate first IDAT (or right after IHDR at offset 33)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let insertAt = 33;
    let off = 8;
    while (off + 12 <= bytes.byteLength) {
      const len = view.getUint32(off, false);
      const type = String.fromCharCode(bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]);
      if (type === "IDAT" || type === "IEND") {
        insertAt = off;
        break;
      }
      off += 12 + len;
    }

    const extraLen = chunks.reduce((s, c) => s + c.byteLength, 0);
    const out = new Uint8Array(bytes.byteLength + extraLen);
    out.set(bytes.subarray(0, insertAt), 0);
    let cursor = insertAt;
    for (const c of chunks) {
      out.set(c, cursor);
      cursor += c.byteLength;
    }
    out.set(bytes.subarray(insertAt), cursor);
    return out;
  }

  function embedImageMetadata(input, mime = "", meta = {}) {
    if (!input) return input;
    const bytes = input instanceof Uint8Array
      ? input
      : new Uint8Array(input instanceof ArrayBuffer ? input : input.buffer, input.byteOffset || 0, input.byteLength || 0);
    const norm = normalizeMeta(meta);
    const lowerMime = String(mime || "").toLowerCase();
    const isJpeg = lowerMime.includes("jpeg") || lowerMime.includes("jpg") || (bytes[0] === 0xff && bytes[1] === 0xd8);
    const isPng = lowerMime.includes("png") || (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47);
    if (isJpeg) return embedJpegMetadata(bytes, norm);
    if (isPng) return embedPngMetadata(bytes, norm);
    return bytes;
  }

  globalThis.__LGH_META__ = {
    redactUrl,
    normalizeMeta,
    embedImageMetadata,
    embedJpegMetadata,
    embedPngMetadata,
    crc32,
  };
})();
