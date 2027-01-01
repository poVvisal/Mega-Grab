/**
 * Mega Grab — Filename Template Engine & Empty-State Diagnostics
 *
 * Pure zero-dependency JS exposing `globalThis.__LGH_TEMPLATES__`.
 * - Formats archive-grade filenames from templates like:
 *   `{platform}/{author}/{title} [{quality}].{ext}`
 * - Sanitizes OS-illegal path characters, prevents path traversal (`..`),
 *   collapses empty brackets when optional tokens are missing, and guarantees
 *   a safe fallback filename.
 * - Provides actionable empty-state diagnostics when 0 streams are detected.
 */

(function () {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_TEMPLATES__) return;

  const DEFAULT_TEMPLATE = "{title}.{ext}";

  function sanitizeSegment(str, maxLen = 100) {
    return String(str || "")
      .replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, "_")
      .replace(/\.{2,}/g, ".")
      .replace(/^\.+|\.+$/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  /**
   * Renders a filename template with safe path segments and optional token cleanup.
   */
  function formatFilename(template, context = {}) {
    const tpl = (typeof template === "string" && template.trim()) ? template.trim() : DEFAULT_TEMPLATE;
    const ext = sanitizeSegment(context.ext || "mp4", 12).replace(/^\.+/, "").toLowerCase() || "mp4";
    const dateStr = context.date || new Date().toISOString().slice(0, 10);

    const tokens = {
      platform: sanitizeSegment(context.platform || "", 32).toLowerCase(),
      author: sanitizeSegment(context.author || "", 60),
      title: sanitizeSegment(context.title || "media", 110) || "media",
      quality: sanitizeSegment(context.quality || "", 24),
      date: sanitizeSegment(dateStr, 20),
      index: context.index !== undefined && context.index !== null ? String(context.index).padStart(2, "0") : "",
      ext,
    };

    const raw = tpl.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => {
      const k = key.toLowerCase();
      return Object.prototype.hasOwnProperty.call(tokens, k) ? tokens[k] : "";
    });

    // Clean each path segment independently so '/' hierarchy is preserved safely
    const segments = raw
      .split(/[\\/]+/)
      .map((seg) =>
        seg
          .replace(/\[\s*\]/g, "")
          .replace(/\(\s*\)/g, "")
          .replace(/\s{2,}/g, " ")
          .replace(/\s+\./g, ".")
          .replace(/^[-_\s]+|[-_\s]+$/g, "")
          .trim()
      )
      .filter((seg) => seg && seg !== "." && seg !== "..")
      .map((seg) => sanitizeSegment(seg, 120))
      .filter(Boolean);

    if (!segments.length) return `${tokens.title}.${ext}`;

    let last = segments[segments.length - 1];
    if (!last.toLowerCase().endsWith(`.${ext}`)) {
      last = `${last.replace(/\.+$/, "")}.${ext}`;
      segments[segments.length - 1] = last;
    }

    return segments.join("/");
  }

  /**
   * Produces a clear, actionable empty-state explanation when 0 streams are found.
   */
  function diagnoseEmptyState(info = {}) {
    if (info.allowed === false) {
      return {
        code: "not_allowlisted",
        title: "Site not enabled",
        detail: `Toggle "${info.hostname || "this site"}" ON above to capture HLS, DASH, social, and course media.`,
      };
    }
    if (Number(info.drmCount || 0) > 0) {
      return {
        code: "drm_only",
        title: "DRM-protected media detected",
        detail: "Only Widevine/FairPlay/PlayReady encrypted streams were found on this page.",
      };
    }
    if (info.hasIframes && !info.hasVideos) {
      return {
        code: "iframe_hint",
        title: "Embedded player detected",
        detail: "Press Play inside the embedded video player so Mega Grab can capture its manifest.",
      };
    }
    return {
      code: "press_play",
      title: "No streams captured yet",
      detail: "Press Play on a video or reload the page after enabling this site to capture media.",
    };
  }

  globalThis.__LGH_TEMPLATES__ = {
    DEFAULT_TEMPLATE,
    sanitizeSegment,
    formatFilename,
    diagnoseEmptyState,
  };
})();
