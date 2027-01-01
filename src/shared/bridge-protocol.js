/**
 * Mega Grab — Shared Bridge Protocol, CLI Arg Builder, Redactor & Progress Parser
 *
 * Pure zero-dependency UMD/IIFE attaching `globalThis.__LGH_BRIDGE_PROTO__`.
 * Consumed identically by:
 * - Chrome MV3 service worker (loaded by `src/background.js`)
 * - Firefox MV2 background page (`manifests/firefox.json`)
 * - Popup & MAIN-world Floating Player Bar (`Copy CLI`, key validation)
 * - Node.js ESM Local Bridge (`bridge/protocol.mjs` side-effect import)
 */

(() => {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_BRIDGE_PROTO__) return;

  const BRIDGE_HOST_NAME = "com.megagrab.bridge";
  const PROTOCOL_VERSION = 1;
  const BRIDGE_SETUP_URL = "https://github.com/poVvisal/Mega-Grab/blob/main/bridge/bin/README.md";

  const MSG_TYPES = Object.freeze({
    PING: "PING",
    PONG: "PONG",
    DOWNLOAD_REQUEST: "DOWNLOAD_REQUEST",
    CANCEL_REQUEST: "CANCEL_REQUEST",
    DRY_RUN_REQUEST: "DRY_RUN_REQUEST",
    ACK: "ACK",
    PROGRESS: "PROGRESS",
    STDERR: "STDERR",
    DONE: "DONE",
    ERROR: "ERROR",
    BINARY_NOT_FOUND: "BINARY_NOT_FOUND",
  });

  const HEX_RE = /^[0-9a-fA-F]{16,64}$/;
  const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
  const SHELL_META_RE = /[`$;|&><(){}!*?"']/;
  const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  const SENSITIVE_HEADER_RE = /^(authorization|cookie|set-cookie|proxy-authorization|x-.*(auth|token|key|sign|session|ticket))$/i;

  function assertSafeControlFree(str, label) {
    if (typeof str !== "string") {
      throw new Error(`${label} must be a string`);
    }
    if (CONTROL_CHAR_RE.test(str)) {
      throw new Error(`${label} contains disallowed control characters`);
    }
  }

  /**
   * Strictly validates a save-name stem for N_m3u8DL-RE (`--save-name`).
   * Rejects path traversal (`..`), path separators (`/` or `\`), control chars,
   * and shell metacharacters; normalizes Unicode NFC and guards Windows device names.
   */
  function sanitizeSaveName(rawName) {
    if (typeof rawName !== "string") {
      throw new Error("Invalid saveName: must be a string");
    }
    let name = rawName.normalize("NFC").trim();
    if (!name) {
      throw new Error("Invalid saveName: cannot be empty");
    }
    if (CONTROL_CHAR_RE.test(name)) {
      throw new Error("Invalid saveName: contains control characters");
    }
    if (name.includes("..") || name.includes("/") || name.includes("\\")) {
      throw new Error("Invalid saveName: path separators or traversal are forbidden");
    }
    if (SHELL_META_RE.test(name) || name.includes(":")) {
      throw new Error("Invalid saveName: shell metacharacters are forbidden");
    }
    name = name
      .replace(/\s+/g, " ")
      .replace(/_{2,}/g, "_")
      .replace(/^[\s._]+|[\s._]+$/g, "");
    if (!name) {
      throw new Error("Invalid saveName: cannot be empty");
    }
    if (name.length > 120) {
      throw new Error("Invalid saveName: exceeds 120 characters");
    }
    if (WIN_RESERVED_RE.test(name)) {
      name = `_${name}`;
    }
    return name;
  }

  /**
   * Best-effort safe stem builder for UI/page titles before sending to Bridge.
   * Normalizes Unicode NFC, strips filesystem/shell-unsafe characters, caps at
   * 120 chars, and prefixes Windows reserved device names (`CON`, `NUL`, etc.).
   */
  function toSafeSaveName(rawTitle, fallback = "mega-grab-video") {
    let cleaned = String(rawTitle == null ? "" : rawTitle)
      .normalize("NFC")
      .replace(/[\x00-\x1f\x7f]+/g, "")
      .replace(/\.\.+/g, "_")
      .replace(/[<>:"/\\|?*`$;|&(){}!']+/g, "")
      .replace(/\s+/g, " ")
      .replace(/_{2,}/g, "_")
      .replace(/^[\s._]+|[\s._]+$/g, "")
      .slice(0, 120)
      .replace(/[\s._]+$/g, "");
    if (WIN_RESERVED_RE.test(cleaned)) {
      cleaned = `_${cleaned}`;
    }
    return cleaned || fallback;
  }

  function parseSingleKeyEntry(entry) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (!trimmed) return null;
      if (CONTROL_CHAR_RE.test(trimmed) || /\s/.test(trimmed)) {
        throw new Error("Invalid keyMaterial entry: unexpected whitespace or control characters");
      }
      const parts = trimmed.split(":");
      if (parts.length === 1) {
        if (!HEX_RE.test(parts[0]) || parts[0].length % 2 !== 0) {
          throw new Error("Invalid keyMaterial entry: KEY must be even-length hex (16..64 chars)");
        }
        return { kid: "", key: parts[0].toLowerCase() };
      }
      if (parts.length === 2) {
        const [kid, key] = parts;
        if (!HEX_RE.test(kid) || kid.length % 2 !== 0 || !HEX_RE.test(key) || key.length % 2 !== 0) {
          throw new Error("Invalid keyMaterial entry: KID and KEY must be even-length hex (16..64 chars)");
        }
        return { kid: kid.toLowerCase(), key: key.toLowerCase() };
      }
      throw new Error("Invalid keyMaterial entry: expected KEY or KID:KEY");
    }

    if (entry && typeof entry === "object") {
      const rawKid = entry.kid == null ? "" : String(entry.kid).trim();
      const rawKeyVal = entry.key !== undefined ? entry.key : entry.k;
      const rawKey = rawKeyVal == null ? "" : String(rawKeyVal).trim();
      if (!rawKey || !HEX_RE.test(rawKey) || rawKey.length % 2 !== 0) {
        throw new Error("Invalid keyMaterial object: key must be even-length hex (16..64 chars)");
      }
      if (rawKid && (!HEX_RE.test(rawKid) || rawKid.length % 2 !== 0)) {
        throw new Error("Invalid keyMaterial object: kid must be even-length hex (16..64 chars)");
      }
      return { kid: rawKid.toLowerCase(), key: rawKey.toLowerCase() };
    }

    throw new Error("Invalid keyMaterial entry");
  }

  function normalizeKeyMaterial(input) {
    if (input == null || input === "") return [];
    const rawItems = typeof input === "string"
      ? input.split(/[\r\n,;]+/).map((s) => s.trim()).filter(Boolean)
      : Array.isArray(input)
        ? input
        : [input];

    const out = [];
    const seen = new Set();
    for (const item of rawItems) {
      const parsed = parseSingleKeyEntry(item);
      if (!parsed) continue;
      const sig = `${parsed.kid}:${parsed.key}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        out.push(parsed);
      }
    }
    return out;
  }

  function sanitizeHeaders(headersInput) {
    if (!headersInput || typeof headersInput !== "object" || Array.isArray(headersInput)) return {};
    const out = {};
    for (const [rawKey, rawVal] of Object.entries(headersInput)) {
      const key = String(rawKey || "").trim();
      const val = String(rawVal ?? "").trim();
      if (!key || !val) continue;
      if (CONTROL_CHAR_RE.test(key) || CONTROL_CHAR_RE.test(val) || /[:\r\n]/.test(key)) {
        throw new Error(`Invalid header "${key}": contains disallowed characters`);
      }
      out[key] = val;
    }
    return out;
  }

  function validateDownloadRequest(payload) {
    if (!payload || typeof payload !== "object") {
      throw new Error("Download request must be an object");
    }
    const rawUrl = String(payload.url || "").trim();
    assertSafeControlFree(rawUrl, "url");
    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      throw new Error("Invalid stream URL");
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error(`Unsupported URL protocol: ${parsedUrl.protocol}`);
    }

    const headers = sanitizeHeaders(payload.headers);
    const keyMaterial = normalizeKeyMaterial(payload.keyMaterial);
    const opts = payload.options && typeof payload.options === "object" ? payload.options : {};

    let saveName = "";
    if (payload.saveName != null && String(payload.saveName).trim() !== "") {
      saveName = sanitizeSaveName(String(payload.saveName));
    } else if (opts.saveName != null && String(opts.saveName).trim() !== "") {
      saveName = sanitizeSaveName(String(opts.saveName));
    }

    let saveDir = "";
    if (opts.saveDir != null && String(opts.saveDir).trim() !== "") {
      saveDir = String(opts.saveDir).trim();
      assertSafeControlFree(saveDir, "options.saveDir");
    }

    let tmpDir = "";
    if (opts.tmpDir != null && String(opts.tmpDir).trim() !== "") {
      tmpDir = String(opts.tmpDir).trim();
      assertSafeControlFree(tmpDir, "options.tmpDir");
    }

    const taskId = payload.taskId ? String(payload.taskId).trim() : "";
    if (taskId) assertSafeControlFree(taskId, "taskId");

    const pageUrl = payload.pageUrl ? String(payload.pageUrl).trim() : "";
    if (pageUrl) assertSafeControlFree(pageUrl, "pageUrl");
    const pageTitle = payload.pageTitle ? String(payload.pageTitle).trim() : "";
    if (pageTitle) assertSafeControlFree(pageTitle, "pageTitle");

    const rawMux = String(opts.muxFormat || "").trim().toLowerCase();
    const muxFormat = rawMux === "mkv" || rawMux === "mp4" ? rawMux : "";
    const rawSubFmt = String(opts.subFormat || "").trim().toUpperCase();
    const subFormat = rawSubFmt === "SRT" || rawSubFmt === "VTT" ? rawSubFmt : "";

    return {
      taskId,
      url: parsedUrl.href,
      pageUrl,
      pageTitle,
      headers,
      keyMaterial,
      saveName,
      options: {
        saveDir,
        tmpDir,
        remuxMp4: opts.remuxMp4 !== false,
        muxFormat,
        downloadAllAudio: Boolean(opts.downloadAllAudio),
        downloadSubtitles: opts.downloadSubtitles !== false,
        subFormat,
        organizeByService: Boolean(opts.organizeByService),
        timeoutMs: typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
          ? Math.floor(opts.timeoutMs)
          : 0,
      },
    };
  }

  function keyLines(keyMaterial) {
    return normalizeKeyMaterial(keyMaterial).map((km) =>
      km.kid ? `${km.kid}:${km.key}` : km.key
    );
  }

  function buildN_m3u8DLArgs(task, capabilities = {}) {
    const req = validateDownloadRequest(task);
    const args = [req.url, "--auto-select", "--no-ansi-color"];

    const saveDir = req.options.saveDir || capabilities.defaultSaveDir || ".";
    args.push("--save-dir", saveDir);

    const tmpDir = req.options.tmpDir || capabilities.defaultTmpDir || "";
    if (tmpDir) {
      args.push("--tmp-dir", tmpDir);
    }

    if (req.saveName) {
      args.push("--save-name", req.saveName);
    }

    for (const [k, v] of Object.entries(req.headers)) {
      args.push("-H", `${k}: ${v}`);
    }

    for (const line of keyLines(req.keyMaterial)) {
      args.push("--key", line);
    }

    if (req.options.downloadAllAudio) {
      args.push("-sa", "for=all");
    }

    if (req.options.downloadSubtitles !== false) {
      args.push("-ss", "all");
      if (req.options.subFormat) {
        args.push("--sub-format", req.options.subFormat);
      }
    }

    if (req.options.muxFormat === "mkv") {
      args.push("-M", capabilities.hasMkvmerge ? "format=mkv:muxer=mkvmerge" : "format=mkv");
    } else if (req.options.remuxMp4 !== false && capabilities.hasFfmpeg) {
      args.push("-M", "format=mp4");
    }

    return args;
  }

  function redactArgs(args) {
    if (!Array.isArray(args)) return [];
    const out = [...args];
    for (let i = 0; i < out.length; i++) {
      const cur = String(out[i] ?? "");
      if (cur === "--key" && i + 1 < out.length) {
        out[i + 1] = "<REDACTED>";
        i++;
        continue;
      }
      if (cur.startsWith("--key=")) {
        out[i] = "--key=<REDACTED>";
        continue;
      }
      if ((cur === "-H" || cur === "--header") && i + 1 < out.length) {
        const hdr = String(out[i + 1] ?? "");
        const colonIdx = hdr.indexOf(":");
        if (colonIdx > 0) {
          const name = hdr.slice(0, colonIdx).trim();
          if (SENSITIVE_HEADER_RE.test(name)) {
            out[i + 1] = `${name}: <REDACTED>`;
          }
        }
        i++;
      }
    }
    return out;
  }

  function collectTaskSecrets(task) {
    const secrets = [];
    if (!task || typeof task !== "object") return secrets;
    if (Array.isArray(task.keyMaterial)) {
      for (const km of task.keyMaterial) {
        if (!km) continue;
        if (typeof km === "string") {
          secrets.push(km);
          for (const part of km.split(":")) {
            if (part.length >= 8) secrets.push(part);
          }
        } else {
          if (km.kid && km.key) secrets.push(`${km.kid}:${km.key}`);
          if (km.key && km.key.length >= 8) secrets.push(km.key);
          if (km.kid && km.kid.length >= 8) secrets.push(km.kid);
        }
      }
    }
    if (task.headers && typeof task.headers === "object") {
      for (const [k, v] of Object.entries(task.headers)) {
        if (SENSITIVE_HEADER_RE.test(k) && typeof v === "string" && v.length >= 6) {
          secrets.push(v);
        }
      }
    }
    return Array.from(new Set(secrets)).sort((a, b) => b.length - a.length);
  }

  function redactString(text, secrets = []) {
    if (typeof text !== "string" || !text) return "";
    let out = text.replace(/(--key(?:\s+|=))([0-9a-fA-F:]{8,})/gi, "$1<REDACTED>");
    for (const secret of secrets) {
      if (typeof secret !== "string" || secret.length < 6) continue;
      const escaped = secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(escaped, "gi"), "<REDACTED>");
    }
    return out;
  }

  function shellQuote(value, single = true) {
    const s = String(value == null ? "" : value);
    return single
      ? `'${s.replace(/'/g, "'\\''")}'`
      : `"${s.replace(/"/g, '\\"')}"`;
  }

  function quoteArg(arg, shell) {
    const s = String(arg == null ? "" : arg);
    if (/^[A-Za-z0-9._:/\\=-]+$/.test(s)) return s;
    if (shell === "powershell") {
      return `'${s.replace(/'/g, "''")}'`;
    }
    if (shell === "cmd") {
      return shellQuote(s, false);
    }
    return shellQuote(s, true);
  }

  function formatShellCommand(binary, args, { shell = "posix", redact = true } = {}) {
    const finalArgs = redact ? redactArgs(args) : [...(args || [])];
    const bin = quoteArg(binary || "N_m3u8DL-RE", shell);
    return [bin, ...finalArgs.map((a) => quoteArg(a, shell))].join(" ");
  }

  function parseProgressLine(rawLine) {
    const line = String(rawLine || "")
      .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
      .trim();
    if (!line) return null;

    let phase = "downloading";
    if (/\b(?:mux(?:ing|ed)?|binary\s+merging|merging)\b|\bffmpeg\b|\bmkvmerge\b/i.test(line)) {
      phase = "remuxing";
    } else if (/\bdecrypt/i.test(line)) {
      phase = "decrypting";
    } else if (/\b(?:done|all\s+done|finished)\b/i.test(line) && !/%/.test(line)) {
      phase = "completed";
    }

    const pctMatch = line.match(/(\d{1,3}(?:\.\d{1,2})?)%/);
    const percent = pctMatch ? Math.max(0, Math.min(100, parseFloat(pctMatch[1]))) : null;

    // Prefer actual transfer throughput (B/s, KB/s, MB/s, GB/s) over stream bitrate (Kbps/Mbps)
    const speedMatch = line.match(/(\d+(?:\.\d+)?\s*[KMG]?B\/s)/i)
      || line.match(/(\d+(?:\.\d+)?\s*(?:Mbps|Kbps))/i);
    const speedText = speedMatch ? speedMatch[1].replace(/\s+/g, "") : "";

    const etaMatch = line.match(/(?:\bETA[:\s]*|\s)(\d{2}:\d{2}:\d{2})\b/i);
    const etaText = etaMatch ? etaMatch[1] : "";

    const segMatch = line.match(/(\d+)\s*\/\s*(\d+)/);
    const doneSegments = segMatch ? parseInt(segMatch[1], 10) : null;
    const totalSegments = segMatch ? parseInt(segMatch[2], 10) : null;

    if (percent === null && phase === "downloading" && !speedText && !etaText && doneSegments === null) {
      return null;
    }

    return {
      percent,
      speedText,
      etaText,
      doneSegments,
      totalSegments,
      phase,
      line,
    };
  }

  /**
   * Strips any secret/key/header fields before persisting records to
   * `lgh_recent_downloads` or `src/shared/ledger.js`.
   */
  function stripSecretsFromRecord(record) {
    if (!record || typeof record !== "object") return {};
    const out = {};
    const BLOCKED_KEYS = new Set([
      "keyMaterial",
      "key",
      "keys",
      "kid",
      "headers",
      "requestHeaders",
      "authorization",
      "cookie",
      "cookies",
      "token",
    ]);
    for (const [k, v] of Object.entries(record)) {
      if (BLOCKED_KEYS.has(k) || BLOCKED_KEYS.has(k.toLowerCase())) continue;
      if (typeof v === "string") {
        out[k] = redactString(v);
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        out[k] = stripSecretsFromRecord(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  }

  const PREROLL_URL_RE = /\b(preroll|pre-roll|bumper|trailer|promo|ads?[-_]?break|interstitial|ssai)\b/i;

  function isPrerollUrl(url) {
    return PREROLL_URL_RE.test(String(url || ""));
  }

  const SERVICE_NAME_MAP = {
    "youtube.com": "YouTube",
    "youtu.be": "YouTube",
    "vimeo.com": "Vimeo",
    "twitch.tv": "Twitch",
    "dailymotion.com": "Dailymotion",
    "facebook.com": "Facebook",
    "instagram.com": "Instagram",
    "tiktok.com": "TikTok",
    "reddit.com": "Reddit",
    "x.com": "X",
    "twitter.com": "X",
    "coursera.org": "Coursera",
    "udemy.com": "Udemy",
    "khanacademy.org": "Khan Academy",
    "nebula.tv": "Nebula",
    "archive.org": "Internet Archive",
    "web.telegram.org": "Telegram",
  };

  function detectServiceName(pageUrl) {
    if (!pageUrl) return "Web";
    try {
      const host = new URL(pageUrl).hostname.replace(/^www\./, "").toLowerCase();
      for (const [domain, name] of Object.entries(SERVICE_NAME_MAP)) {
        if (host === domain || host.endsWith("." + domain)) return name;
      }
      const parts = host.split(".");
      const base = parts.length >= 2 ? parts[parts.length - 2] : host;
      return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Web";
    } catch {
      return "Web";
    }
  }

  function extractEpisodeTag(text) {
    const raw = String(text || "");
    const m1 = raw.match(/\bS(\d{1,2})\s*E(\d{1,3})\b/i);
    if (m1) {
      return `S${m1[1].padStart(2, "0")}E${m1[2].padStart(2, "0")}`;
    }
    const m2 = raw.match(/\bSeason\s*(\d{1,2})[\s,:-]+Episode\s*(\d{1,3})\b/i);
    if (m2) {
      return `S${m2[1].padStart(2, "0")}E${m2[2].padStart(2, "0")}`;
    }
    return "";
  }

  function cleanMediaTitle(title, service = "") {
    let s = String(title || "").trim();
    if (service) {
      const esc = service.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      s = s.replace(new RegExp(`\\s*[|\\-–—·]\\s*${esc}\\s*$`, "i"), "");
      s = s.replace(new RegExp(`\\s+${esc}\\s*$`, "i"), "");
    }
    s = s.replace(/\s*[|\-–—]\s*(Watch|Stream|Play|Player|Online)\b.*$/i, "");
    return toSafeSaveName(s, "Untitled");
  }

  globalThis.__LGH_BRIDGE_PROTO__ = Object.freeze({
    BRIDGE_HOST_NAME,
    PROTOCOL_VERSION,
    BRIDGE_SETUP_URL,
    MSG_TYPES,
    sanitizeSaveName,
    toSafeSaveName,
    normalizeKeyMaterial,
    keyLines,
    sanitizeHeaders,
    validateDownloadRequest,
    buildN_m3u8DLArgs,
    redactArgs,
    collectTaskSecrets,
    redactString,
    shellQuote,
    formatShellCommand,
    parseProgressLine,
    stripSecretsFromRecord,
    isPrerollUrl,
    detectServiceName,
    extractEpisodeTag,
    cleanMediaTitle,
  });
})();
