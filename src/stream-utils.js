/**
 * Lemme Grab HLS — Pure Tier 1 Stream Detection, Filtering, Grouping & Validation Utilities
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
  };
})();
