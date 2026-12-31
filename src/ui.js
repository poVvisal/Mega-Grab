/**
 * Lemme Grab HLS — Universal Player Bar UI (Top Frame Shadow DOM)
 *
 * Runs only in the top-level window (window.self === window.top) inside an
 * open Shadow DOM. Docks a responsive frosted-glass player bar directly below
 * the active video/iframe player (or bottom-center fallback), and collapses to
 * a 1-click frosted corner pill when dismissed.
 */

(function () {
  "use strict";

  if (window.self !== window.top) return;

  const INIT_GUARD = Symbol.for("lgh:ui-initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const CH_TO_ISOLATED = "lgh:main->iso";
  const CH_TO_MAIN = "lgh:iso->main";
  const SPEED_EWMA_ALPHA = 0.28;
  const LOCAL_VARIANTS_KEY = "lgh_selected_variants";

  const integerFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
  const decimalFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const STATE_LABELS = {
    preparing: "Preparing",
    queued: "Queued",
    paused: "Paused",
    downloading: "Downloading",
    remuxing: "Remuxing MP4",
    saving: "Saving",
    completed: "Saved",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  let frameAllowed = false;
  let currentTheme =
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  let streams = [];
  const tasks = new Map();
  const knownTaskIds = new Set();
  const taskMetrics = new Map();
  const selectedVariants = new Map();
  const taskCardRefs = new Map();

  try {
    const raw = localStorage.getItem(LOCAL_VARIANTS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object") {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string") selectedVariants.set(k, v);
      }
    }
  } catch {}

  function persistSelectedVariants() {
    try {
      const obj = Object.fromEntries(Array.from(selectedVariants.entries()).slice(-50));
      localStorage.setItem(LOCAL_VARIANTS_KEY, JSON.stringify(obj));
    } catch {}
  }

  let barDismissed = false;
  let openMenu = null; // null | "downloads" | "looper"
  let renderedMenu = null;
  let lastStreamsSignature = "";
  let activeCategoryFilter = "all"; // "all" | "video" | "audio" | "file"
  let showSmallMedia = false;
  let cinemaActive = false;
  let looperState = { active: false, from: 0, to: 10 };
  let toastTimer = null;

  const MIN_VIDEO_BYTES = 10 * 1024 * 1024;
  const MIN_AUDIO_BYTES = 4 * 1024 * 1024;
  const resolvedStreamTitles = new Map(); // streamKey -> top-page active lesson title snapshot

  let hostEl = null;
  let shadow = null;
  let cinemaEl = null;
  let barEl = null;
  let dropdownEl = null;
  let toastEl = null;
  let restorePillEl = null;
  let tasksSectionEl = null;
  let tasksHeadingEl = null;
  let tasksListEl = null;
  let streamsHeadingEl = null;
  let streamsToolbarEl = null;
  let streamsListEl = null;
  let positionRaf = 0;

  function postToBridge(type, detail = {}) {
    window.postMessage({ __lghChannel: CH_TO_ISOLATED, type, detail }, "*");
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB", "TB"];
    const idx = Math.min(Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)), units.length - 1);
    return `${(idx ? decimalFormat : integerFormat).format(bytes / (1024 ** idx))} ${units[idx]}`;
  }

  function formatEta(totalSeconds) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "";
    const s = Math.ceil(totalSeconds);
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`;
    if (mins > 0) return `${mins}m ${String(secs).padStart(2, "0")}s`;
    return `${secs}s`;
  }

  function formatClock(totalSeconds) {
    const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    if (hrs > 0) return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  function estimateStreamBytes(stream, variantId) {
    if (!stream) return 0;
    const v = (stream.variants || []).find((x) => x.id === variantId) || stream.variants?.[0];
    if (v?.estimatedBytes > 0) return v.estimatedBytes;
    if (stream.estimatedBytes > 0) return stream.estimatedBytes;
    if (!stream.durationSec || stream.durationSec <= 0) return 0;
    if (!v?.bandwidth || v.bandwidth <= 0) return 0;
    return Math.round((v.bandwidth * stream.durationSec) / 8);
  }

  function getStreamCategory(stream) {
    if (stream?.mediaCategory) return stream.mediaCategory;
    if (stream?.kind === "attachment") return "file";
    return "video";
  }

  function isBelowMinSize(stream) {
    const cat = getStreamCategory(stream);
    if (cat === "file") return false;
    if (Number(stream?.durationSec) > 30) return false; // Always allow videos over 30s
    const est = estimateStreamBytes(stream, stream.defaultVariantId || null);
    if (!est || est <= 0) return false;
    if (cat === "audio") return est < MIN_AUDIO_BYTES;
    return est < MIN_VIDEO_BYTES;
  }

  function detectTopPageLessonTitle() {
    try {
      // Check active course sidebar items & lesson headings first
      const selectors = [
        '[aria-current="page"]',
        '[aria-selected="true"]',
        '[data-active="true"]',
        'li.active a, li.active span, a.active',
        '[class*="active"][class*="lesson"], [class*="selected"][class*="lesson"]',
        'main h1, article h1, h1',
      ];
      for (const sel of selectors) {
        const nodes = document.querySelectorAll(sel);
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          // Strip trailing timestamps like "00:56" or "03:53" from sidebar lesson rows
          const raw = (el.textContent || "")
            .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, "")
            .replace(/\s+/g, " ")
            .trim();
          if (raw.length >= 2 && raw.length <= 90 && !/^(?:home|courses?|dashboard|menu|back)$/i.test(raw)) {
            return raw;
          }
        }
      }
    } catch {}
    const docTitle = (document.title || "").split(/\s+[|\-—–]\s+/)[0].trim();
    return docTitle.length >= 2 ? docTitle.slice(0, 90) : "";
  }

  function resolveDisplayTitle(stream) {
    if (stream?.mediaTitle && stream.mediaTitle.trim()) return stream.mediaTitle.trim();
    const isGeneric = !stream?.label || /^(?:\d{3,4}p\s*·|HLS\s*·|MP4\s+Video|WEBM\s+Video|fMP4\s*·)/i.test(stream.label);
    if (!isGeneric) return stream.label;
    if (stream?.streamKey && resolvedStreamTitles.has(stream.streamKey)) {
      return resolvedStreamTitles.get(stream.streamKey);
    }
    const pageTitle = detectTopPageLessonTitle();
    if (pageTitle) {
      if (stream?.streamKey) resolvedStreamTitles.set(stream.streamKey, pageTitle);
      return pageTitle;
    }
    return stream?.label || stream?.format || "Stream";
  }

  function pickDefaultSubtitleIndex(subtitles) {
    if (!Array.isArray(subtitles) || subtitles.length === 0) return -1;
    const engIdx = subtitles.findIndex((sub) => {
      const lang = String(sub?.lang || "").toLowerCase();
      const label = String(sub?.label || "").toLowerCase();
      return lang === "en" || lang.startsWith("en-") || lang.startsWith("en_") || lang === "eng" || /\b(english|eng)\b/.test(label);
    });
    return engIdx >= 0 ? engIdx : 0;
  }

  function sortStreamsByPriority(list) {
    const order = { video: 0, audio: 1, file: 2 };
    return list.slice().sort((a, b) => {
      const ca = order[getStreamCategory(a)] ?? 9;
      const cb = order[getStreamCategory(b)] ?? 9;
      if (ca !== cb) return ca - cb;
      if (ca === 0) {
        const aIsHls = a.kind === "hls" ? 1 : 0;
        const bIsHls = b.kind === "hls" ? 1 : 0;
        if (aIsHls !== bIsHls) return bIsHls - aIsHls;
        const aEst = estimateStreamBytes(a, a.defaultVariantId);
        const bEst = estimateStreamBytes(b, b.defaultVariantId);
        if (aEst !== bEst) return bEst - aEst;
        return (b.durationSec || 0) - (a.durationSec || 0);
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function computeTaskStats(task) {
    const received = Number(task.received) || 0;
    const total = Number(task.total) || 0;
    const doneSegs = Number(task.doneSegs) || 0;
    const totalSegs = Number(task.totalSegs) || 0;

    let estTotal = total;
    let isEst = false;
    if (!estTotal && totalSegs > 0 && doneSegs >= 2 && received > 0) {
      estTotal = Math.round((received / doneSegs) * totalSegs);
      isEst = true;
    }

    const sizeStr = estTotal > 0
      ? `${formatBytes(received)} / ${isEst ? "~" : ""}${formatBytes(estTotal)}`
      : formatBytes(received);

    let pct = 0;
    if (task.state === "completed") {
      pct = 100;
    } else if (task.state === "remuxing") {
      pct = 94;
    } else if (task.state === "saving") {
      pct = 98;
    } else if (total > 0) {
      pct = Math.min(99, Math.round((received / total) * 100));
    } else if (totalSegs > 0) {
      pct = Math.min(92, Math.round((doneSegs / totalSegs) * 92));
    }

    const now = performance.now();
    let m = taskMetrics.get(task.taskId);
    if (!m) {
      m = { lastBytes: received, lastAt: now, ewmaBps: 0 };
      taskMetrics.set(task.taskId, m);
    }
    const dt = (now - m.lastAt) / 1000;
    const db = received - m.lastBytes;
    if (dt >= 0.35 && db >= 0) {
      const inst = db / dt;
      m.ewmaBps = m.ewmaBps > 0 ? SPEED_EWMA_ALPHA * inst + (1 - SPEED_EWMA_ALPHA) * m.ewmaBps : inst;
      m.lastBytes = received;
      m.lastAt = now;
    }

    const bps = m.ewmaBps;
    const speedStr = bps >= 1024 ? `${formatBytes(bps)}/s` : "";
    let etaStr = "";
    if (!task.finished && task.state !== "paused" && bps >= 1024 && estTotal > received) {
      etaStr = formatEta((estTotal - received) / bps);
    }

    let stageIdx = 0;
    if (task.state === "remuxing") stageIdx = 1;
    else if (task.state === "saving" || task.state === "completed") stageIdx = 2;

    return { pct, received, doneSegs, totalSegs, speedStr, etaStr, sizeStr, stageIdx };
  }

  // Inline SVG Icons
  const ICON_DOWNLOAD = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  const ICON_CAMERA = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
  const ICON_MOON = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  const ICON_PIP = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"/><rect x="12" y="10" width="8" height="6" rx="1" fill="currentColor"/></svg>`;
  const ICON_REPEAT = `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>`;
  const ICON_CLOSE = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;
  const ICON_CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
  const ICON_ALERT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
  const ICON_RETRY = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;

  const BAR_CSS = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483646;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
      --font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;

      --glass-bg: rgba(255, 255, 255, 0.78);
      --glass-bg-elevated: rgba(255, 255, 255, 0.9);
      --glass-bg-solid: #ffffff;
      --glass-border: rgba(0, 0, 0, 0.09);
      --glass-rim: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.92),
        rgba(255, 255, 255, 0.08) 42%,
        rgba(255, 255, 255, 0.02) 64%,
        rgba(255, 255, 255, 0.45)
      );
      --glass-shadow:
        0 10px 30px rgba(15, 23, 42, 0.12),
        0 2px 6px rgba(15, 23, 42, 0.06),
        inset 0 1px 0 rgba(255, 255, 255, 0.9),
        inset 0 -1px 0 rgba(15, 23, 42, 0.05);

      --surface-subtle: rgba(118, 118, 128, 0.1);
      --surface-hover: rgba(118, 118, 128, 0.16);
      --pill-active-bg: #ffffff;
      --pill-active-shadow: 0 1px 3px rgba(0, 0, 0, 0.1);
      --border: rgba(60, 60, 67, 0.12);
      --border-hi: rgba(60, 60, 67, 0.24);
      --text: #1d1d1f;
      --body: #3a3a3c;
      --muted: #6e6e73;
      --cta-bg: #007aff;
      --cta-hi: #0066d6;
      --cta-fg: #ffffff;
      --accent: #007aff;
      --ok: #248a3d;
      --danger: #d70015;
      --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
      --grain: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='120'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    }

    :host([data-theme="dark"]) {
      --glass-bg: rgba(30, 30, 34, 0.8);
      --glass-bg-elevated: rgba(38, 38, 42, 0.9);
      --glass-bg-solid: #1c1c1e;
      --glass-border: rgba(255, 255, 255, 0.13);
      --glass-rim: linear-gradient(
        135deg,
        rgba(255, 255, 255, 0.3),
        rgba(255, 255, 255, 0.02) 42%,
        rgba(255, 255, 255, 0) 64%,
        rgba(255, 255, 255, 0.12)
      );
      --glass-shadow:
        0 14px 36px rgba(0, 0, 0, 0.52),
        0 2px 8px rgba(0, 0, 0, 0.32),
        inset 0 1px 0 rgba(255, 255, 255, 0.18),
        inset 0 -1px 0 rgba(0, 0, 0, 0.4);

      --surface-subtle: rgba(118, 118, 128, 0.22);
      --surface-hover: rgba(118, 118, 128, 0.32);
      --pill-active-bg: rgba(255, 255, 255, 0.16);
      --pill-active-shadow: 0 1px 3px rgba(0, 0, 0, 0.28);
      --border: rgba(255, 255, 255, 0.12);
      --border-hi: rgba(255, 255, 255, 0.24);
      --text: #f5f5f7;
      --body: #d1d1d6;
      --muted: #98989d;
      --cta-bg: #0a84ff;
      --cta-hi: #3399ff;
      --cta-fg: #ffffff;
      --accent: #0a84ff;
      --ok: #30d158;
      --danger: #ff453a;
    }

    * { box-sizing: border-box; }
    [hidden] { display: none !important; }

    /* Frosted glass surface (never nested inside another frosted surface) */
    .lgh-glass {
      position: relative;
      isolation: isolate;
      background: var(--glass-bg);
      backdrop-filter: blur(18px) saturate(170%);
      -webkit-backdrop-filter: blur(18px) saturate(170%);
      border: 1px solid var(--glass-border);
      box-shadow: var(--glass-shadow);
    }
    .lgh-glass::before {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      padding: 1px;
      background: var(--glass-rim);
      -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
      -webkit-mask-composite: xor;
      mask-composite: exclude;
      pointer-events: none;
    }
    .lgh-glass::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: inherit;
      pointer-events: none;
      opacity: 0.035;
      mix-blend-mode: overlay;
      background-image: var(--grain);
    }

    .lgh-cinema {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.86);
      pointer-events: auto;
      z-index: 0;
      opacity: 1;
      transition: opacity 220ms var(--ease-out);
    }
    @starting-style {
      .lgh-cinema { opacity: 0; }
    }

    .lgh-bar-wrap {
      position: fixed;
      pointer-events: auto;
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 8px;
      opacity: 1;
      transition: opacity 180ms var(--ease-out);
    }
    @starting-style {
      .lgh-bar-wrap { opacity: 0; }
    }

    .lgh-bar {
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 10px;
      color: var(--text);
      border-radius: 14px;
      min-height: 46px;
    }

    .lgh-bar-progress {
      position: absolute;
      left: 0;
      bottom: 0;
      width: 100%;
      height: 2.5px;
      background: var(--accent);
      transform-origin: left center;
      transform: scaleX(0);
      transition: transform 160ms linear;
      pointer-events: none;
      z-index: 2;
    }

    .lgh-group {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }

    .lgh-btn {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 36px;
      min-width: 36px;
      padding: 0 10px;
      border: 0;
      border-radius: 9999px;
      background: transparent;
      color: var(--text);
      font-size: 12.5px;
      font-weight: 550;
      cursor: pointer;
      transition: background-color 140ms ease, color 140ms ease, transform 120ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-btn:hover { background: var(--surface-hover); }
    }
    .lgh-btn:active { transform: scale(0.96); }
    .lgh-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .lgh-btn.is-active {
      background: color-mix(in srgb, var(--accent) 16%, var(--surface-hover));
      color: var(--accent);
    }

    .lgh-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 18px;
      padding: 0 5px;
      border-radius: 9999px;
      background: var(--ok);
      color: #ffffff;
      font: 700 10.5px/1 var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    :host([data-theme="dark"]) .lgh-badge { color: #0b0d12; }

    .lgh-live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 28px;
      padding: 0 10px;
      border: 1px solid var(--border);
      border-radius: 9999px;
      background: var(--surface-subtle);
      color: var(--text);
      font: 500 11.5px/1 var(--font-mono);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 260px;
      cursor: pointer;
      transition: background-color 140ms ease, border-color 140ms ease, transform 120ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-live-pill:hover { background: var(--surface-hover); border-color: var(--border-hi); }
    }
    .lgh-live-pill:active { transform: scale(0.96); }
    .lgh-live-pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .lgh-live-pct { font-weight: 700; color: var(--accent); }

    /* Collapsed 1-Click Frosted Restore Pill */
    .lgh-restore-pill {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 3;
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 38px;
      padding: 0 13px;
      border-radius: 9999px;
      color: var(--text);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      opacity: 1;
      transform: translateY(0) scale(1);
      transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out), background-color 140ms ease;
    }
    @starting-style {
      .lgh-restore-pill {
        opacity: 0;
        transform: translateY(8px) scale(0.95);
      }
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-restore-pill:hover {
        background: var(--glass-bg-elevated);
        transform: translateY(-1px);
      }
    }
    .lgh-restore-pill:active { transform: scale(0.96); }
    .lgh-restore-pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    /* Floating Interruptible Frosted Toast */
    .lgh-bar-toast {
      align-self: flex-start;
      max-width: 100%;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 7px 12px;
      border-radius: 10px;
      background: var(--glass-bg-elevated);
      color: var(--text);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      opacity: 0;
      transform: translateY(4px) scale(0.97);
      pointer-events: none;
      transition: opacity 200ms var(--ease-out), transform 200ms var(--ease-out);
    }
    .lgh-bar-toast[data-visible="true"] {
      opacity: 1;
      transform: translateY(0) scale(1);
      pointer-events: auto;
    }
    .lgh-bar-toast[data-tone="ok"] { border-color: color-mix(in srgb, var(--ok) 45%, var(--glass-border)); }
    .lgh-bar-toast[data-tone="ok"] .lgh-toast-ico { color: var(--ok); }
    .lgh-bar-toast[data-tone="error"] { border-color: color-mix(in srgb, var(--danger) 50%, var(--glass-border)); }
    .lgh-bar-toast[data-tone="error"] .lgh-toast-ico { color: var(--danger); }
    .lgh-toast-ico { display: inline-flex; flex-shrink: 0; }

    /* Dropdowns (concentric: 22px outer = 12px pad + 10px inner card; flush with compact bar) */
    .lgh-dropdown {
      width: 100%;
      max-width: 100%;
      max-height: 460px;
      overflow-y: auto;
      overflow-x: hidden;
      background: var(--glass-bg-elevated);
      color: var(--text);
      border-radius: 22px;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      transform-origin: top left;
      opacity: 1;
      transform: translateY(0) scale(1);
      transition: opacity 180ms var(--ease-out), transform 180ms var(--ease-out);
    }
    .lgh-dropdown-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
    }
    .lgh-dropdown-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border: 0;
      border-radius: 9999px;
      background: var(--surface-subtle);
      color: var(--muted);
      cursor: pointer;
      flex-shrink: 0;
      transition: background-color 140ms ease, color 140ms ease, transform 120ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-dropdown-close:hover { background: var(--surface-hover); color: var(--text); }
    }
    .lgh-dropdown-close:active { transform: scale(0.94); }
    .lgh-dropdown-close:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .lgh-dropdown[data-anchor="bottom-left"] { transform-origin: bottom left; }
    .lgh-dropdown[data-anchor="top-right"] { transform-origin: top right; }
    .lgh-dropdown[data-anchor="bottom-right"] { transform-origin: bottom right; }
    @starting-style {
      .lgh-dropdown {
        opacity: 0;
        transform: scale(0.96);
      }
    }
    .lgh-dropdown.is-right {
      align-self: flex-end;
      width: 304px;
    }

    .lgh-sec-title {
      font: 600 10.5px/1 var(--font-mono);
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: var(--muted);
      margin: 0;
    }
    .lgh-list-stack {
      display: flex;
      flex-direction: column;
      gap: 8px;
      min-width: 0;
      width: 100%;
    }

    .lgh-stream-row {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      min-width: 0;
      width: 100%;
      overflow: hidden;
    }
    .lgh-stream-info {
      min-width: 0;
      width: 100%;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .lgh-stream-name {
      font-size: 13px;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-stream-meta {
      font: 500 11px/1.25 var(--font-sans);
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-stream-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      width: 100%;
      min-width: 0;
    }

    .lgh-select {
      flex: 1 1 0;
      min-width: 0;
      width: 0;
      height: 31px;
      padding: 0 24px 0 9px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background-color: var(--surface-subtle);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238e8e93' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 8px center;
      appearance: none;
      -webkit-appearance: none;
      color: var(--text);
      font-size: 12px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .lgh-select:focus-visible,
    .lgh-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

    .lgh-media-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
      margin-bottom: 6px;
    }
    .lgh-filter-pills {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px;
      border-radius: 9px;
      background: var(--surface-subtle);
    }
    .lgh-filter-pill {
      height: 24px;
      padding: 0 8px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--muted);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .lgh-filter-pill.is-active {
      background: var(--pill-active-bg);
      color: var(--text);
      box-shadow: var(--pill-active-shadow);
    }
    .lgh-small-toggle {
      height: 24px;
      padding: 0 8px;
      border: 1px solid var(--border);
      border-radius: 9999px;
      background: transparent;
      color: var(--muted);
      font-size: 10.5px;
      font-weight: 550;
      cursor: pointer;
      white-space: nowrap;
    }
    .lgh-small-toggle:hover { background: var(--surface-hover); color: var(--text); }
    .lgh-small-toggle.is-active {
      border-color: color-mix(in srgb, var(--accent) 45%, transparent);
      color: var(--accent);
      background: color-mix(in srgb, var(--accent) 12%, transparent);
    }
    .lgh-group-label {
      font-size: 10px;
      font-weight: 650;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: var(--muted);
      padding: 2px 2px 0;
    }
    .lgh-stream-row.is-compact {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 10px;
    }
    .lgh-stream-row.is-compact .lgh-stream-actions {
      width: auto;
      flex-shrink: 0;
    }
    .lgh-stream-row.is-compact .lgh-queue-btn,
    .lgh-stream-row.is-compact .lgh-dl-btn {
      height: 27px;
      padding: 0 8px;
      font-size: 11px;
    }
    .lgh-sub-row {
      display: flex;
      align-items: center;
      gap: 7px;
      width: 100%;
      min-width: 0;
      padding: 4px 8px;
      border-radius: 8px;
      background: var(--surface-hover);
    }
    .lgh-sub-check {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
      font-size: 11px;
      font-weight: 600;
      color: var(--text);
      cursor: pointer;
      user-select: none;
    }
    .lgh-sub-check input {
      margin: 0;
      accent-color: var(--accent);
      cursor: pointer;
    }
    .lgh-sub-select {
      flex: 1 1 0;
      min-width: 0;
      width: 0;
      height: 24px;
      padding: 0 22px 0 7px;
      border: 1px solid var(--border);
      border-radius: 6px;
      background-color: var(--surface-subtle);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='11' height='11' viewBox='0 0 24 24' fill='none' stroke='%238e8e93' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 6px center;
      appearance: none;
      -webkit-appearance: none;
      color: var(--text);
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .lgh-sub-select:disabled { opacity: 0.45; cursor: not-allowed; }

    .lgh-dl-btn {
      flex-shrink: 0;
      height: 31px;
      padding: 0 13px;
      border: 0;
      border-radius: 9px;
      background: var(--cta-bg);
      color: var(--cta-fg);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, transform 120ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-dl-btn:hover { background: var(--cta-hi); }
    }
    .lgh-dl-btn:active { transform: scale(0.96); }
    .lgh-dl-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .lgh-queue-btn {
      flex-shrink: 0;
      height: 31px;
      padding: 0 10px;
      border: 0;
      border-radius: 9px;
      background: var(--surface-hover);
      color: var(--text);
      font-size: 12px;
      font-weight: 550;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 140ms ease, transform 120ms var(--ease-out);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-queue-btn:hover { background: color-mix(in srgb, var(--surface-hover) 140%, transparent); }
    }
    .lgh-queue-btn:active { transform: scale(0.96); }
    .lgh-queue-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .lgh-task {
      display: flex;
      flex-direction: column;
      gap: 9px;
      padding: 11px 12px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      min-width: 0;
      width: 100%;
      overflow: hidden;
    }
    .lgh-task-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-size: 13px;
      min-width: 0;
      width: 100%;
    }
    .lgh-task-title {
      flex: 1;
      font-weight: 600;
      letter-spacing: -0.01em;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .lgh-task-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
      width: 100%;
    }
    .lgh-task-right {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }
    .lgh-task-pct {
      flex-shrink: 0;
      font: 650 12px/1 var(--font-mono);
      color: var(--accent);
      font-variant-numeric: tabular-nums;
    }
    .lgh-task-pct.is-done { color: var(--ok); }
    .lgh-task-pct.is-err { color: var(--danger); }

    .lgh-stepper {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 3px;
      padding: 3px;
      border-radius: 10px;
      background: var(--surface-subtle);
      font-size: 11px;
      width: 100%;
    }
    .lgh-step {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      min-width: 0;
      padding: 4px 5px;
      border-radius: 7px;
      color: var(--muted);
      font-weight: 550;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: background-color 150ms var(--ease-out), color 150ms var(--ease-out), box-shadow 150ms var(--ease-out);
    }
    .lgh-step.is-active {
      background: var(--pill-active-bg);
      box-shadow: var(--pill-active-shadow);
      color: var(--accent);
      font-weight: 600;
    }
    .lgh-step.is-done {
      color: var(--ok);
      font-weight: 600;
    }
    .lgh-step-dot {
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: currentColor;
      flex-shrink: 0;
    }

    .lgh-progress-track {
      height: 5px;
      border-radius: 9999px;
      background: var(--surface-hover);
      overflow: hidden;
    }
    .lgh-progress-fill {
      width: 100%;
      height: 100%;
      border-radius: inherit;
      background: var(--accent);
      transform-origin: left center;
      transform: scaleX(0);
      transition: transform 160ms linear, background-color 180ms ease;
    }
    .lgh-progress-fill.is-done { background: var(--ok); }
    .lgh-progress-fill.is-err { background: var(--danger); }

    .lgh-task-metrics {
      display: flex;
      flex-direction: column;
      gap: 1px;
      min-width: 0;
      flex: 1;
      font: 500 11px/1.3 var(--font-sans);
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .lgh-task-metrics span {
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-task-error {
      padding: 6px 8px;
      border-radius: 8px;
      border: 1px solid color-mix(in srgb, var(--danger) 35%, transparent);
      background: color-mix(in srgb, var(--danger) 11%, transparent);
      color: var(--danger);
      font-size: 11.5px;
      line-height: 1.35;
      overflow-wrap: anywhere;
    }

    .lgh-mini-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 28px;
      border: 0;
      background: var(--surface-hover);
      color: var(--body);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      padding: 0 10px;
      border-radius: 9999px;
      white-space: nowrap;
      transition: background-color 120ms ease, color 120ms ease, transform 110ms var(--ease-out);
    }
    .lgh-mini-btn:active { transform: scale(0.96); }
    .lgh-mini-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
    .lgh-mini-btn.is-accent {
      background: var(--cta-bg);
      color: var(--cta-fg);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-mini-btn:hover { background: color-mix(in srgb, var(--surface-hover) 140%, transparent); color: var(--text); }
      .lgh-mini-btn.is-accent:hover { background: var(--cta-hi); color: var(--cta-fg); }
    }

    .lgh-loop-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .lgh-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
      font-weight: 500;
      color: var(--muted);
    }
    .lgh-input {
      height: 32px;
      padding: 0 9px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface-subtle);
      color: var(--text);
      font: 500 12px/1 var(--font-mono);
      font-variant-numeric: tabular-nums;
      width: 100%;
    }
    .lgh-loop-preview {
      font: 500 11px/1.3 var(--font-mono);
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .lgh-loop-actions {
      display: flex;
      justify-content: flex-end;
      gap: 6px;
    }

    @media (max-width: 560px) {
      .lgh-btn-label { display: none; }
      .lgh-live-pill { max-width: 150px; }
      .lgh-dropdown { width: calc(100vw - 24px); }
    }

    @media (prefers-reduced-transparency: reduce) {
      .lgh-glass {
        background: var(--glass-bg-solid);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
      .lgh-glass::after { display: none; }
      .lgh-dropdown, .lgh-bar-toast { background: var(--glass-bg-solid); }
    }

    @supports not (backdrop-filter: blur(1px)) {
      .lgh-glass { background: var(--glass-bg-solid); }
      .lgh-dropdown, .lgh-bar-toast { background: var(--glass-bg-solid); }
    }

    @media (prefers-reduced-motion: reduce) {
      .lgh-cinema, .lgh-bar-wrap, .lgh-dropdown, .lgh-bar-toast, .lgh-restore-pill {
        transform: none !important;
        transition: opacity 140ms ease !important;
      }
      .lgh-btn, .lgh-live-pill, .lgh-dl-btn, .lgh-queue-btn, .lgh-mini-btn, .lgh-progress-fill, .lgh-bar-progress {
        transition: none !important;
      }
    }
  `;

  function showBarToast(message, tone = "ok") {
    ensureMounted();
    if (!toastEl) return;
    toastEl.replaceChildren();
    const ico = document.createElement("span");
    ico.className = "lgh-toast-ico";
    ico.innerHTML = tone === "error" ? ICON_ALERT : ICON_CHECK;
    const txt = document.createElement("span");
    txt.textContent = message;
    toastEl.append(ico, txt);
    toastEl.dataset.tone = tone;
    toastEl.setAttribute("role", tone === "error" ? "alert" : "status");
    toastEl.dataset.visible = "true";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.dataset.visible = "false";
    }, 3400);
  }

  function findPlayerRect() {
    if (document.fullscreenElement) return null;
    const candidates = document.querySelectorAll("video, iframe, .video-js, .jwplayer, .plyr");
    let bestRect = null;
    let bestArea = 0;
    for (const el of candidates) {
      const r = el.getBoundingClientRect();
      if (r.width < 220 || r.height < 130) continue;
      if (r.bottom < 40 || r.top > window.innerHeight - 20) continue;
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        bestRect = r;
      }
    }
    return bestRect;
  }

  function schedulePositionUpdate() {
    if (positionRaf) return;
    positionRaf = requestAnimationFrame(() => {
      positionRaf = 0;
      applyBarPosition();
    });
  }

  function applyBarPosition() {
    if (!barEl || barEl.hidden) return;
    const rect = findPlayerRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const barH = 50;

    const targetW = Math.min(430, vw - 24);
    if (rect && rect.bottom + barH + 14 <= vh) {
      const w = Math.max(320, Math.min(rect.width, targetW));
      const left = Math.max(12, Math.min(rect.left, vw - w - 12));
      barEl.style.left = `${Math.round(left)}px`;
      barEl.style.top = `${Math.round(rect.bottom + 8)}px`;
      barEl.style.bottom = "auto";
      barEl.style.transform = "none";
      barEl.style.width = `${Math.round(w)}px`;
    } else {
      const w = Math.max(320, targetW);
      barEl.style.left = "50%";
      barEl.style.top = "auto";
      barEl.style.bottom = "14px";
      barEl.style.transform = "translateX(-50%)";
      barEl.style.width = `${Math.round(w)}px`;
    }

    if (dropdownEl && !dropdownEl.hidden) {
      const barRect = barEl.getBoundingClientRect();
      const openUp = barRect.bottom + 280 > vh;
      barEl.style.flexDirection = openUp ? "column-reverse" : "column";
      const side = openMenu === "looper" ? "right" : "left";
      dropdownEl.dataset.anchor = `${openUp ? "bottom" : "top"}-${side}`;
    } else {
      barEl.style.flexDirection = "column";
    }
  }

  function ensureMounted() {
    if (hostEl) return;
    hostEl = document.createElement("div");
    hostEl.id = "lgh-universal-bar-host";
    hostEl.dataset.theme = currentTheme;
    shadow = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = BAR_CSS;

    cinemaEl = document.createElement("div");
    cinemaEl.className = "lgh-cinema";
    cinemaEl.hidden = true;
    cinemaEl.addEventListener("click", () => {
      cinemaActive = false;
      renderUI();
    });

    barEl = document.createElement("div");
    barEl.className = "lgh-bar-wrap";
    barEl.hidden = true;

    const barRow = document.createElement("div");
    barRow.className = "lgh-bar lgh-glass";

    const barProgress = document.createElement("div");
    barProgress.className = "lgh-bar-progress";
    barProgress.hidden = true;

    const leftGroup = document.createElement("div");
    leftGroup.className = "lgh-group";

    const dlBtn = document.createElement("button");
    dlBtn.type = "button";
    dlBtn.className = "lgh-btn";
    dlBtn.dataset.tool = "downloads";
    dlBtn.title = "Downloads";
    dlBtn.setAttribute("aria-label", "Toggle Downloads");
    dlBtn.setAttribute("aria-expanded", "false");
    dlBtn.innerHTML = `${ICON_DOWNLOAD}<span class="lgh-btn-label">Downloads</span><span class="lgh-badge" hidden>0</span>`;
    dlBtn.addEventListener("click", () => {
      openMenu = openMenu === "downloads" ? null : "downloads";
      renderUI();
    });

    const livePill = document.createElement("button");
    livePill.type = "button";
    livePill.className = "lgh-live-pill";
    livePill.hidden = true;
    livePill.title = "Open download progress";
    livePill.setAttribute("aria-label", "Open active download progress");
    livePill.setAttribute("aria-live", "polite");
    livePill.addEventListener("click", () => {
      openMenu = openMenu === "downloads" ? null : "downloads";
      renderUI();
    });

    const shotBtn = document.createElement("button");
    shotBtn.type = "button";
    shotBtn.className = "lgh-btn";
    shotBtn.dataset.tool = "screenshot";
    shotBtn.title = "Save video frame as PNG";
    shotBtn.setAttribute("aria-label", "Save video frame as PNG");
    shotBtn.innerHTML = ICON_CAMERA;
    shotBtn.addEventListener("click", () => {
      postToBridge("player-cmd", { action: "screenshot" });
    });

    leftGroup.append(dlBtn, livePill, shotBtn);

    const rightGroup = document.createElement("div");
    rightGroup.className = "lgh-group";

    const cinemaBtn = document.createElement("button");
    cinemaBtn.type = "button";
    cinemaBtn.className = "lgh-btn";
    cinemaBtn.dataset.tool = "cinema";
    cinemaBtn.title = "Cinema / Dim lights";
    cinemaBtn.setAttribute("aria-label", "Toggle Cinema mode");
    cinemaBtn.setAttribute("aria-pressed", "false");
    cinemaBtn.innerHTML = ICON_MOON;
    cinemaBtn.addEventListener("click", () => {
      cinemaActive = !cinemaActive;
      renderUI();
    });

    const pipBtn = document.createElement("button");
    pipBtn.type = "button";
    pipBtn.className = "lgh-btn";
    pipBtn.dataset.tool = "pip";
    pipBtn.title = "Picture-in-Picture";
    pipBtn.setAttribute("aria-label", "Toggle Picture-in-Picture");
    pipBtn.innerHTML = ICON_PIP;
    pipBtn.addEventListener("click", () => {
      postToBridge("player-cmd", { action: "pip" });
    });

    const loopBtn = document.createElement("button");
    loopBtn.type = "button";
    loopBtn.className = "lgh-btn";
    loopBtn.dataset.tool = "looper";
    loopBtn.title = "A-B Video Looper";
    loopBtn.setAttribute("aria-label", "Toggle A-B Video Looper");
    loopBtn.setAttribute("aria-expanded", "false");
    loopBtn.innerHTML = ICON_REPEAT;
    loopBtn.addEventListener("click", () => {
      openMenu = openMenu === "looper" ? null : "looper";
      renderUI();
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "lgh-btn";
    closeBtn.title = "Minimize player bar";
    closeBtn.setAttribute("aria-label", "Minimize player bar");
    closeBtn.innerHTML = ICON_CLOSE;
    closeBtn.addEventListener("click", () => {
      barDismissed = true;
      openMenu = null;
      cinemaActive = false;
      renderUI();
    });

    rightGroup.append(cinemaBtn, pipBtn, loopBtn, closeBtn);
    barRow.append(leftGroup, rightGroup, barProgress);

    dropdownEl = document.createElement("div");
    dropdownEl.className = "lgh-dropdown lgh-glass";
    dropdownEl.hidden = true;

    toastEl = document.createElement("div");
    toastEl.className = "lgh-bar-toast lgh-glass";
    toastEl.dataset.visible = "false";
    toastEl.dataset.tone = "ok";
    toastEl.title = "Click to dismiss";
    toastEl.addEventListener("click", () => {
      clearTimeout(toastTimer);
      toastEl.dataset.visible = "false";
    });

    barEl.append(barRow, dropdownEl, toastEl);

    restorePillEl = document.createElement("button");
    restorePillEl.type = "button";
    restorePillEl.className = "lgh-restore-pill lgh-glass";
    restorePillEl.hidden = true;
    restorePillEl.title = "Restore player bar";
    restorePillEl.setAttribute("aria-label", "Restore player bar");
    restorePillEl.addEventListener("click", () => {
      barDismissed = false;
      renderUI();
    });

    shadow.append(style, cinemaEl, barEl, restorePillEl);
    (document.documentElement || document.body).appendChild(hostEl);

    window.addEventListener("scroll", schedulePositionUpdate, { passive: true });
    window.addEventListener("resize", schedulePositionUpdate, { passive: true });
    document.addEventListener("fullscreenchange", schedulePositionUpdate);

    // Shadow-DOM-aware click-outside dismissal for open dropdowns
    document.addEventListener("pointerdown", (e) => {
      if (!openMenu || !barEl || barEl.hidden) return;
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      if (!path.includes(barEl)) {
        openMenu = null;
        renderUI();
      }
    }, true);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        let changed = false;
        if (openMenu) { openMenu = null; changed = true; }
        if (cinemaActive) { cinemaActive = false; changed = true; }
        if (changed) renderUI();
      }
    });
  }

  function createTaskCard(taskId) {
    const card = document.createElement("div");
    card.className = "lgh-task";
    card.dataset.taskId = taskId;

    const top = document.createElement("div");
    top.className = "lgh-task-top";

    const title = document.createElement("span");
    title.className = "lgh-task-title";

    const pctEl = document.createElement("span");
    pctEl.className = "lgh-task-pct";
    top.append(title, pctEl);

    const track = document.createElement("div");
    track.className = "lgh-progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    const fill = document.createElement("div");
    fill.className = "lgh-progress-fill";
    track.appendChild(fill);

    const stepper = document.createElement("div");
    stepper.className = "lgh-stepper";
    const stepEls = ["Fetch", "Remux", "Save"].map((label) => {
      const step = document.createElement("div");
      step.className = "lgh-step";
      const dot = document.createElement("span");
      dot.className = "lgh-step-dot";
      step.append(dot, document.createTextNode(label));
      stepper.appendChild(step);
      return step;
    });

    const footer = document.createElement("div");
    footer.className = "lgh-task-footer";

    const metrics = document.createElement("div");
    metrics.className = "lgh-task-metrics";
    const leftTxt = document.createElement("span");
    const rightTxt = document.createElement("span");
    metrics.append(leftTxt, rightTxt);

    const rightTop = document.createElement("div");
    rightTop.className = "lgh-task-right";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "lgh-mini-btn";
    pauseBtn.hidden = true;

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "lgh-mini-btn is-accent";
    retryBtn.innerHTML = `${ICON_RETRY}<span>Retry</span>`;
    retryBtn.hidden = true;

    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "lgh-mini-btn";

    rightTop.append(pauseBtn, retryBtn, actBtn);
    footer.append(metrics, rightTop);

    const errEl = document.createElement("div");
    errEl.className = "lgh-task-error";
    errEl.setAttribute("role", "alert");
    errEl.hidden = true;

    card.append(top, track, stepper, footer, errEl);

    const ref = {
      card,
      title,
      pctEl,
      pauseBtn,
      retryBtn,
      actBtn,
      stepEls,
      track,
      fill,
      leftTxt,
      rightTxt,
      errEl,
      task: null,
    };

    pauseBtn.addEventListener("click", () => {
      const cur = ref.task;
      if (!cur) return;
      const isPaused = cur.state === "paused";
      postToBridge(isPaused ? "resume-download" : "pause-download", { taskId: cur.taskId });
    });

    retryBtn.addEventListener("click", () => {
      const cur = ref.task;
      if (!cur || !cur.streamKey) return;
      tasks.delete(cur.taskId);
      postToBridge("task-dismiss", { taskId: cur.taskId });
      const chosen = cur.variantId || selectedVariants.get(cur.streamKey) || null;
      postToBridge("trigger-download", {
        streamKey: cur.streamKey,
        variantId: chosen,
        includeAudio: true,
        queued: false,
      });
      showBarToast("Download restarted.", "ok");
      renderUI();
    });

    actBtn.addEventListener("click", () => {
      const cur = ref.task;
      if (!cur) return;
      if (cur.finished) {
        tasks.delete(cur.taskId);
        postToBridge("task-dismiss", { taskId: cur.taskId });
        renderUI();
      } else {
        postToBridge("cancel-download", { taskId: cur.taskId });
      }
    });

    return ref;
  }

  function patchTaskCard(ref, task) {
    ref.task = task;
    const stats = computeTaskStats(task);
    const labelName = task.fileName || task.pageTitle || "video";
    if (ref.title.textContent !== labelName) {
      ref.title.textContent = labelName;
      ref.title.title = labelName;
    }

    const isDone = task.state === "completed";
    const isErr = task.state === "failed" || task.state === "cancelled";

    ref.pctEl.textContent = `${stats.pct}%`;
    ref.pctEl.classList.toggle("is-done", isDone);
    ref.pctEl.classList.toggle("is-err", isErr);

    const canPause = !task.finished && (task.state === "downloading" || task.state === "paused" || task.state === "preparing");
    ref.pauseBtn.hidden = !canPause;
    if (canPause) {
      const lbl = task.state === "paused" ? "Resume" : "Pause";
      if (ref.pauseBtn.textContent !== lbl) ref.pauseBtn.textContent = lbl;
    }

    ref.retryBtn.hidden = !(isErr && Boolean(task.streamKey));

    const actText = task.finished ? "Clear" : "Cancel";
    if (ref.actBtn.textContent !== actText) ref.actBtn.textContent = actText;

    ref.stepEls.forEach((step, idx) => {
      const stepDone = isDone || idx < stats.stageIdx;
      const stepActive = !task.finished && !stepDone && idx === stats.stageIdx;
      step.classList.toggle("is-done", stepDone);
      step.classList.toggle("is-active", stepActive);
    });

    ref.track.setAttribute("aria-valuenow", String(stats.pct));
    ref.track.setAttribute("aria-label", `${labelName} download progress`);
    ref.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, stats.pct / 100))})`;
    ref.fill.classList.toggle("is-done", isDone);
    ref.fill.classList.toggle("is-err", isErr);

    const segPart = stats.totalSegs > 0 ? ` · ${stats.doneSegs}/${stats.totalSegs} segs` : "";
    ref.leftTxt.textContent = `${STATE_LABELS[task.state] || task.state}${segPart}`;

    const parts = [stats.sizeStr];
    if (stats.speedStr) parts.push(stats.speedStr);
    if (stats.etaStr) parts.push(`~${stats.etaStr} left`);
    ref.rightTxt.textContent = parts.filter(Boolean).join(" · ");

    const errMsg = (task.state === "failed" && task.error) ? String(task.error) : "";
    ref.errEl.hidden = !errMsg;
    if (errMsg && ref.errEl.textContent !== errMsg) ref.errEl.textContent = errMsg;
  }

  function ensureDownloadsScaffold() {
    if (renderedMenu === "downloads" && tasksSectionEl && streamsListEl) return;
    renderedMenu = "downloads";
    lastStreamsSignature = "";
    taskCardRefs.clear();

    dropdownEl.className = "lgh-dropdown lgh-glass";
    dropdownEl.replaceChildren();

    tasksSectionEl = document.createElement("div");
    tasksSectionEl.className = "lgh-list-stack";
    tasksHeadingEl = document.createElement("p");
    tasksHeadingEl.className = "lgh-sec-title";
    tasksHeadingEl.textContent = "Active & Recent Downloads";
    tasksListEl = document.createElement("div");
    tasksListEl.className = "lgh-list-stack";
    tasksSectionEl.append(tasksHeadingEl, tasksListEl);

    const dropHead = document.createElement("div");
    dropHead.className = "lgh-dropdown-head";
    streamsHeadingEl = document.createElement("p");
    streamsHeadingEl.className = "lgh-sec-title";
    const closeDropBtn = document.createElement("button");
    closeDropBtn.type = "button";
    closeDropBtn.className = "lgh-dropdown-close";
    closeDropBtn.title = "Close downloads";
    closeDropBtn.setAttribute("aria-label", "Close downloads panel");
    closeDropBtn.innerHTML = ICON_CLOSE;
    closeDropBtn.addEventListener("click", () => {
      openMenu = null;
      renderUI();
    });
    dropHead.append(streamsHeadingEl, closeDropBtn);

    streamsToolbarEl = document.createElement("div");
    streamsToolbarEl.className = "lgh-media-toolbar";
    streamsToolbarEl.hidden = true;
    streamsListEl = document.createElement("div");
    streamsListEl.className = "lgh-list-stack";

    dropdownEl.append(dropHead, tasksSectionEl, streamsToolbarEl, streamsListEl);
  }

  function renderDownloadsDropdown() {
    ensureDownloadsScaffold();

    const taskList = Array.from(tasks.values()).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    tasksSectionEl.hidden = taskList.length === 0;
    tasksHeadingEl.textContent = `Active & Recent Downloads (${taskList.length})`;

    const liveIds = new Set(taskList.map((t) => t.taskId));
    for (const [id, ref] of taskCardRefs.entries()) {
      if (!liveIds.has(id)) {
        ref.card.remove();
        taskCardRefs.delete(id);
        taskMetrics.delete(id);
      }
    }

    taskList.forEach((task, idx) => {
      let ref = taskCardRefs.get(task.taskId);
      if (!ref) {
        ref = createTaskCard(task.taskId);
        taskCardRefs.set(task.taskId, ref);
      }
      patchTaskCard(ref, task);

      const currentAtIdx = tasksListEl.children[idx];
      if (currentAtIdx !== ref.card) {
        tasksListEl.insertBefore(ref.card, currentAtIdx || null);
      }
    });

    // Hide streams that already have an active, queued, paused, or saved task
    const claimedKeys = new Set();
    const claimedIds = new Set();
    for (const t of taskList) {
      if (t.state === "cancelled" || t.state === "failed") continue;
      if (t.streamKey) claimedKeys.add(t.streamKey);
      if (t.streamId) claimedIds.add(t.streamId);
    }
    const unclaimed = sortStreamsByPriority(
      streams.filter((s) => !claimedKeys.has(s.streamKey) && !claimedIds.has(s.streamId))
    );
    const hiddenSmallCount = unclaimed.filter(isBelowMinSize).length;
    const sizeFiltered = showSmallMedia ? unclaimed : unclaimed.filter((s) => !isBelowMinSize(s));

    const counts = { video: 0, audio: 0, file: 0 };
    for (const s of sizeFiltered) {
      const c = getStreamCategory(s);
      if (counts[c] !== undefined) counts[c]++;
    }
    const activeTypes = Object.entries(counts).filter(([, n]) => n > 0).map(([k]) => k);
    if (activeCategoryFilter !== "all" && !activeTypes.includes(activeCategoryFilter)) {
      activeCategoryFilter = "all";
    }

    const visibleStreams = activeCategoryFilter === "all"
      ? sizeFiltered
      : sizeFiltered.filter((s) => getStreamCategory(s) === activeCategoryFilter);

    const showStreamHead = sizeFiltered.length > 0 || hiddenSmallCount > 0 || taskList.length === 0;
    streamsHeadingEl.hidden = !showStreamHead;
    if (showStreamHead) {
      streamsHeadingEl.textContent = sizeFiltered.length > 0
        ? `Available Media (${sizeFiltered.length})`
        : hiddenSmallCount > 0
          ? "Available Media (0 above 10 MB)"
          : "No streams indexed yet";
    }

    const showToolbar = activeTypes.length >= 2 || hiddenSmallCount > 0;
    streamsToolbarEl.hidden = !showToolbar;
    streamsListEl.hidden = visibleStreams.length === 0;

    const sig = [
      activeCategoryFilter,
      showSmallMedia ? "1" : "0",
      hiddenSmallCount,
      ...visibleStreams.map((s) => `${s.streamKey}:${s.segmentCount || 0}:${(s.variants || []).length}:${s.estimatedBytes || 0}:${s.hasSeparateAudio ? 1 : 0}:${(s.subtitles || []).length}:${s.label || ""}`),
    ].join("|");
    if (sig === lastStreamsSignature) return;
    lastStreamsSignature = sig;

    streamsToolbarEl.replaceChildren();
    if (activeTypes.length >= 2) {
      const pills = document.createElement("div");
      pills.className = "lgh-filter-pills";
      const tabs = [
        { id: "all", label: `All (${sizeFiltered.length})` },
        ...(counts.video > 0 ? [{ id: "video", label: `Video (${counts.video})` }] : []),
        ...(counts.audio > 0 ? [{ id: "audio", label: `Audio (${counts.audio})` }] : []),
        ...(counts.file > 0 ? [{ id: "file", label: `Files (${counts.file})` }] : []),
      ];
      for (const tab of tabs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `lgh-filter-pill${activeCategoryFilter === tab.id ? " is-active" : ""}`;
        btn.textContent = tab.label;
        btn.addEventListener("click", () => {
          activeCategoryFilter = tab.id;
          lastStreamsSignature = "";
          renderDownloadsDropdown();
        });
        pills.appendChild(btn);
      }
      streamsToolbarEl.appendChild(pills);
    }

    if (hiddenSmallCount > 0) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = `lgh-small-toggle${showSmallMedia ? " is-active" : ""}`;
      toggleBtn.textContent = showSmallMedia
        ? `Hide <10 MB (${hiddenSmallCount})`
        : `Show hidden (${hiddenSmallCount})`;
      toggleBtn.title = "Toggle videos under 10 MB and audio under 4 MB";
      toggleBtn.addEventListener("click", () => {
        showSmallMedia = !showSmallMedia;
        lastStreamsSignature = "";
        renderDownloadsDropdown();
      });
      streamsToolbarEl.appendChild(toggleBtn);
    }

    streamsListEl.replaceChildren();

    const groups = activeCategoryFilter === "all"
      ? [
          { id: "video", title: "Videos", items: visibleStreams.filter((s) => getStreamCategory(s) === "video") },
          { id: "audio", title: "Audio", items: visibleStreams.filter((s) => getStreamCategory(s) === "audio") },
          { id: "file", title: "Files", items: visibleStreams.filter((s) => getStreamCategory(s) === "file") },
        ].filter((g) => g.items.length > 0)
      : [{ id: activeCategoryFilter, title: "", items: visibleStreams }];

    const showGroupLabels = activeCategoryFilter === "all" && groups.length > 1;

    for (const group of groups) {
      if (showGroupLabels && group.title) {
        const gLabel = document.createElement("div");
        gLabel.className = "lgh-group-label";
        gLabel.textContent = `${group.title} (${group.items.length})`;
        streamsListEl.appendChild(gLabel);
      }

      for (const s of group.items) {
        const cat = getStreamCategory(s);
        const isCompact = cat !== "video";
        const row = document.createElement("div");
        row.className = `lgh-stream-row${isCompact ? " is-compact" : ""}`;

        const info = document.createElement("div");
        info.className = "lgh-stream-info";
        const name = document.createElement("span");
        name.className = "lgh-stream-name";
        const labelTxt = resolveDisplayTitle(s);
        name.textContent = labelTxt;
        name.title = labelTxt;

        const meta = document.createElement("span");
        meta.className = "lgh-stream-meta";

        const updateStreamMeta = (variantId) => {
          const est = estimateStreamBytes(s, variantId);
          meta.textContent = [
            s.format || "MP4",
            s.durationText || "",
            est > 0 ? `~${formatBytes(est)}` : "",
            s.segmentCount > 0 ? `${s.segmentCount} segs` : "",
            s.isLive ? "LIVE" : "",
            s.hasAes128 ? "AES-128" : "",
            s.hasSeparateAudio ? "+Audio" : "",
          ].filter(Boolean).join(" · ");
        };

        const initialVariant = selectedVariants.get(s.streamKey) || s.defaultVariantId || null;
        updateStreamMeta(initialVariant);

        info.append(name, meta);
        row.appendChild(info);

        let subCheckEl = null;
        let subSelectEl = null;
        const subs = !isCompact && Array.isArray(s.subtitles) ? s.subtitles : [];
        if (subs.length > 0) {
          const subRow = document.createElement("div");
          subRow.className = "lgh-sub-row";

          const checkLabel = document.createElement("label");
          checkLabel.className = "lgh-sub-check";
          subCheckEl = document.createElement("input");
          subCheckEl.type = "checkbox";
          subCheckEl.checked = true;
          checkLabel.append(subCheckEl, document.createTextNode("Subs"));

          subSelectEl = document.createElement("select");
          subSelectEl.className = "lgh-sub-select";
          subSelectEl.setAttribute("aria-label", "Select subtitle language");
          const defaultIdx = pickDefaultSubtitleIndex(subs);
          subs.forEach((sub, idx) => {
            const opt = document.createElement("option");
            opt.value = String(idx);
            opt.textContent = sub.label || sub.lang || `Track ${idx + 1}`;
            if (idx === defaultIdx) opt.selected = true;
            subSelectEl.appendChild(opt);
          });
          subCheckEl.addEventListener("change", () => {
            subSelectEl.disabled = !subCheckEl.checked;
          });

          subRow.append(checkLabel, subSelectEl);
          row.appendChild(subRow);
        }

        const actions = document.createElement("div");
        actions.className = "lgh-stream-actions";

        let selectEl = null;
        if (!isCompact && s.kind === "hls" && Array.isArray(s.variants) && s.variants.length > 1) {
          selectEl = document.createElement("select");
          selectEl.className = "lgh-select";
          selectEl.setAttribute("aria-label", `Select quality for ${labelTxt}`);
          for (const v of s.variants) {
            const opt = document.createElement("option");
            opt.value = v.id;
            opt.textContent = v.label;
            if (v.id === initialVariant) opt.selected = true;
            selectEl.appendChild(opt);
          }
          selectEl.addEventListener("change", () => {
            selectedVariants.set(s.streamKey, selectEl.value);
            persistSelectedVariants();
            updateStreamMeta(selectEl.value);
          });
          actions.appendChild(selectEl);
        }

        const trigger = (queued) => {
          const chosen = selectEl ? selectEl.value : (selectedVariants.get(s.streamKey) || s.defaultVariantId || null);
          if (chosen) {
            selectedVariants.set(s.streamKey, chosen);
            persistSelectedVariants();
          }
          const wantSub = Boolean(subCheckEl?.checked && subs.length > 0);
          const chosenSub = wantSub ? (subs[parseInt(subSelectEl?.value || "0", 10)] || subs[0]) : null;
          postToBridge("trigger-download", {
            streamKey: s.streamKey,
            variantId: chosen,
            includeAudio: true,
            downloadSubtitle: Boolean(chosenSub),
            subtitleUrl: chosenSub?.url || null,
            subtitleLang: chosenSub?.lang || "",
            subtitleExt: chosenSub?.ext || "vtt",
            customTitle: labelTxt,
            queued,
          });
          showBarToast(
            queued
              ? "Added to queue — track progress here or in the popup."
              : "Download started — track progress here or in the popup.",
            "ok"
          );
        };

        const queueBtn = document.createElement("button");
        queueBtn.type = "button";
        queueBtn.className = "lgh-queue-btn";
        queueBtn.textContent = isCompact ? "+" : "+ Queue";
        queueBtn.title = "Add to sequential download queue";
        queueBtn.addEventListener("click", () => trigger(true));

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lgh-dl-btn";
        btn.textContent = isCompact ? "Get" : "Download";
        btn.addEventListener("click", () => trigger(false));
        actions.append(queueBtn, btn);
        row.appendChild(actions);
        streamsListEl.appendChild(row);
      }
    }
  }

  function renderLooperDropdown() {
    if (renderedMenu === "looper") return;
    renderedMenu = "looper";
    taskCardRefs.clear();

    dropdownEl.className = "lgh-dropdown lgh-glass is-right";
    dropdownEl.replaceChildren();

    const h = document.createElement("p");
    h.className = "lgh-sec-title";
    h.textContent = "A-B Video Looper";

    const grid = document.createElement("div");
    grid.className = "lgh-loop-grid";

    const f1 = document.createElement("label");
    f1.className = "lgh-field";
    f1.textContent = "From (sec)";
    const inFrom = document.createElement("input");
    inFrom.type = "number";
    inFrom.min = "0";
    inFrom.step = "1";
    inFrom.className = "lgh-input";
    inFrom.value = String(looperState.from);
    f1.appendChild(inFrom);

    const f2 = document.createElement("label");
    f2.className = "lgh-field";
    f2.textContent = "To (sec)";
    const inTo = document.createElement("input");
    inTo.type = "number";
    inTo.min = "1";
    inTo.step = "1";
    inTo.className = "lgh-input";
    inTo.value = String(looperState.to);
    f2.appendChild(inTo);

    grid.append(f1, f2);

    const preview = document.createElement("div");
    preview.className = "lgh-loop-preview";

    const errBox = document.createElement("div");
    errBox.className = "lgh-task-error";
    errBox.setAttribute("role", "alert");
    errBox.hidden = true;

    const updatePreview = () => {
      const from = Math.max(0, Number(inFrom.value) || 0);
      const to = Number(inTo.value) || 0;
      preview.textContent = `Range: ${formatClock(from)} – ${formatClock(Math.max(0, to))}`;
      if (to > from) errBox.hidden = true;
    };
    updatePreview();
    inFrom.addEventListener("input", updatePreview);
    inTo.addEventListener("input", updatePreview);

    const actions = document.createElement("div");
    actions.className = "lgh-loop-actions";

    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "lgh-mini-btn";
    clearBtn.textContent = "Disable";
    clearBtn.addEventListener("click", () => {
      looperState.active = false;
      postToBridge("player-cmd", { action: "loop-clear" });
      openMenu = null;
      showBarToast("A-B loop disabled.", "ok");
      renderUI();
    });

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "lgh-dl-btn";
    applyBtn.textContent = looperState.active ? "Update Loop" : "Start Loop";

    const submitLoop = () => {
      const from = Math.max(0, Number(inFrom.value) || 0);
      const to = Number(inTo.value) || 0;
      if (!Number.isFinite(to) || to <= from) {
        errBox.textContent = "End time must be greater than start time.";
        errBox.hidden = false;
        inTo.focus();
        return;
      }
      errBox.hidden = true;
      looperState = { active: true, from, to };
      postToBridge("player-cmd", {
        action: "loop-set",
        loopFrom: from,
        loopTo: to,
        active: true,
      });
      applyBtn.textContent = "Update Loop";
      showBarToast(`Looping ${formatClock(from)} – ${formatClock(to)}`, "ok");
      renderUI();
    };

    applyBtn.addEventListener("click", submitLoop);
    inFrom.addEventListener("keydown", (e) => { if (e.key === "Enter") submitLoop(); });
    inTo.addEventListener("keydown", (e) => { if (e.key === "Enter") submitLoop(); });

    actions.append(clearBtn, applyBtn);
    dropdownEl.append(h, grid, preview, errBox, actions);
  }

  function renderUI() {
    const hasMedia = frameAllowed && (streams.length > 0 || tasks.size > 0);
    if (!hasMedia) {
      if (hostEl) {
        barEl.hidden = true;
        cinemaEl.hidden = true;
        restorePillEl.hidden = true;
      }
      return;
    }

    ensureMounted();
    hostEl.dataset.theme = currentTheme;

    const activeTasks = Array.from(tasks.values()).filter((t) => !t.finished);
    const visibleStreamCount = streams.filter((s) => !isBelowMinSize(s)).length;
    const count = activeTasks.length > 0 ? activeTasks.length : visibleStreamCount;

    if (barDismissed) {
      barEl.hidden = true;
      cinemaEl.hidden = true;
      restorePillEl.hidden = false;
      restorePillEl.replaceChildren();
      const ico = document.createElement("span");
      ico.style.display = "inline-flex";
      ico.innerHTML = ICON_DOWNLOAD;
      const lbl = document.createElement("span");
      if (activeTasks.length > 0) {
        const topStats = computeTaskStats(activeTasks[0]);
        lbl.textContent = `${topStats.pct}%`;
        lbl.style.fontFamily = "var(--font-mono)";
        lbl.style.fontVariantNumeric = "tabular-nums";
        lbl.style.color = "var(--accent)";
      } else {
        lbl.textContent = "Media";
      }
      const bdg = document.createElement("span");
      bdg.className = "lgh-badge";
      bdg.textContent = String(count);
      bdg.hidden = count === 0;
      restorePillEl.append(ico, lbl, bdg);
      restorePillEl.setAttribute("aria-label", `Restore player bar (${count} ${activeTasks.length > 0 ? "active" : "detected"})`);
      return;
    }

    restorePillEl.hidden = true;
    cinemaEl.hidden = !cinemaActive;
    barEl.hidden = false;

    const dlBtn = barEl.querySelector('[data-tool="downloads"]');
    const badge = dlBtn.querySelector(".lgh-badge");
    const livePill = barEl.querySelector(".lgh-live-pill");
    const barProgress = barEl.querySelector(".lgh-bar-progress");

    badge.textContent = String(count);
    badge.hidden = count === 0;
    dlBtn.classList.toggle("is-active", openMenu === "downloads");
    dlBtn.setAttribute("aria-expanded", String(openMenu === "downloads"));

    if (activeTasks.length > 0) {
      const topTask = activeTasks[0];
      const stats = computeTaskStats(topTask);
      livePill.hidden = false;
      livePill.replaceChildren();
      const pctSpan = document.createElement("span");
      pctSpan.className = "lgh-live-pct";
      pctSpan.textContent = `${stats.pct}%`;
      const detailTxt = [
        STATE_LABELS[topTask.state] || topTask.state,
        formatBytes(stats.received),
        stats.etaStr ? `~${stats.etaStr}` : "",
      ].filter(Boolean).join(" · ");
      livePill.append(pctSpan, document.createTextNode(` ${detailTxt}`));

      barProgress.hidden = false;
      barProgress.style.transform = `scaleX(${Math.max(0, Math.min(1, stats.pct / 100))})`;
    } else {
      livePill.hidden = true;
      barProgress.hidden = true;
      barProgress.style.transform = "scaleX(0)";
    }

    const cinemaBtn = barEl.querySelector('[data-tool="cinema"]');
    cinemaBtn.classList.toggle("is-active", cinemaActive);
    cinemaBtn.setAttribute("aria-pressed", String(cinemaActive));

    const loopBtn = barEl.querySelector('[data-tool="looper"]');
    loopBtn.classList.toggle("is-active", looperState.active || openMenu === "looper");
    loopBtn.setAttribute("aria-expanded", String(openMenu === "looper"));

    if (openMenu === "downloads") {
      dropdownEl.hidden = false;
      renderDownloadsDropdown();
    } else if (openMenu === "looper") {
      dropdownEl.hidden = false;
      renderLooperDropdown();
    } else {
      dropdownEl.hidden = true;
      renderedMenu = null;
    }

    applyBarPosition();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => renderUI());
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__lghChannel !== CH_TO_MAIN) return;

    const { type, detail = {} } = data;

    if (type === "init-state") {
      frameAllowed = Boolean(detail.allowed);
      if (detail.theme === "light" || detail.theme === "dark") {
        currentTheme = detail.theme;
      }
      if (Array.isArray(detail.streams)) streams = detail.streams;
      if (Array.isArray(detail.tasks)) {
        for (const t of detail.tasks) {
          if (t?.taskId) {
            tasks.set(t.taskId, t);
            knownTaskIds.add(t.taskId);
          }
        }
      }
      renderUI();
      return;
    }

    if (type === "theme-changed") {
      if (detail.theme === "light" || detail.theme === "dark") {
        currentTheme = detail.theme;
        if (hostEl) hostEl.dataset.theme = currentTheme;
      }
      return;
    }

    if (type === "lgh:streams-changed") {
      if (Array.isArray(detail.streams)) {
        streams = detail.streams;
        renderUI();
      }
      return;
    }

    if (type === "lgh:task-updated") {
      if (detail.task?.taskId) {
        const isBrandNew = !knownTaskIds.has(detail.task.taskId);
        knownTaskIds.add(detail.task.taskId);
        tasks.set(detail.task.taskId, detail.task);
        // Only auto-open the Downloads menu when a new task starts and user hasn't minimized the bar
        if (isBrandNew && !detail.task.finished && !barDismissed) {
          openMenu = "downloads";
        }
        renderUI();
      }
      return;
    }

    if (type === "lgh:player-cmd-result") {
      if (detail.ok === false) {
        showBarToast(detail.error || "Player action unavailable on this frame.", "error");
      } else if (detail.action === "screenshot") {
        showBarToast("Screenshot saved.", "ok");
      } else if (detail.action === "pip") {
        showBarToast("Toggled Picture-in-Picture.", "ok");
      }
    }
  });
})();
