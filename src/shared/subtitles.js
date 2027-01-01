/**
 * Mega Grab — Subtitle Converter (TTML/DFXP -> VTT/SRT) & SDH Cleaner
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_SUBS__`.
 * Converts course/streaming TTML/DFXP XML subtitles (clock time, offset time,
 * tick time, <br/>, nested <span>) to clean WebVTT or SubRip SRT, and provides
 * an optional SDH (hearing-impaired cue) stripper.
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_SUBS__) return;

  function decodeEntities(str) {
    return String(str || "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }

  /**
   * Parses TTML time expressions to seconds:
   * - Clock: `HH:MM:SS.mmm`, `HH:MM:SS`, `HH:MM:SS:ff`
   * - Offset: `12.5s`, `500ms`, `2m`, `1h`
   * - Ticks: `10000000t` (uses tickRate, default 10,000,000/s)
   */
  function parseTtmlTime(expr, tickRate = 10000000, frameRate = 30) {
    if (typeof expr !== "string" || !expr.trim()) return null;
    const s = expr.trim();

    // Offset / tick time
    const om = /^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/i.exec(s);
    if (om) {
      const val = parseFloat(om[1]);
      const unit = om[2].toLowerCase();
      if (unit === "h") return val * 3600;
      if (unit === "m") return val * 60;
      if (unit === "s") return val;
      if (unit === "ms") return val / 1000;
      if (unit === "f") return val / (frameRate || 30);
      if (unit === "t") return val / (tickRate || 10000000);
    }

    // Clock time HH:MM:SS(.mmm | :ff)
    const cm = /^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,3})|:(\d{1,2}))?$/.exec(s);
    if (cm) {
      const h = parseInt(cm[1], 10);
      const m = parseInt(cm[2], 10);
      const sec = parseInt(cm[3], 10);
      const frac = cm[4] ? parseInt(cm[4].padEnd(3, "0"), 10) / 1000 : 0;
      const frames = cm[5] ? parseInt(cm[5], 10) / (frameRate || 30) : 0;
      return h * 3600 + m * 60 + sec + frac + frames;
    }
    return null;
  }

  function formatTimestamp(sec, separator = ".") {
    const clamped = Math.max(0, Number(sec) || 0);
    const totalMs = Math.round(clamped * 1000);
    const ms = totalMs % 1000;
    const totalS = Math.floor(totalMs / 1000);
    const s = totalS % 60;
    const totalM = Math.floor(totalS / 60);
    const m = totalM % 60;
    const h = Math.floor(totalM / 60);
    const pad2 = (n) => String(n).padStart(2, "0");
    const pad3 = (n) => String(n).padStart(3, "0");
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}${separator}${pad3(ms)}`;
  }

  /**
   * Strips hearing-impaired (SDH) annotations from a cue text string.
   */
  function stripSdhText(text) {
    if (typeof text !== "string") return "";
    let out = text
      // Bracketed / parenthetical sound descriptions: [music playing], (sighs)
      .replace(/\[[^\]\n]{1,80}\]/g, "")
      .replace(/\([^)\n]{1,80}\)/g, "")
      // Music notes lines: ♪ ... ♪
      .replace(/[♪♫][^♪♫\n]*[♪♫]/g, "")
      .replace(/[♪♫]/g, "");

    const lines = out.split(/\r?\n/).map((line) => {
      // Strip ALL-CAPS speaker prefixes like "JOHN:" or "NARRATOR: "
      return line
        .replace(/^\s*[-–—]?\s*[A-Z][A-Z0-9 .'-]{1,24}:\s*/, "")
        .replace(/\s{2,}/g, " ")
        .trim();
    });

    return lines.filter(Boolean).join("\n").trim();
  }

  /**
   * Parses TTML / DFXP XML into an array of `{ start, end, text }` cues.
   */
  function parseTtml(xmlText) {
    if (typeof xmlText !== "string" || !/<(?:tt|dfxp|p)\b/i.test(xmlText)) return [];
    const tickMatch = /ttp:tickRate\s*=\s*["'](\d+)["']/i.exec(xmlText);
    const frameMatch = /ttp:frameRate\s*=\s*["'](\d+)["']/i.exec(xmlText);
    const tickRate = tickMatch ? parseInt(tickMatch[1], 10) : 10000000;
    const frameRate = frameMatch ? parseInt(frameMatch[1], 10) : 30;

    const cues = [];
    const pRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = pRe.exec(xmlText)) !== null) {
      const attrs = m[1];
      const inner = m[2];
      const beginM = /\bbegin\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const endM = /\bend\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const durM = /\bdur\s*=\s*["']([^"']+)["']/i.exec(attrs);
      if (!beginM) continue;

      const start = parseTtmlTime(beginM[1], tickRate, frameRate);
      let end = endM ? parseTtmlTime(endM[1], tickRate, frameRate) : null;
      if (end === null && durM) {
        const dur = parseTtmlTime(durM[1], tickRate, frameRate);
        if (dur !== null && start !== null) end = start + dur;
      }
      if (start === null || end === null || end <= start) continue;

      const text = decodeEntities(
        inner
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<[^>]+>/g, "")
      )
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join("\n");

      if (text) cues.push({ start, end, text });
    }

    return cues.sort((a, b) => a.start - b.start);
  }

  function cuesToVtt(cues, opts = {}) {
    const cleanSdh = Boolean(opts.stripSdh);
    const blocks = ["WEBVTT\n"];
    for (const cue of cues || []) {
      const txt = cleanSdh ? stripSdhText(cue.text) : String(cue.text || "").trim();
      if (!txt) continue;
      blocks.push(`${formatTimestamp(cue.start, ".")} --> ${formatTimestamp(cue.end, ".")}\n${txt}\n`);
    }
    return blocks.join("\n");
  }

  function cuesToSrt(cues, opts = {}) {
    const cleanSdh = Boolean(opts.stripSdh);
    const blocks = [];
    let idx = 1;
    for (const cue of cues || []) {
      const txt = cleanSdh ? stripSdhText(cue.text) : String(cue.text || "").trim();
      if (!txt) continue;
      blocks.push(`${idx++}\n${formatTimestamp(cue.start, ",")} --> ${formatTimestamp(cue.end, ",")}\n${txt}\n`);
    }
    return blocks.join("\n");
  }

  function isTtmlText(text) {
    return typeof text === "string" && /<(?:tt|dfxp)\b/i.test(text) && /<p\b[^>]*\bbegin=/i.test(text);
  }

  function convertTtml(xmlText, targetFormat = "vtt", opts = {}) {
    const cues = parseTtml(xmlText);
    return targetFormat === "srt" ? cuesToSrt(cues, opts) : cuesToVtt(cues, opts);
  }

  /**
   * Strips SDH cues from an existing WebVTT or SRT string while preserving timestamps.
   */
  function stripSdhFromSubtitleFile(rawText) {
    if (typeof rawText !== "string") return "";
    const blocks = rawText.replace(/\r\n/g, "\n").split(/\n{2,}/);
    const out = [];
    for (const b of blocks) {
      const lines = b.split("\n");
      const arrowIdx = lines.findIndex((l) => l.includes("-->"));
      if (arrowIdx === -1) {
        out.push(b);
        continue;
      }
      const header = lines.slice(0, arrowIdx + 1);
      const body = stripSdhText(lines.slice(arrowIdx + 1).join("\n"));
      if (body) {
        out.push([...header, body].join("\n"));
      }
    }
    return out.join("\n\n") + "\n";
  }

  globalThis.__LGH_SUBS__ = {
    parseTtmlTime,
    parseTtml,
    cuesToVtt,
    cuesToSrt,
    isTtmlText,
    convertTtml,
    stripSdhText,
    stripSdhFromSubtitleFile,
  };
})();
