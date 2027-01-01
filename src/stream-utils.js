/**
 * Mega Grab — Pure Tier 1 Stream Detection, Filtering, Grouping & Validation Utilities
 *
 * Exposes `window.__LGH_UTILS__` (and `globalThis.__LGH_UTILS__` in Node.js for unit tests).
 * Pure logic only — never touches `chrome.*` or the DOM.
 *
 * Modules:
 * 1. Manifest classification, absolutizing & synthetic `blob:` identities
 * 2. Regex rewrite & block capture rules
 * 3. Video + Audio track pairing (200 ms window)
 * 4. HLS playlist variant grouping
 * 5. HLS `HEAD` segment size estimation math
 * 6. Binary magic-byte validation & disguised image-wrapper stripping
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_UTILS__) return;

  // =========================================================================
  // 1. MANIFEST CLASSIFICATION, ABSOLUTIZING & SYNTHETIC IDENTITIES
  // =========================================================================

  const SYNTHETIC_ORIGIN = "https://deep-search.lgh.invalid";
  const MAX_CLASSIFY_SCAN = 4096;
  const MAX_BODY_BYTES = 4 * 1024 * 1024;
  const MANIFEST_HINT = /#EXTM3U|\.m3u8|\.m3u(?![a-z0-9])/i;
  const MEDIA_URL_PATH = /\.(m3u8|m3u)(?:$|[?#])/i;
  const URI_ATTRIBUTE = /URI="([^"]*)"/gi;

  function classifyManifest(text) {
    if (typeof text !== "string" || text.length === 0) return null;
    let head = text.length > MAX_CLASSIFY_SCAN ? text.slice(0, MAX_CLASSIFY_SCAN) : text;
    if (head.charCodeAt(0) === 0xfeff) head = head.slice(1);
    head = head.replace(/^\s+/, "");
    if (head.length === 0) return null;
    if (head.slice(0, 7).toUpperCase() === "#EXTM3U") return "hls";
    if (head.charAt(0) === "<") {
      if (/<MPD[\s>]/i.test(head)) return "dash";
      if (/urn:mpeg:dash:schema:mpd/i.test(head)) return "dash";
    }
    return null;
  }

  function resolveUrl(value, base) {
    if (typeof value !== "string" || value.trim() === "") return null;
    try {
      return new URL(value, base).href;
    } catch {
      return null;
    }
  }

  function absolutizeLine(line, base) {
    const trimmed = line.trim();
    if (trimmed === "") return line;
    if (trimmed.charAt(0) === "#") {
      if (trimmed.indexOf("URI=") === -1) return line;
      return line.replace(URI_ATTRIBUTE, (match, value) => {
        const absolute = resolveUrl(value, base);
        return absolute === null ? match : `URI="${absolute}"`;
      });
    }
    const absolute = resolveUrl(trimmed, base);
    if (absolute === null || absolute === trimmed) return line;
    return line.replace(trimmed, () => absolute);
  }

  function absolutizeManifest(text, baseUrl) {
    if (typeof text !== "string" || text === "") return text;
    let base;
    try {
      base = new URL(baseUrl);
    } catch {
      return text;
    }
    const parts = text.split(/(\r\n|\n|\r)/);
    for (let i = 0; i < parts.length; i += 2) {
      parts[i] = absolutizeLine(parts[i], base);
    }
    return parts.join("");
  }

  function randomId() {
    try {
      const uuid = globalThis.crypto?.randomUUID?.();
      if (typeof uuid === "string") return uuid.replace(/-/g, "");
    } catch {}
    let id = "";
    while (id.length < 32) {
      id += Math.random().toString(16).slice(2);
    }
    return id.slice(0, 32);
  }

  function syntheticManifestUrl(pageUrl) {
    let host;
    try {
      const parsed = new URL(pageUrl);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      host = parsed.host;
    } catch {
      return null;
    }
    if (!host) return null;
    return `${SYNTHETIC_ORIGIN}/${encodeURIComponent(host)}/${randomId()}.m3u8`;
  }

  function hashText(text) {
    let hash = 5381;
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return (hash >>> 0).toString(36) + ":" + text.length;
  }

  function toHttpUrl(value) {
    if (typeof value !== "string" || value === "") return null;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
      return parsed.href;
    } catch {
      return null;
    }
  }

  // =========================================================================
  // 2. REGEX REWRITE & BLOCK CAPTURE RULES
  // =========================================================================

  const DEFAULT_CAPTURE_RULES = Object.freeze([
    // Rewrite Instagram & Facebook byte-range fragment URLs into full-file URLs
    Object.freeze({
      pattern: "(^https://scontent[a-z0-9-]*\\.cdninstagram\\.com/.*)&bytestart=.*",
      flags: "i",
      action: "accept",
      ext: "",
      enabled: true,
    }),
    Object.freeze({
      pattern: "(^https://.*\\.fbcdn\\.net/.*)&bytestart=.*",
      flags: "i",
      action: "accept",
      ext: "",
      enabled: true,
    }),
    // Block Bilibili live-bvc endless segments
    Object.freeze({
      pattern: "^https?://[^/]*\\.bilivideo\\.(com|cn)/.*live-bvc/.*m4s",
      flags: "i",
      action: "block",
      ext: "",
      enabled: true,
    }),
    // Block analytics, telemetry, and ad beacons
    Object.freeze({
      pattern: "^https?://[^/]*(?:doubleclick\\.net|googlesyndication\\.com|google-analytics\\.com|googletagmanager\\.com|scorecardresearch\\.com|moatads\\.com|imrworldwide\\.com|conviva\\.com|mux\\.com/beacon)/",
      flags: "i",
      action: "block",
      ext: "",
      enabled: true,
    }),
    // Block SSAI / VAST / ad-pod manifests
    Object.freeze({
      pattern: "(?:^|[/?&_-])(?:vmap|vast|adbreak|ad_?pod|preroll|midroll|postroll|dai\\.google\\.com|pubads\\.g\\.doubleclick\\.net)(?:$|[/?&_.-])",
      flags: "i",
      action: "block",
      ext: "",
      enabled: true,
    }),
    // Block subtitle-only / caption-only .m3u8 playlists
    Object.freeze({
      pattern: "/(?:subtitles?|captions?|webvtt|vtt|closed[-_]?captions?)[/_-][^/]*\\.m3u8(?:[?#]|$)",
      flags: "i",
      action: "block",
      ext: "",
      enabled: true,
    }),
  ]);

  function compileRegexRules(rules) {
    if (!Array.isArray(rules)) return [];
    const compiled = [];
    for (const entry of rules) {
      const raw = typeof entry === "string" ? { pattern: entry } : entry;
      if (!raw || typeof raw !== "object") continue;

      const pattern = typeof raw.pattern === "string" ? raw.pattern : "";
      const flags = typeof raw.flags === "string" ? raw.flags : "i";
      const action = raw.action === "block" ? "block" : "accept";
      const ext = typeof raw.ext === "string" ? raw.ext.trim().toLowerCase() : "";
      const wanted = raw.enabled !== false;

      const rule = { pattern, flags, action, ext, enabled: wanted, regex: null, error: null };
      if (pattern === "") {
        rule.enabled = false;
        rule.error = "Empty pattern";
        compiled.push(rule);
        continue;
      }

      try {
        rule.regex = new RegExp(pattern, flags);
      } catch (err) {
        try {
          rule.regex = new RegExp(pattern, "i");
          rule.flags = "i";
        } catch {
          rule.regex = null;
          rule.enabled = false;
          rule.error = err?.message ? String(err.message) : "Invalid regular expression";
        }
      }
      compiled.push(rule);
    }
    return compiled;
  }

  function safeDecode(value) {
    if (typeof value !== "string") return "";
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  function rebuildUrl(url, match) {
    if (match.length <= 1) return url;
    const joined = match.slice(1).map(safeDecode).join("");
    if (joined === "") return url;
    if (/^https?:\/\//i.test(joined)) return joined;

    let protocol = "https:";
    try {
      protocol = new URL(url).protocol;
    } catch {
      protocol = "https:";
    }
    return joined.startsWith("//")
      ? `${protocol}${joined}`
      : `${protocol}//${joined.replace(/^\/+/, "")}`;
  }

  function applyCaptureRules(url, compiled) {
    if (typeof url !== "string" || url === "") return { action: "pass", url };
    if (!Array.isArray(compiled) || compiled.length === 0) return { action: "pass", url };

    const usable = compiled.filter((r) => r && r.enabled && r.regex instanceof RegExp);

    for (const rule of usable) {
      if (rule.action !== "block") continue;
      rule.regex.lastIndex = 0;
      if (rule.regex.exec(url) !== null) {
        return { action: "block", url, rule };
      }
    }

    for (const rule of usable) {
      if (rule.action === "block") continue;
      rule.regex.lastIndex = 0;
      const match = rule.regex.exec(url);
      if (match === null) continue;
      const nextUrl = rebuildUrl(url, match);
      return {
        action: nextUrl !== url ? "rewrite" : "accept",
        url: nextUrl,
        ext: rule.ext || undefined,
        rule,
      };
    }

    return { action: "pass", url };
  }

  function isSubtitleOnlyPlaylist(text) {
    if (typeof text !== "string" || !text.includes("#EXTM3U")) return false;
    if (text.includes("#EXT-X-STREAM-INF")) return false;
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const segs = lines.filter((l) => !l.startsWith("#"));
    if (segs.length === 0) return false;
    return segs.every((s) => /\.(?:vtt|webvtt|srt|ttml)(?:[?#]|$)/i.test(s));
  }

  // =========================================================================
  // 3. VIDEO + AUDIO TRACK PAIRING (200 MS WINDOW)
  // =========================================================================

  const DEFAULT_PAIR_WINDOW_MS = 200;

  function classifyDirectMediaTrack(url, contentType = "") {
    const ct = String(contentType || "").toLowerCase();
    const strUrl = String(url || "");
    const lowerUrl = strUrl.toLowerCase();

    // Explicit MIME type takes precedence
    if (ct.startsWith("audio/") || /mime=audio(?:%2f|\/)/i.test(strUrl)) {
      return { mediaType: "audio", ext: ct.includes("webm") ? "webm" : ct.includes("mpeg") ? "mp3" : "m4a" };
    }
    if (ct.startsWith("video/") || /mime=video(?:%2f|\/)/i.test(strUrl)) {
      const m = lowerUrl.match(/\.(mp4|webm|m4v|mov)(?:[?#]|$)/);
      const ext = m ? m[1] : ct.includes("webm") ? "webm" : ct.includes("quicktime") ? "mov" : "mp4";
      return { mediaType: "video", ext };
    }

    // Extension-based fallback
    let pathname = lowerUrl;
    try {
      pathname = new URL(strUrl).pathname.toLowerCase();
    } catch {}

    const audioMatch = pathname.match(/\.(m4a|aac|mp3|opus|ogg)(?:$)/);
    if (audioMatch) {
      return { mediaType: "audio", ext: audioMatch[1] };
    }
    const videoMatch = pathname.match(/\.(mp4|webm|m4v|mov)(?:$)/);
    if (videoMatch) {
      // Some CDNs serve audio-only MP4 with "audio" in path/query
      if (/(?:^|[/_?&=-])audio(?:[/_?&=-]|$)/i.test(lowerUrl) && !/(?:^|[/_?&=-])video(?:[/_?&=-]|$)/i.test(lowerUrl)) {
        return { mediaType: "audio", ext: "m4a" };
      }
      return { mediaType: "video", ext: videoMatch[1] };
    }
    return null;
  }

  function isPairableType(mediaType) {
    return mediaType === "video" || mediaType === "audio";
  }

  function timeOf(entry) {
    const value = Number(entry?.detectedAt);
    return Number.isFinite(value) ? value : 0;
  }

  function pairTracks(media, windowMs = DEFAULT_PAIR_WINDOW_MS) {
    const list = Array.isArray(media) ? media.filter(Boolean) : [];
    if (list.length < 2) return { pairs: [], singles: list.slice() };

    const candidates = list
      .filter((m) => isPairableType(m.mediaType))
      .sort((a, b) => timeOf(a) - timeOf(b));

    const paired = new Set();
    const pairs = [];

    for (let i = 0; i < candidates.length - 1; i++) {
      const current = candidates[i];
      if (paired.has(current)) continue;
      for (let j = i + 1; j < candidates.length; j++) {
        const next = candidates[j];
        if (paired.has(next)) continue;
        if (timeOf(next) - timeOf(current) > windowMs) break;
        if (next.mediaType === current.mediaType) continue;
        const video = current.mediaType === "video" ? current : next;
        const audio = current.mediaType === "audio" ? current : next;
        paired.add(current);
        paired.add(next);
        pairs.push({ video, audio, detectedAt: Math.max(timeOf(video), timeOf(audio)) });
        break;
      }
    }

    return { pairs, singles: list.filter((m) => !paired.has(m)) };
  }

  // =========================================================================
  // 4. HLS PLAYLIST GROUPING
  // =========================================================================

  const MASTER_NAMES = new Set([
    "master",
    "playlist",
    "index",
    "main",
    "manifest",
    "stream",
  ]);

  const QUALITY_LABELS = new Set([
    "high",
    "medium",
    "low",
    "sd",
    "hd",
    "fhd",
    "uhd",
    "best",
    "auto",
  ]);

  function getHlsVariantToken(filename) {
    if (!filename) return "";
    const lower = String(filename).toLowerCase();
    const extStripped = lower.replace(/\.m3u8(\?.*)?$/, "");
    const base = extStripped.split("?")[0];
    if (!base) return "";
    if (MASTER_NAMES.has(base)) return "master";
    if (/^\d{3,4}p?$/.test(base)) return "master";
    if (QUALITY_LABELS.has(base)) return "master";
    return base;
  }

  function getHlsGroupKey(url) {
    try {
      const u = new URL(url);
      if (u.origin === SYNTHETIC_ORIGIN) return u.href;
      const parts = u.pathname.split("/");
      const filename = parts.pop() || "";
      const dir = parts.join("/");
      const variant = getHlsVariantToken(filename);
      return `${u.origin}${dir}|${variant}`;
    } catch {
      return String(url || "");
    }
  }

  // =========================================================================
  // 5. HLS HEAD SIZE ESTIMATION
  // =========================================================================

  const DEFAULT_SAMPLE_COUNT = 10;

  function estimateTotalBytes(sampleSizes, segmentCount) {
    const usable = (Array.isArray(sampleSizes) ? sampleSizes : [])
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0);
    if (usable.length === 0) return null;
    if (!Number.isFinite(segmentCount) || segmentCount <= 0) return null;
    const average = usable.reduce((sum, n) => sum + n, 0) / usable.length;
    return Math.round(average * segmentCount);
  }

  // =========================================================================
  // 6. BINARY MAGIC-BYTE VALIDATION & IMAGE-WRAPPER STRIPPING
  // =========================================================================

  const MIN_SNIFF_BYTES = 8;
  const TS_PACKET_SIZE = 188;
  const TS_SCAN_LIMIT = 512;
  const TS_MIN_SYNC_HITS = 2;

  const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const PNG_IEND = [0x49, 0x45, 0x4e, 0x44];
  const PNG_IEND_TRAILER = 8;
  const JPEG_EOI_TRAILER = 2;

  const UTF8_BOM = [0xef, 0xbb, 0xbf];
  const HTML_PROBE_BYTES = 128;
  const HTML_PREFIXES = ["<!doctype", "<html"];

  function toBytes(buffer) {
    if (buffer === null || buffer === undefined) return null;
    if (buffer instanceof Uint8Array) return buffer;
    if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
    if (ArrayBuffer.isView(buffer)) {
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    }
    if (Array.isArray(buffer)) return Uint8Array.from(buffer);
    return null;
  }

  function matchesAt(bytes, pattern, offset) {
    if (offset + pattern.length > bytes.length) return false;
    for (let i = 0; i < pattern.length; i += 1) {
      if (bytes[offset + i] !== pattern[i]) return false;
    }
    return true;
  }

  function indexOfPattern(bytes, pattern, from) {
    const last = bytes.length - pattern.length;
    for (let i = Math.max(0, from); i <= last; i += 1) {
      if (matchesAt(bytes, pattern, i)) return i;
    }
    return -1;
  }

  function isMpegTs(bytes) {
    const scanEnd = Math.min(TS_SCAN_LIMIT, bytes.length);
    for (let start = 0; start < scanEnd; start += 1) {
      if (bytes[start] !== 0x47) continue;
      let hits = 1;
      for (let at = start + TS_PACKET_SIZE; at < bytes.length; at += TS_PACKET_SIZE) {
        if (bytes[at] !== 0x47) break;
        hits += 1;
        if (hits >= TS_MIN_SYNC_HITS) return true;
      }
    }
    return false;
  }

  function looksLikeHtml(buffer) {
    const bytes = toBytes(buffer);
    if (!bytes || bytes.length === 0) return false;

    let start = 0;
    if (matchesAt(bytes, UTF8_BOM, 0)) start = UTF8_BOM.length;
    while (start < bytes.length) {
      const byte = bytes[start];
      const isSpace =
        byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x0c || byte === 0x0b;
      if (!isSpace) break;
      start += 1;
    }
    if (start >= bytes.length) return false;

    const end = Math.min(bytes.length, start + HTML_PROBE_BYTES);
    let head = "";
    for (let i = start; i < end; i += 1) {
      head += String.fromCharCode(bytes[i]);
    }
    head = head.toLowerCase();
    if (HTML_PREFIXES.some((prefix) => head.startsWith(prefix))) return true;

    if (head.startsWith("<?xml")) {
      return head.includes("<html") || head.includes("<error");
    }
    return false;
  }

  function sniffMediaFormat(buffer) {
    const bytes = toBytes(buffer);
    if (!bytes || bytes.length < MIN_SNIFF_BYTES) return null;

    if (looksLikeHtml(bytes)) return null;
    if (isMpegTs(bytes)) return "ts";

    if (bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      if (bytes[4] === 0x73) return "fmp4";
      if (bytes[4] === 0x66) return "mp4";
    }
    if (bytes[4] === 0x6d && bytes[5] === 0x6f && bytes[6] === 0x6f && bytes[7] === 0x66) {
      return "fmp4";
    }

    if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
      return "webm";
    }

    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return "mp3";

    if (bytes[0] === 0xff) {
      if ((bytes[1] & 0xf6) === 0xf0) return "aac";
      if ((bytes[1] & 0xe0) === 0xe0) return "mp3";
    }

    return null;
  }

  function isPlausibleMedia(buffer) {
    return sniffMediaFormat(buffer) !== null && !looksLikeHtml(buffer);
  }

  function stripImageWrapper(buffer) {
    const bytes = toBytes(buffer);
    if (!bytes || bytes.length < MIN_SNIFF_BYTES) return buffer;

    let payloadStart = -1;

    if (matchesAt(bytes, PNG_SIGNATURE, 0)) {
      const iend = indexOfPattern(bytes, PNG_IEND, PNG_SIGNATURE.length);
      if (iend !== -1) payloadStart = iend + PNG_IEND_TRAILER;
    } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      for (let i = 2; i < bytes.length - 1; i += 1) {
        if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
          payloadStart = i + JPEG_EOI_TRAILER;
          break;
        }
      }
    }

    if (payloadStart === -1 || payloadStart >= bytes.length) return buffer;
    return bytes.slice(payloadStart);
  }

  // =========================================================================
  // 7. HEADER ALLOWLIST (SIGNED CDN / COURSE AUTH FORWARDING)
  // =========================================================================

  const ALLOWED_HEADERS = Object.freeze([
    "referer",
    "origin",
    "cookie",
    "authorization",
    "auth",
    "token",
    "key",
    "access-token",
    "api-key",
    "app-token",
    "authtoken",
    "session-id",
  ]);

  const ALLOWED_X_HEADER = /(auth|token|sign|key|ticket|session)/i;

  function isAllowedHeader(name) {
    if (typeof name !== "string") return false;
    const lower = name.trim().toLowerCase();
    if (!lower) return false;
    if (ALLOWED_HEADERS.includes(lower)) return true;
    return lower.startsWith("x-") && ALLOWED_X_HEADER.test(lower);
  }

  function filterAllowedHeaders(headersInput) {
    if (!headersInput || typeof headersInput !== "object") return {};
    const out = {};
    if (typeof Headers !== "undefined" && headersInput instanceof Headers) {
      headersInput.forEach((value, name) => {
        if (value && isAllowedHeader(name)) out[name] = value;
      });
      return out;
    }
    if (Array.isArray(headersInput)) {
      for (const entry of headersInput) {
        if (Array.isArray(entry) && entry.length >= 2) {
          const [name, value] = entry;
          if (typeof name === "string" && typeof value === "string" && value && isAllowedHeader(name)) {
            out[name] = value;
          }
        } else if (entry && typeof entry === "object" && typeof entry.name === "string" && typeof entry.value === "string") {
          if (entry.value && isAllowedHeader(entry.name)) out[entry.name] = entry.value;
        }
      }
      return out;
    }
    for (const [name, value] of Object.entries(headersInput)) {
      if (typeof value === "string" && value && isAllowedHeader(name)) {
        out[name] = value;
      }
    }
    return out;
  }

  // =========================================================================
  // 7. HTTP RANGE-VERDICT STATE MACHINE (RFC 9110)
  // =========================================================================

  function parseContentRange(header) {
    if (typeof header !== "string" || !header) return null;
    const m = /bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)/i.exec(header.trim());
    if (!m) return null;
    const hasRange = m[1] !== undefined && m[2] !== undefined;
    const start = hasRange ? parseInt(m[1], 10) : null;
    const end = hasRange ? parseInt(m[2], 10) : null;
    const total = m[3] === "*" ? null : parseInt(m[3], 10);
    if (hasRange && (!Number.isFinite(start) || !Number.isFinite(end) || end < start)) {
      return null;
    }
    if (total !== null && (!Number.isFinite(total) || total < 0)) return null;
    return { start, end, total };
  }

  /**
   * Authoritative verdict for ranged HTTP responses (resume / parallel part / item range).
   * Returns { verdict: "WRITE"|"APPEND"|"FINISHED"|"RESTART"|"REJECT", start, end, total, reason }.
   */
  function evaluateRangeResponse(opts = {}) {
    const mode = opts.mode || "part"; // "resume" | "part" | "item"
    const status = Number(opts.status || 0);
    const expectedStart = Number.isFinite(opts.expectedStart) ? opts.expectedStart : 0;
    const expectedEnd = Number.isFinite(opts.expectedEnd) ? opts.expectedEnd : null;
    const expectedTotal = Number.isFinite(opts.expectedTotal) ? opts.expectedTotal : null;
    const contentLength = Number.isFinite(opts.contentLength) ? opts.contentLength : null;
    const cr = typeof opts.contentRange === "string"
      ? parseContentRange(opts.contentRange)
      : (opts.contentRange || null);

    if (status === 416) {
      if (mode === "resume" && cr && cr.total !== null && expectedStart >= cr.total) {
        return { verdict: "FINISHED", start: expectedStart, end: cr.total - 1, total: cr.total, reason: "already-complete-416" };
      }
      return { verdict: "REJECT", start: null, end: null, total: cr?.total ?? null, reason: "range-not-satisfiable" };
    }

    if (status === 200) {
      if (expectedStart === 0 && expectedEnd === null) {
        return { verdict: "WRITE", start: 0, end: contentLength !== null ? contentLength - 1 : null, total: contentLength, reason: "full-200-from-zero" };
      }
      // Server ignored Range header and sent full body instead of 206.
      return { verdict: "RESTART", start: 0, end: contentLength !== null ? contentLength - 1 : null, total: contentLength, reason: "server-ignored-range-200" };
    }

    if (status === 206) {
      if (!cr || cr.start === null || cr.end === null) {
        return { verdict: "REJECT", start: null, end: null, total: null, reason: "missing-content-range" };
      }
      if (expectedTotal !== null && cr.total !== null && cr.total !== expectedTotal) {
        return { verdict: "REJECT", start: cr.start, end: cr.end, total: cr.total, reason: "total-length-mismatch" };
      }
      const rangeSpan = cr.end - cr.start + 1;
      if (contentLength !== null && contentLength !== rangeSpan) {
        return { verdict: "REJECT", start: cr.start, end: cr.end, total: cr.total, reason: "content-length-mismatch" };
      }
      if (cr.start !== expectedStart) {
        return { verdict: "REJECT", start: cr.start, end: cr.end, total: cr.total, reason: "range-start-mismatch" };
      }
      if (expectedEnd !== null && cr.end > expectedEnd) {
        return { verdict: "REJECT", start: cr.start, end: cr.end, total: cr.total, reason: "range-end-overflow" };
      }
      if (mode === "resume") {
        if (cr.total !== null && cr.end + 1 >= cr.total) {
          return { verdict: "FINISHED", start: cr.start, end: cr.end, total: cr.total, reason: "resume-final-chunk" };
        }
        return { verdict: "APPEND", start: cr.start, end: cr.end, total: cr.total, reason: "resume-append-chunk" };
      }
      return { verdict: "WRITE", start: cr.start, end: cr.end, total: cr.total, reason: "valid-206-part" };
    }

    return { verdict: "REJECT", start: null, end: null, total: null, reason: `unexpected-status-${status}` };
  }

  // =========================================================================
  // 8. DRM DETECTION (DETECT-AND-LABEL ONLY — NO CIRCUMVENTION)
  // =========================================================================

  const DRM_SCHEME_SYSTEMS = [
    [/edef8ba9-79d6-4ace-a3c8-27dcd51d21ed/i, "Widevine"],
    [/9a04f079-9840-4286-ab92-e65be0885f95/i, "PlayReady"],
    [/94ce86fb-07ff-4f43-adb8-93d2fa968ca2|com\.apple\.streamingkeydelivery/i, "FairPlay"],
    [/e2719d58-a985-b3c9-781a-b030af78d30e|1077efec-c0b2-4d02-ace3-3c1e52e2fb4b/i, "ClearKey"],
    [/urn:mpeg:dash:mp4protection:2011/i, "CENC"],
  ];

  function detectManifestDrm(text) {
    if (typeof text !== "string" || !text) {
      return { protected: false, systems: [], reason: "" };
    }
    const systems = new Set();
    const format = classifyManifest(text);

    if (format === "hls" || /#EXT-X-KEY:/i.test(text) || /#EXT-X-SESSION-KEY:/i.test(text)) {
      const keyLines = text.match(/#EXT-X-(?:SESSION-)?KEY:[^\r\n]+/gi) || [];
      for (const line of keyLines) {
        const methodMatch = /METHOD=([^,\s]+)/i.exec(line);
        const method = methodMatch ? methodMatch[1].toUpperCase() : "";
        // AES-128 with identity/no KEYFORMAT is standard clear-key HLS supported by Mega Grab
        if (method === "SAMPLE-AES" || method === "SAMPLE-AES-CTR" || method === "SAMPLE-AES-CENC") {
          systems.add(method);
        }
        for (const [re, name] of DRM_SCHEME_SYSTEMS) {
          if (re.test(line)) systems.add(name);
        }
      }
    }

    if (format === "dash" || /<ContentProtection\b/i.test(text)) {
      const cpTags = text.match(/<ContentProtection\b[^>]*>/gi) || [];
      for (const tag of cpTags) {
        let matched = false;
        for (const [re, name] of DRM_SCHEME_SYSTEMS) {
          if (re.test(tag)) {
            systems.add(name);
            matched = true;
          }
        }
        if (!matched && /cenc:default_KID|schemeIdUri/i.test(tag)) {
          systems.add("DRM");
        }
      }
    }

    const list = Array.from(systems);
    return {
      protected: list.length > 0,
      systems: list,
      reason: list.length > 0 ? `DRM protected (${list.join(", ")})` : "",
    };
  }

  function detectMp4Drm(buffer) {
    if (!buffer) return { protected: false, systems: [], reason: "" };
    const bytes = buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer, buffer.byteOffset || 0, buffer.byteLength || 0);
    if (bytes.byteLength < 16) return { protected: false, systems: [], reason: "" };

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const systems = new Set();
    const CONTAINER_BOXES = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts", "moof", "traf", "mvex"]);
    const FULL_BOX_CONTAINERS = new Set(["stsd"]);
    const DRM_BOXES = new Set(["pssh", "encv", "enca", "sinf", "schm"]);

    function readFourCC(off) {
      return String.fromCharCode(bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]);
    }

    function scanRange(start, end, depth) {
      if (depth > 8) return;
      let off = start;
      while (off + 8 <= end) {
        let size = view.getUint32(off, false);
        const type = readFourCC(off + 4);
        let hdrSize = 8;
        if (size === 1) {
          if (off + 16 > end) break;
          const hi = view.getUint32(off + 8, false);
          const lo = view.getUint32(off + 12, false);
          size = hi * 0x100000000 + lo;
          hdrSize = 16;
        } else if (size === 0) {
          size = end - off;
        }
        if (size < hdrSize || off + size > end) break;

        if (DRM_BOXES.has(type)) {
          systems.add(type === "pssh" ? "CENC/PSSH" : type.toUpperCase());
        } else if (CONTAINER_BOXES.has(type)) {
          scanRange(off + hdrSize, off + size, depth + 1);
        } else if (FULL_BOX_CONTAINERS.has(type) && off + hdrSize + 8 <= off + size) {
          scanRange(off + hdrSize + 8, off + size, depth + 1);
        }
        off += size;
      }
    }

    scanRange(0, Math.min(bytes.byteLength, 2 * 1024 * 1024), 0);
    const list = Array.from(systems);
    return {
      protected: list.length > 0,
      systems: list,
      reason: list.length > 0 ? `Protected MP4 (${list.join(", ")})` : "",
    };
  }

  // =========================================================================
  // 9. BCP-47 FUZZY LANGUAGE MATCHING & SUBTITLE RANKING
  // =========================================================================

  const ISO639_ALIASES = Object.freeze({
    eng: "en", spa: "es", fra: "fr", fre: "fr", deu: "de", ger: "de",
    ita: "it", por: "pt", rus: "ru", jpn: "ja", kor: "ko", zho: "zh",
    chi: "zh", cmn: "zh", yue: "zh", ara: "ar", hin: "hi", tur: "tr",
    vie: "vi", tha: "th", ind: "id", nld: "nl", dut: "nl", pol: "pl",
    swe: "sv", nor: "no", dan: "da", fin: "fi", ces: "cs", cze: "cs",
    ell: "el", gre: "el", heb: "he", hun: "hu", ron: "ro", rum: "ro",
    ukr: "uk", msa: "ms", may: "ms", fil: "tl", tgl: "tl", khm: "km",
    english: "en", spanish: "es", french: "fr", german: "de",
    italian: "it", portuguese: "pt", russian: "ru", japanese: "ja",
    korean: "ko", chinese: "zh", arabic: "ar", vietnamese: "vi",
    thai: "th", indonesian: "id", khmer: "km",
  });

  function normalizeLanguageTag(tag) {
    if (typeof tag !== "string") return { raw: "", primary: "", region: "", script: "" };
    const clean = tag.trim().toLowerCase().replace(/_/g, "-");
    if (!clean) return { raw: "", primary: "", region: "", script: "" };
    const parts = clean.split("-").filter(Boolean);
    const primary = ISO639_ALIASES[parts[0]] || parts[0];
    let script = "";
    let region = "";
    for (let i = 1; i < parts.length; i++) {
      const p = parts[i];
      if (!script && p.length === 4 && /^[a-z]{4}$/.test(p)) script = p;
      else if (!region && (p.length === 2 || /^\d{3}$/.test(p))) region = p;
    }
    return { raw: clean, primary, region, script };
  }

  /**
   * Returns match score: 100 exact, 85 primary+region, 70 primary-only, 0 no match.
   */
  function matchLanguageTag(candidateTag, preferredTag) {
    const a = normalizeLanguageTag(candidateTag);
    const b = normalizeLanguageTag(preferredTag);
    if (!a.primary || !b.primary) return 0;
    if (a.raw === b.raw) return 100;
    if (a.primary !== b.primary) return 0;
    if (b.region && a.region === b.region) return 85;
    if (b.script && a.script === b.script) return 80;
    return 70;
  }

  function isSdhSubtitleTrack(track) {
    const hay = `${track?.label || ""} ${track?.name || ""} ${track?.lang || ""} ${track?.url || ""}`;
    return /\b(sdh|cc|closed[\s_-]?captions?|hearing[\s_-]?impaired|hi)\b/i.test(hay);
  }

  function rankSubtitleTracks(tracks, preferredLang = "en", opts = {}) {
    if (!Array.isArray(tracks) || tracks.length === 0) return [];
    const preferSdh = Boolean(opts.preferSdh);
    return tracks
      .map((track, idx) => {
        const langScore = matchLanguageTag(track?.lang || track?.language || track?.label || "", preferredLang);
        const sdh = isSdhSubtitleTrack(track);
        const sdhAdj = sdh === preferSdh ? 4 : 0;
        const defaultAdj = track?.default ? 2 : 0;
        return { track, idx, score: langScore + sdhAdj + defaultAdj };
      })
      .sort((a, b) => (b.score - a.score) || (a.idx - b.idx))
      .map((item) => item.track);
  }

  // =========================================================================
  // 10. IMAGE MAGIC-BYTE & DIMENSION INSPECTION (ZERO-DECODE)
  // =========================================================================

  function identifyImageFormat(buffer) {
    if (!buffer) return null;
    const b = buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer, buffer.byteOffset || 0, buffer.byteLength || 0);
    if (b.byteLength < 12) return null;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { format: "jpeg", mime: "image/jpeg", ext: "jpg" };
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
      return { format: "png", mime: "image/png", ext: "png" };
    }
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) {
      return { format: "gif", mime: "image/gif", ext: "gif" };
    }
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      return { format: "webp", mime: "image/webp", ext: "webp" };
    }
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
      const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
      if (brand === "avif" || brand === "avis" || brand === "mif1") {
        return { format: "avif", mime: "image/avif", ext: "avif" };
      }
    }
    return null;
  }

  function readImageDimensions(buffer) {
    const info = identifyImageFormat(buffer);
    if (!info) return null;
    const b = buffer instanceof Uint8Array
      ? buffer
      : new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer, buffer.byteOffset || 0, buffer.byteLength || 0);
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);

    if (info.format === "png" && b.byteLength >= 24) {
      return { ...info, width: v.getUint32(16, false), height: v.getUint32(20, false) };
    }
    if (info.format === "gif" && b.byteLength >= 10) {
      return { ...info, width: v.getUint16(6, true), height: v.getUint16(8, true) };
    }
    if (info.format === "jpeg") {
      let off = 2;
      while (off + 4 <= b.byteLength) {
        if (b[off] !== 0xff) break;
        while (off < b.byteLength && b[off] === 0xff) off++;
        if (off >= b.byteLength) break;
        const marker = b[off++];
        if (marker === 0xd9 || marker === 0xda) break;
        if (off + 2 > b.byteLength) break;
        const segLen = v.getUint16(off, false);
        if (segLen < 2 || off + segLen > b.byteLength) break;
        const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
        if (isSof && segLen >= 7) {
          return { ...info, height: v.getUint16(off + 3, false), width: v.getUint16(off + 5, false) };
        }
        off += segLen;
      }
      return { ...info, width: 0, height: 0 };
    }
    if (info.format === "webp" && b.byteLength >= 30) {
      const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (chunk === "VP8X") {
        const w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16));
        const h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16));
        return { ...info, width: w, height: h };
      }
      if (chunk === "VP8 " && b.byteLength >= 30) {
        return { ...info, width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
      }
      if (chunk === "VP8L" && b.byteLength >= 25) {
        const bits = v.getUint32(21, true);
        return { ...info, width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
      }
    }
    return { ...info, width: 0, height: 0 };
  }

  globalThis.__LGH_UTILS__ = {
    SYNTHETIC_ORIGIN,
    MAX_BODY_BYTES,
    MANIFEST_HINT,
    MEDIA_URL_PATH,
    DEFAULT_CAPTURE_RULES,
    DEFAULT_PAIR_WINDOW_MS,
    DEFAULT_SAMPLE_COUNT,
    ALLOWED_HEADERS,
    classifyManifest,
    absolutizeManifest,
    syntheticManifestUrl,
    hashText,
    toHttpUrl,
    compileRegexRules,
    applyCaptureRules,
    isSubtitleOnlyPlaylist,
    classifyDirectMediaTrack,
    pairTracks,
    getHlsVariantToken,
    getHlsGroupKey,
    estimateTotalBytes,
    looksLikeHtml,
    sniffMediaFormat,
    isPlausibleMedia,
    stripImageWrapper,
    isAllowedHeader,
    filterAllowedHeaders,
    parseContentRange,
    evaluateRangeResponse,
    detectManifestDrm,
    detectMp4Drm,
    normalizeLanguageTag,
    matchLanguageTag,
    isSdhSubtitleTrack,
    rankSubtitleTracks,
    identifyImageFormat,
    readImageDimensions,
  };
})();
