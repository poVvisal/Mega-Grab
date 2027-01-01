/**
 * Mega Grab — Universal Player Bar UI (Top Frame Shadow DOM)
 *
 * Runs only in the top-level window (window.self === window.top) inside an
 * open Shadow DOM. Consumes window.__LGH_UI__ (shared tokens, Lucide icons,
 * formatters, metrics tracker, and WAI-ARIA primitives).
 */

(function () {
  "use strict";

  if (window.self !== window.top) return;

  const INIT_GUARD = Symbol.for("lgh:ui-initialized");
  if (window[INIT_GUARD]) return;
  window[INIT_GUARD] = true;

  const UI = window.__LGH_UI__;
  if (!UI) return;

  const {
    SHADOW_TOKENS_CSS,
    STATE_LABELS,
    lucideIcon,
    getSystemTheme,
    formatBytes,
    formatClock,
    estimateStreamBytes,
    getStreamCategory,
    isBelowMinSize,
    pickDefaultSubtitleIndex,
    sortStreamsByPriority,
    createTaskMetricsTracker,
    createSegmentedTabs,
    createToastController,
    bindDismissablePopover,
  } = UI;

  const CH_TO_ISOLATED = "lgh:main->iso";
  const CH_TO_MAIN = "lgh:iso->main";
  const LOCAL_VARIANTS_KEY = "lgh_selected_variants";

  let frameAllowed = false;
  let currentTheme = getSystemTheme();
  let settings = { prefetchEnabled: true, remuxMp4: true, downloadSubtitles: true, bridgeSaveDir: "" };
  let bridgeStatus = null;

  let streams = [];
  const tasks = new Map();
  const knownTaskIds = new Set();
  const metricsTracker = createTaskMetricsTracker();
  const selectedVariants = new Map();
  const subOverrides = new Map();
  const taskCardRefs = new Map();
  const resolvedStreamTitles = new Map();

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
  let activeCategoryFilter = "all";
  let showSmallMedia = false;
  let cinemaActive = false;
  let looperState = { active: false, from: 0, to: 10 };

  let hostEl = null;
  let shadow = null;
  let cinemaEl = null;
  let barEl = null;
  let dropdownEl = null;
  let toastEl = null;
  let toastCtrl = null;
  let restorePillEl = null;
  let tasksSectionEl = null;
  let tasksHeadingEl = null;
  let tasksBulkEl = null;
  let tasksListEl = null;
  let streamsHeadingEl = null;
  let streamsToolbarEl = null;
  let streamsListEl = null;
  let positionRaf = 0;

  function postToBridge(type, detail = {}) {
    window.postMessage({ __lghChannel: CH_TO_ISOLATED, type, detail }, "*");
  }

  function detectTopPageLessonTitle() {
    try {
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

  const BAR_CSS = `
    ${SHADOW_TOKENS_CSS}

    :host {
      all: initial;
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483646;
      color-scheme: light;
      font-family: var(--lgh-font-sans);
      -webkit-font-smoothing: antialiased;
    }
    :host([data-theme="dark"]) {
      color-scheme: dark;
    }

    *, *::before, *::after { box-sizing: border-box; }
    [hidden] { display: none !important; }

    .lgh-surface {
      background: var(--lgh-surface);
      border: 1px solid var(--lgh-border);
      box-shadow: var(--lgh-shadow-md);
      color: var(--lgh-ink);
    }

    .lgh-cinema {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.86);
      pointer-events: auto;
      z-index: 0;
      opacity: 1;
      transition: opacity 200ms var(--lgh-ease);
    }
    @starting-style { .lgh-cinema { opacity: 0; } }

    .lgh-bar-wrap {
      position: fixed;
      pointer-events: auto;
      z-index: 2;
      display: flex;
      flex-direction: column;
      gap: 8px;
      opacity: 1;
      transition: opacity var(--lgh-dur-base) var(--lgh-ease);
    }
    @starting-style { .lgh-bar-wrap { opacity: 0; } }

    .lgh-bar {
      position: relative;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 8px;
      border-radius: var(--lgh-radius-lg);
      min-height: 46px;
    }

    .lgh-bar-progress {
      position: absolute;
      left: 0;
      bottom: 0;
      width: 100%;
      height: 2.5px;
      background: var(--lgh-accent);
      transform-origin: left center;
      transform: scaleX(0);
      transition: transform 150ms linear;
      pointer-events: none;
    }

    .lgh-group {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
    }

    .lgh-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px;
      min-width: 34px;
      padding: 0 9px;
      border: 1px solid transparent;
      border-radius: var(--lgh-radius-md);
      background: transparent;
      color: var(--lgh-body);
      font: 550 var(--lgh-text-sm)/1 var(--lgh-font-sans);
      cursor: pointer;
      transition: background-color var(--lgh-dur-fast) ease, color var(--lgh-dur-fast) ease, border-color var(--lgh-dur-fast) ease, transform var(--lgh-dur-fast) var(--lgh-ease);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-btn:hover { background: var(--lgh-surface-subtle); color: var(--lgh-ink); }
    }
    .lgh-btn:active { transform: scale(0.96); }
    .lgh-btn:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 2px; }
    .lgh-btn.is-active {
      background: var(--lgh-accent-soft);
      border-color: color-mix(in srgb, var(--lgh-accent) 30%, transparent);
      color: var(--lgh-accent);
    }

    .lgh-badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 20px;
      height: 20px;
      padding: 0 6px;
      border-radius: var(--lgh-radius-pill);
      background: var(--lgh-badge-bg);
      color: var(--lgh-badge-fg);
      font: 700 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      font-variant-numeric: tabular-nums;
    }

    .lgh-live-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 28px;
      padding: 0 9px;
      border: 1px solid var(--lgh-border);
      border-radius: var(--lgh-radius-pill);
      background: var(--lgh-surface-subtle);
      color: var(--lgh-ink);
      font: 500 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 170px;
      cursor: pointer;
      transition: background-color var(--lgh-dur-fast) ease, border-color var(--lgh-dur-fast) ease;
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-live-pill:hover { background: var(--lgh-surface-hover); border-color: var(--lgh-border-strong); }
    }
    .lgh-live-pill:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 2px; }
    .lgh-live-pct { font-weight: 700; color: var(--lgh-accent); }

    /* Collapsed 1-Click Corner Restore Pill */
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
      padding: 0 12px;
      border-radius: var(--lgh-radius-pill);
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      cursor: pointer;
      opacity: 1;
      transform: translateY(0);
      transition: opacity var(--lgh-dur-base) var(--lgh-ease), transform var(--lgh-dur-base) var(--lgh-ease), border-color var(--lgh-dur-fast) ease;
    }
    @starting-style { .lgh-restore-pill { opacity: 0; transform: translateY(6px) scale(0.94); } }
    @media (hover: hover) and (pointer: fine) {
      .lgh-restore-pill:hover { border-color: var(--lgh-border-strong); transform: translateY(-1px); }
    }
    .lgh-restore-pill:active { transform: scale(0.97); }
    .lgh-restore-pill:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 2px; }

    /* Floating Interruptible Toast */
    .lgh-bar-toast {
      align-self: flex-start;
      max-width: 100%;
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 8px 12px;
      border-radius: var(--lgh-radius-lg);
      background: var(--lgh-surface);
      border: 1px solid var(--lgh-border-strong);
      box-shadow: var(--lgh-shadow-md);
      color: var(--lgh-ink);
      font: 500 var(--lgh-text-xs)/1.35 var(--lgh-font-sans);
      cursor: pointer;
      opacity: 0;
      transform: translateY(8px) scale(0.97);
      pointer-events: none;
      transition: opacity var(--lgh-dur-base) var(--lgh-ease), transform var(--lgh-dur-base) var(--lgh-ease);
    }
    .lgh-bar-toast[data-visible="true"] {
      opacity: 1;
      transform: translateY(0) scale(1);
      pointer-events: auto;
    }
    .lgh-bar-toast[data-tone="ok"] .lgh-toast-icon { color: var(--lgh-success); }
    .lgh-bar-toast[data-tone="error"] { border-color: var(--lgh-danger-border); }
    .lgh-bar-toast[data-tone="error"] .lgh-toast-icon { color: var(--lgh-danger); }
    .lgh-toast-icon { display: inline-flex; flex-shrink: 0; }

    /* Popover / Dropdown */
    .lgh-dropdown {
      width: 100%;
      max-width: 100%;
      max-height: 460px;
      overflow-y: auto;
      overflow-x: hidden;
      border-radius: var(--lgh-radius-xl);
      box-shadow: var(--lgh-shadow-lg);
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      transform-origin: top left;
      opacity: 1;
      transform: scale(1);
      transition: opacity var(--lgh-dur-base) var(--lgh-ease), transform var(--lgh-dur-base) var(--lgh-ease);
    }
    .lgh-dropdown[data-anchor="bottom-left"] { transform-origin: bottom left; }
    .lgh-dropdown[data-anchor="top-right"] { transform-origin: top right; }
    .lgh-dropdown[data-anchor="bottom-right"] { transform-origin: bottom right; }
    @starting-style { .lgh-dropdown { opacity: 0; transform: translateY(6px) scale(0.96); } }
    .lgh-dropdown.is-right {
      align-self: flex-end;
      width: 312px;
    }

    .lgh-dropdown-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
    }
    .lgh-sec-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      min-height: 24px;
    }
    .lgh-sec-title {
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      text-transform: uppercase;
      letter-spacing: 0.03em;
      color: var(--lgh-muted);
      margin: 0;
    }
    .lgh-sec-actions {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
    }

    .lgh-icon-close {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      border: 1px solid transparent;
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-surface-subtle);
      color: var(--lgh-muted);
      cursor: pointer;
      flex-shrink: 0;
      transition: background-color var(--lgh-dur-fast) ease, color var(--lgh-dur-fast) ease;
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-icon-close:hover { background: var(--lgh-surface-hover); color: var(--lgh-ink); }
    }
    .lgh-icon-close:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 2px; }

    .lgh-list-stack {
      display: flex;
      flex-direction: column;
      gap: 7px;
      min-width: 0;
      width: 100%;
    }

    /* Filter Toolbar & Tabs */
    .lgh-media-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-wrap: wrap;
    }
    .lgh-tabs {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border-radius: var(--lgh-radius-md);
      background: var(--lgh-surface-subtle);
      border: 1px solid var(--lgh-border);
    }
    .lgh-tabs-indicator {
      position: absolute;
      top: 2px;
      bottom: 2px;
      left: 0;
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-surface-active);
      box-shadow: var(--lgh-shadow-sm);
      pointer-events: none;
      opacity: 0;
      transition:
        transform var(--lgh-dur-spring) var(--lgh-ease-in-out),
        width var(--lgh-dur-spring) var(--lgh-ease-in-out),
        opacity var(--lgh-dur-fast) ease;
    }
    .lgh-tabs-indicator[data-ready="true"] {
      opacity: 1;
    }
    .lgh-tab {
      position: relative;
      z-index: 1;
      height: 24px;
      padding: 0 8px;
      border: 0;
      border-radius: var(--lgh-radius-sm);
      background: transparent;
      color: var(--lgh-muted);
      font: 550 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      cursor: pointer;
      transition: color var(--lgh-dur-fast) ease, transform var(--lgh-dur-press) var(--lgh-ease);
    }
    .lgh-tab:active { transform: scale(0.96); }
    .lgh-tab.is-active {
      color: var(--lgh-ink);
      font-weight: 600;
    }
    .lgh-tab:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 1px; }

    .lgh-ghost-pill {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 8px;
      border: 1px solid var(--lgh-border);
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-surface);
      color: var(--lgh-body);
      font: 550 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      cursor: pointer;
      white-space: nowrap;
      transition: background-color var(--lgh-dur-fast) ease, border-color var(--lgh-dur-fast) ease, color var(--lgh-dur-fast) ease;
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-ghost-pill:hover { background: var(--lgh-surface-subtle); border-color: var(--lgh-border-strong); color: var(--lgh-ink); }
    }
    .lgh-ghost-pill.is-active {
      border-color: color-mix(in srgb, var(--lgh-accent) 45%, transparent);
      background: var(--lgh-accent-soft);
      color: var(--lgh-accent);
    }
    .lgh-ghost-pill:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 1px; }

    .lgh-group-label {
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      color: var(--lgh-muted);
      padding: 3px 2px 0;
    }

    /* Stream Card */
    .lgh-stream-row {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 9px 11px;
      border-radius: var(--lgh-radius-lg);
      border: 1px solid var(--lgh-border);
      background: var(--lgh-bg);
      min-width: 0;
      width: 100%;
    }
    .lgh-stream-row.is-compact {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 10px;
    }
    .lgh-stream-row.is-compact .lgh-stream-actions {
      width: auto;
      flex-shrink: 0;
    }
    .lgh-stream-row.is-compact .lgh-queue-btn,
    .lgh-stream-row.is-compact .lgh-dl-btn {
      height: 28px;
      padding: 0 9px;
    }
    .lgh-stream-head {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
      width: 100%;
    }
    .lgh-glyph {
      width: 28px;
      height: 28px;
      border-radius: var(--lgh-radius-md);
      background: var(--lgh-accent-soft);
      color: var(--lgh-accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .lgh-stream-info {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 1px;
    }
    .lgh-stream-name {
      font: 600 var(--lgh-text-sm)/1.3 var(--lgh-font-sans);
      color: var(--lgh-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-stream-meta {
      font: 450 var(--lgh-text-xs)/1.3 var(--lgh-font-sans);
      color: var(--lgh-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-header-badges {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .lgh-cc-badge {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 3px 6px;
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-accent-soft);
      color: var(--lgh-accent);
      font: 650 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      letter-spacing: 0.02em;
    }
    .lgh-cc-badge.is-off {
      background: var(--lgh-surface-subtle);
      color: var(--lgh-muted);
    }
    .lgh-cc-tag {
      font: 650 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      letter-spacing: 0.02em;
    }
    .lgh-format-pill {
      flex-shrink: 0;
      padding: 3px 7px;
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-surface-subtle);
      color: var(--lgh-body);
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      text-transform: uppercase;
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
      height: 32px;
      padding: 0 26px 0 9px;
      border-radius: var(--lgh-radius-md);
      border: 1px solid var(--lgh-border);
      background-color: var(--lgh-surface);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 8px center;
      appearance: none;
      -webkit-appearance: none;
      color: var(--lgh-ink);
      font: 500 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .lgh-select:focus-visible,
    .lgh-input:focus-visible,
    .lgh-sub-select:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 1px; }

    .lgh-sub-row {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      min-width: 0;
      padding: 5px 8px;
      border-radius: var(--lgh-radius-md);
      background: var(--lgh-surface-subtle);
    }
    .lgh-sub-check {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex-shrink: 0;
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      color: var(--lgh-ink);
      cursor: pointer;
      user-select: none;
    }
    .lgh-sub-check input {
      margin: 0;
      width: 14px;
      height: 14px;
      accent-color: var(--lgh-cta-bg);
      cursor: pointer;
    }
    .lgh-sub-select {
      flex: 1 1 0;
      min-width: 0;
      width: 0;
      height: 26px;
      padding: 0 24px 0 8px;
      border: 1px solid var(--lgh-border);
      border-radius: var(--lgh-radius-sm);
      background-color: var(--lgh-surface);
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 6px center;
      appearance: none;
      -webkit-appearance: none;
      color: var(--lgh-ink);
      font: 500 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .lgh-sub-select:disabled { opacity: 0.48; cursor: not-allowed; }

    .lgh-dl-btn,
    .lgh-queue-btn {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: 32px;
      border-radius: var(--lgh-radius-md);
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      cursor: pointer;
      white-space: nowrap;
      transition: background-color var(--lgh-dur-fast) ease, border-color var(--lgh-dur-fast) ease, transform var(--lgh-dur-fast) var(--lgh-ease);
    }
    .lgh-dl-btn {
      padding: 0 11px;
      border: 1px solid transparent;
      background: var(--lgh-cta-bg);
      color: var(--lgh-cta-fg);
    }
    .lgh-queue-btn {
      padding: 0 9px;
      border: 1px solid var(--lgh-border);
      background: var(--lgh-surface);
      color: var(--lgh-ink);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-dl-btn:hover { background: var(--lgh-cta-hover); }
      .lgh-queue-btn:hover { background: var(--lgh-surface-hover); border-color: var(--lgh-border-strong); }
    }
    .lgh-dl-btn:active, .lgh-queue-btn:active { transform: scale(0.97); }
    .lgh-dl-btn:focus-visible, .lgh-queue-btn:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 2px; }

    /* Compact Task Card */
    .lgh-task {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 9px 11px;
      border-radius: var(--lgh-radius-lg);
      border: 1px solid var(--lgh-border);
      background: var(--lgh-bg);
      min-width: 0;
      width: 100%;
    }
    .lgh-task-top {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      width: 100%;
    }
    .lgh-task-title {
      flex: 1;
      min-width: 0;
      font: 600 var(--lgh-text-sm)/1.3 var(--lgh-font-sans);
      color: var(--lgh-ink);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-stage-pill {
      flex-shrink: 0;
      padding: 2px 7px;
      border-radius: var(--lgh-radius-pill);
      background: var(--lgh-accent-soft);
      color: var(--lgh-accent);
      font: 600 var(--lgh-text-xs)/1.3 var(--lgh-font-sans);
    }
    .lgh-stage-pill.is-done { background: var(--lgh-success-soft); color: var(--lgh-success); }
    .lgh-stage-pill.is-warn { background: var(--lgh-warn-soft); color: var(--lgh-warn); }
    .lgh-stage-pill.is-err { background: var(--lgh-danger-soft); color: var(--lgh-danger); }

    .lgh-task-pct {
      flex-shrink: 0;
      min-width: 34px;
      text-align: right;
      font: 650 var(--lgh-text-xs)/1 var(--lgh-font-mono);
      color: var(--lgh-ink);
      font-variant-numeric: tabular-nums;
    }
    .lgh-task-pct.is-done { color: var(--lgh-success); }
    .lgh-task-pct.is-err { color: var(--lgh-danger); }

    .lgh-progress-track {
      height: 4px;
      border-radius: var(--lgh-radius-pill);
      background: var(--lgh-surface-subtle);
      overflow: hidden;
    }
    .lgh-progress-fill {
      width: 100%;
      height: 100%;
      border-radius: inherit;
      background: var(--lgh-accent);
      transform-origin: left center;
      transform: scaleX(0);
      transition: transform 150ms linear, background-color var(--lgh-dur-base) ease;
    }
    .lgh-progress-fill.is-done { background: var(--lgh-success); }
    .lgh-progress-fill.is-warn { background: var(--lgh-warn); }
    .lgh-progress-fill.is-err { background: var(--lgh-danger); }

    .lgh-task-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      min-width: 0;
      width: 100%;
    }
    .lgh-task-meta {
      flex: 1;
      min-width: 0;
      font: 450 var(--lgh-text-xs)/1.3 var(--lgh-font-sans);
      color: var(--lgh-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .lgh-task-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .lgh-mini-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 26px;
      padding: 0 9px;
      border: 1px solid var(--lgh-border);
      border-radius: var(--lgh-radius-sm);
      background: var(--lgh-surface);
      color: var(--lgh-body);
      font: 600 var(--lgh-text-xs)/1 var(--lgh-font-sans);
      cursor: pointer;
      white-space: nowrap;
      transition: background-color var(--lgh-dur-fast) ease, border-color var(--lgh-dur-fast) ease, color var(--lgh-dur-fast) ease;
    }
    .lgh-mini-btn:active { transform: scale(0.96); }
    .lgh-mini-btn:focus-visible { outline: 2px solid var(--lgh-accent); outline-offset: 1px; }
    .lgh-mini-btn.is-accent {
      background: var(--lgh-cta-bg);
      border-color: transparent;
      color: var(--lgh-cta-fg);
    }
    @media (hover: hover) and (pointer: fine) {
      .lgh-mini-btn:hover { background: var(--lgh-surface-hover); border-color: var(--lgh-border-strong); color: var(--lgh-ink); }
      .lgh-mini-btn.is-accent:hover { background: var(--lgh-cta-hover); color: var(--lgh-cta-fg); }
    }

    .lgh-task-error {
      padding: 7px 9px;
      border-radius: var(--lgh-radius-md);
      border: 1px solid var(--lgh-danger-border);
      background: var(--lgh-danger-soft);
      color: var(--lgh-danger);
      font-size: var(--lgh-text-xs);
      line-height: 1.4;
      overflow-wrap: anywhere;
    }

    /* A-B Looper Popover */
    .lgh-loop-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .lgh-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font: 550 var(--lgh-text-xs)/1.2 var(--lgh-font-sans);
      color: var(--lgh-muted);
    }
    .lgh-input {
      height: 32px;
      padding: 0 9px;
      border-radius: var(--lgh-radius-md);
      border: 1px solid var(--lgh-border);
      background: var(--lgh-bg);
      color: var(--lgh-ink);
      font: 500 var(--lgh-text-sm)/1 var(--lgh-font-mono);
      font-variant-numeric: tabular-nums;
      width: 100%;
    }
    .lgh-loop-preview {
      font: 500 var(--lgh-text-xs)/1.3 var(--lgh-font-mono);
      color: var(--lgh-muted);
      font-variant-numeric: tabular-nums;
    }
    .lgh-loop-actions {
      display: flex;
      justify-content: flex-end;
      gap: 6px;
    }

    @media (max-width: 560px) {
      .lgh-btn-label { display: none; }
      .lgh-live-pill { max-width: 145px; }
      .lgh-dropdown { width: calc(100vw - 24px); }
    }

    @media (prefers-reduced-motion: reduce) {
      .lgh-cinema, .lgh-bar-wrap, .lgh-dropdown, .lgh-bar-toast, .lgh-restore-pill {
        transform: none !important;
        transition: opacity 120ms ease !important;
      }
      .lgh-btn, .lgh-live-pill, .lgh-dl-btn, .lgh-queue-btn, .lgh-mini-btn, .lgh-ghost-pill, .lgh-progress-fill, .lgh-bar-progress, .lgh-tabs-indicator, .lgh-tab {
        transition: none !important;
      }
    }
  `;

  function showBarToast(message, tone = "ok") {
    ensureMounted();
    toastCtrl?.show(message, tone);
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

    const targetW = Math.min(476, vw - 24);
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
    barRow.className = "lgh-bar lgh-surface";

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
    dlBtn.innerHTML = `${lucideIcon("download", 16, 2)}<span class="lgh-btn-label">Downloads</span><span class="lgh-badge" hidden>0</span>`;
    dlBtn.addEventListener("click", () => {
      openMenu = openMenu === "downloads" ? null : "downloads";
      renderUI();
    });

    const ccBtn = document.createElement("button");
    ccBtn.type = "button";
    ccBtn.className = "lgh-btn";
    ccBtn.dataset.tool = "subtitles";
    ccBtn.hidden = true;
    ccBtn.title = "Subtitles detected — click to toggle downloading with subtitles";
    ccBtn.setAttribute("aria-label", "Toggle download with subtitles");
    ccBtn.setAttribute("aria-pressed", "true");
    ccBtn.innerHTML = `${lucideIcon("subtitles", 16, 2)}<span class="lgh-cc-tag">CC</span>`;
    ccBtn.addEventListener("click", () => {
      const next = !settings.downloadSubtitles;
      settings = { ...settings, downloadSubtitles: next };
      subOverrides.clear();
      lastStreamsSignature = "";
      postToBridge("set-settings", { settings: { downloadSubtitles: next } });
      showBarToast(
        next
          ? "Subtitles ON — downloads will include captions."
          : "Subtitles OFF — downloading video only.",
        "ok"
      );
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
    shotBtn.innerHTML = lucideIcon("camera", 16, 1.9);
    shotBtn.addEventListener("click", () => {
      postToBridge("player-cmd", { action: "screenshot" });
    });

    leftGroup.append(dlBtn, ccBtn, livePill, shotBtn);

    const rightGroup = document.createElement("div");
    rightGroup.className = "lgh-group";

    const cinemaBtn = document.createElement("button");
    cinemaBtn.type = "button";
    cinemaBtn.className = "lgh-btn";
    cinemaBtn.dataset.tool = "cinema";
    cinemaBtn.title = "Cinema mode";
    cinemaBtn.setAttribute("aria-label", "Toggle Cinema mode");
    cinemaBtn.setAttribute("aria-pressed", "false");
    cinemaBtn.innerHTML = lucideIcon("moon", 16, 1.9);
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
    pipBtn.innerHTML = lucideIcon("pictureInPicture2", 16, 1.9);
    pipBtn.addEventListener("click", () => {
      postToBridge("player-cmd", { action: "pip" });
    });

    const loopBtn = document.createElement("button");
    loopBtn.type = "button";
    loopBtn.className = "lgh-btn";
    loopBtn.dataset.tool = "looper";
    loopBtn.title = "A-B Looper";
    loopBtn.setAttribute("aria-label", "Toggle A-B Looper");
    loopBtn.setAttribute("aria-expanded", "false");
    loopBtn.innerHTML = lucideIcon("repeat", 16, 1.9);
    loopBtn.addEventListener("click", () => {
      openMenu = openMenu === "looper" ? null : "looper";
      renderUI();
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "lgh-btn";
    closeBtn.title = "Minimize player bar";
    closeBtn.setAttribute("aria-label", "Minimize player bar");
    closeBtn.innerHTML = lucideIcon("x", 15, 2);
    closeBtn.addEventListener("click", () => {
      barDismissed = true;
      openMenu = null;
      cinemaActive = false;
      renderUI();
    });

    rightGroup.append(cinemaBtn, pipBtn, loopBtn, closeBtn);
    barRow.append(leftGroup, rightGroup, barProgress);

    dropdownEl = document.createElement("div");
    dropdownEl.className = "lgh-dropdown lgh-surface";
    dropdownEl.hidden = true;

    toastEl = document.createElement("div");
    toastEl.className = "lgh-bar-toast";
    toastEl.dataset.visible = "false";
    toastEl.dataset.tone = "ok";
    toastCtrl = createToastController(toastEl);

    barEl.append(barRow, dropdownEl, toastEl);

    restorePillEl = document.createElement("button");
    restorePillEl.type = "button";
    restorePillEl.className = "lgh-restore-pill lgh-surface";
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

    bindDismissablePopover({
      containerEl: barEl,
      isOpen: () => Boolean(openMenu),
      onClose: () => {
        openMenu = null;
        renderUI();
      },
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && cinemaActive) {
        cinemaActive = false;
        renderUI();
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

    const stagePill = document.createElement("span");
    stagePill.className = "lgh-stage-pill";

    const pctEl = document.createElement("span");
    pctEl.className = "lgh-task-pct";
    top.append(title, stagePill, pctEl);

    const track = document.createElement("div");
    track.className = "lgh-progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    const fill = document.createElement("div");
    fill.className = "lgh-progress-fill";
    track.appendChild(fill);

    const footer = document.createElement("div");
    footer.className = "lgh-task-footer";

    const metaEl = document.createElement("span");
    metaEl.className = "lgh-task-meta";

    const controls = document.createElement("div");
    controls.className = "lgh-task-controls";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "lgh-mini-btn";
    pauseBtn.hidden = true;

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "lgh-mini-btn is-accent";
    retryBtn.innerHTML = `${lucideIcon("rotateCcw", 12, 2.2)}<span>Retry</span>`;
    retryBtn.hidden = true;

    const actBtn = document.createElement("button");
    actBtn.type = "button";
    actBtn.className = "lgh-mini-btn";

    controls.append(pauseBtn, retryBtn, actBtn);
    footer.append(metaEl, controls);

    const reBadge = document.createElement("span");
    reBadge.className = "lgh-re-badge";
    reBadge.textContent = "RE";
    reBadge.style.cssText = "display:inline-flex;align-items:center;padding:1px 5px;margin-right:5px;border-radius:4px;border:1px solid var(--lgh-border-strong);background:var(--lgh-surface-subtle);color:var(--lgh-accent);font:700 10px/1.2 var(--lgh-font-mono);";
    reBadge.hidden = true;
    top.insertBefore(reBadge, title);

    const errEl = document.createElement("div");
    errEl.className = "lgh-task-error";
    errEl.setAttribute("role", "alert");
    errEl.hidden = true;

    card.append(top, track, footer, errEl);

    const ref = {
      card,
      title,
      reBadge,
      stagePill,
      pctEl,
      pauseBtn,
      retryBtn,
      actBtn,
      track,
      fill,
      metaEl,
      errEl,
      task: null,
      pauseMode: "",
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

  // Phase 4.5: Power-user hotkeys (Alt+G = grab best video, Alt+Shift+G = grab all / course ripper)
  window.addEventListener("keydown", (ev) => {
    if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
    if (String(ev.key || "").toLowerCase() !== "g") return;
    const tag = (ev.target?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || ev.target?.isContentEditable) return;
    const eligible = Array.from(streams.values()).filter((s) => s && !s.hasUnsupportedDrm);
    if (!eligible.length) return;
    ev.preventDefault();
    if (ev.shiftKey) {
      let count = 0;
      for (const s of eligible) {
        const chosen = selectedVariants.get(s.streamKey) || s.defaultVariantId || null;
        postToBridge("trigger-download", {
          streamKey: s.streamKey,
          variantId: chosen,
          includeAudio: true,
          queued: count > 0,
        });
        count++;
      }
      showBarToast(`Queued ${count} item${count === 1 ? "" : "s"} for download.`, "ok");
    } else {
      const best = eligible.find((s) => getStreamCategory(s) === "video") || eligible[0];
      const chosen = selectedVariants.get(best.streamKey) || best.defaultVariantId || null;
      postToBridge("trigger-download", {
        streamKey: best.streamKey,
        variantId: chosen,
        includeAudio: true,
        queued: false,
      });
      showBarToast("Download started (Alt+G).", "ok");
    }
  });

  function patchTaskCard(ref, task) {
    ref.task = task;
    const stats = metricsTracker.compute(task);
    const labelName = task.fileName || task.pageTitle || "video";
    if (ref.title.textContent !== labelName) {
      ref.title.textContent = labelName;
      ref.title.title = labelName;
    }

    const isDone = task.state === "completed";
    const isPaused = task.state === "paused";
    const isErr = task.state === "failed" || task.state === "cancelled";

    if (ref.stagePill.textContent !== stats.stageLabel) {
      ref.stagePill.textContent = stats.stageLabel;
    }
    ref.stagePill.classList.toggle("is-done", isDone);
    ref.stagePill.classList.toggle("is-warn", isPaused || task.state === "cancelled");
    ref.stagePill.classList.toggle("is-err", task.state === "failed");

    const isRe = task.engine === "re";
    if (ref.reBadge) ref.reBadge.hidden = !isRe;

    const pct = isRe && typeof task.progress === "number" ? task.progress : stats.pct;
    ref.pctEl.textContent = `${pct}%`;
    ref.pctEl.classList.toggle("is-done", isDone);
    ref.pctEl.classList.toggle("is-err", isErr);

    const canPause = !isRe && !task.finished && (task.state === "downloading" || task.state === "paused" || task.state === "preparing");
    ref.pauseBtn.hidden = !canPause;
    if (canPause) {
      const mode = isPaused ? "resume" : "pause";
      if (ref.pauseMode !== mode) {
        ref.pauseMode = mode;
        ref.pauseBtn.innerHTML = mode === "resume"
          ? `${lucideIcon("play", 11, 2.2)}<span>Resume</span>`
          : `${lucideIcon("pause", 11, 2.2)}<span>Pause</span>`;
      }
    }

    ref.retryBtn.hidden = !(isErr && !isRe && Boolean(task.streamKey));

    const actText = task.finished ? "Clear" : "Cancel";
    if (ref.actBtn.textContent !== actText) ref.actBtn.textContent = actText;

    ref.track.setAttribute("aria-valuenow", String(pct));
    ref.track.setAttribute("aria-label", `${labelName} download progress`);
    ref.fill.style.transform = `scaleX(${Math.max(0, Math.min(1, pct / 100))})`;
    ref.fill.classList.toggle("is-done", isDone);
    ref.fill.classList.toggle("is-warn", isPaused || task.state === "cancelled");
    ref.fill.classList.toggle("is-err", task.state === "failed");

    const metaParts = [isRe ? "" : stats.sizeStr];
    if (stats.totalSegs > 0 && !task.finished) metaParts.push(`${stats.doneSegs}/${stats.totalSegs} segs`);
    const speedDisplay = (isRe && task.speedText) ? task.speedText : stats.speedStr;
    const etaDisplay = (isRe && task.etaText) ? task.etaText : stats.etaStr;
    if (speedDisplay) metaParts.push(speedDisplay);
    if (etaDisplay) metaParts.push(`~${etaDisplay}`);
    const metaText = metaParts.filter(Boolean).join(" · ");
    ref.metaEl.textContent = metaText;
    ref.metaEl.title = metaText;

    const errMsg = (task.state === "failed" && task.error) ? String(task.error) : "";
    ref.errEl.hidden = !errMsg;
    if (errMsg) {
      const needsSetup = task.errorCode === "BINARY_NOT_FOUND" || task.errorCode === "BRIDGE_NOT_INSTALLED";
      const sig = `${errMsg}|${needsSetup ? 1 : 0}`;
      if (ref.errEl.dataset.sig !== sig) {
        ref.errEl.dataset.sig = sig;
        ref.errEl.replaceChildren(document.createTextNode(errMsg));
        if (needsSetup) {
          const setupLink = document.createElement("a");
          setupLink.href = globalThis.__LGH_BRIDGE_PROTO__?.BRIDGE_SETUP_URL || "https://github.com/poVvisal/Mega-Grab/blob/main/bridge/bin/README.md";
          setupLink.target = "_blank";
          setupLink.rel = "noopener noreferrer";
          setupLink.textContent = " Setup guide";
          setupLink.style.cssText = "color:var(--lgh-accent);text-decoration:underline;font-weight:600;margin-left:4px;";
          ref.errEl.appendChild(setupLink);
        }
      }
    }
    if (errMsg && ref.errEl.textContent !== errMsg) ref.errEl.textContent = errMsg;
  }

  function ensureDownloadsScaffold() {
    if (renderedMenu === "downloads" && tasksSectionEl && streamsListEl) return;
    renderedMenu = "downloads";
    lastStreamsSignature = "";
    taskCardRefs.clear();

    dropdownEl.className = "lgh-dropdown lgh-surface";
    dropdownEl.replaceChildren();

    const dropHead = document.createElement("div");
    dropHead.className = "lgh-dropdown-head";
    streamsHeadingEl = document.createElement("p");
    streamsHeadingEl.className = "lgh-sec-title";

    const closeDropBtn = document.createElement("button");
    closeDropBtn.type = "button";
    closeDropBtn.className = "lgh-icon-close";
    closeDropBtn.title = "Close downloads";
    closeDropBtn.setAttribute("aria-label", "Close downloads panel");
    closeDropBtn.innerHTML = lucideIcon("x", 15, 2);
    closeDropBtn.addEventListener("click", () => {
      openMenu = null;
      renderUI();
    });
    dropHead.append(streamsHeadingEl, closeDropBtn);

    tasksSectionEl = document.createElement("div");
    tasksSectionEl.className = "lgh-list-stack";
    const tasksHeadRow = document.createElement("div");
    tasksHeadRow.className = "lgh-sec-row";
    tasksHeadingEl = document.createElement("p");
    tasksHeadingEl.className = "lgh-sec-title";
    tasksHeadingEl.textContent = "Downloads";
    tasksBulkEl = document.createElement("div");
    tasksBulkEl.className = "lgh-sec-actions";
    tasksHeadRow.append(tasksHeadingEl, tasksBulkEl);

    tasksListEl = document.createElement("div");
    tasksListEl.className = "lgh-list-stack";
    tasksSectionEl.append(tasksHeadRow, tasksListEl);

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
    tasksHeadingEl.textContent = `Downloads (${taskList.length})`;

    const liveIds = new Set(taskList.map((t) => t.taskId));
    for (const [id, ref] of taskCardRefs.entries()) {
      if (!liveIds.has(id)) {
        ref.card.remove();
        taskCardRefs.delete(id);
      }
    }
    metricsTracker.prune(liveIds);

    tasksBulkEl.replaceChildren();
    if (taskList.length > 0) {
      const activeTasks = taskList.filter((t) => !t.finished);
      const runningTasks = activeTasks.filter((t) => t.state === "downloading" || t.state === "preparing" || t.state === "queued");
      const pausedTasks = activeTasks.filter((t) => t.state === "paused");
      const finishedCount = taskList.filter((t) => t.finished).length;

      if (activeTasks.length >= 2) {
        const bulkPauseBtn = document.createElement("button");
        bulkPauseBtn.type = "button";
        bulkPauseBtn.className = "lgh-ghost-pill";
        const shouldResumeAll = runningTasks.length === 0 && pausedTasks.length > 0;
        bulkPauseBtn.innerHTML = shouldResumeAll
          ? `${lucideIcon("play", 11, 2.2)}<span>Resume All</span>`
          : `${lucideIcon("pause", 11, 2.2)}<span>Pause All</span>`;
        bulkPauseBtn.addEventListener("click", () => {
          postToBridge(shouldResumeAll ? "resume-all" : "pause-all");
        });
        tasksBulkEl.appendChild(bulkPauseBtn);
      }

      if (finishedCount > 0) {
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "lgh-ghost-pill";
        clearBtn.innerHTML = `${lucideIcon("checkCheck", 12, 2)}<span>Clear Finished</span>`;
        clearBtn.addEventListener("click", () => {
          for (const [id, t] of Array.from(tasks.entries())) {
            if (t.finished) tasks.delete(id);
          }
          postToBridge("task-dismiss", { clearFinished: true });
          renderUI();
        });
        tasksBulkEl.appendChild(clearBtn);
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

    const counts = { video: 0, image: 0, audio: 0, file: 0 };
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

    streamsHeadingEl.textContent = sizeFiltered.length > 0
      ? `Media (${sizeFiltered.length})`
      : hiddenSmallCount > 0
        ? "Media (small items hidden)"
        : taskList.length > 0
          ? "Downloads"
          : "No media detected";

    const showToolbar = activeTypes.length >= 2 || hiddenSmallCount > 0;
    streamsToolbarEl.hidden = !showToolbar;
    streamsListEl.hidden = visibleStreams.length === 0;

    const sig = [
      activeCategoryFilter,
      showSmallMedia ? "1" : "0",
      settings.downloadSubtitles ? "1" : "0",
      hiddenSmallCount,
      ...visibleStreams.map((s) => `${s.streamKey}:${s.segmentCount || 0}:${(s.variants || []).length}:${s.estimatedBytes || 0}:${s.hasSeparateAudio ? 1 : 0}:${(s.subtitles || []).length}:${s.label || ""}`),
    ].join("|");
    if (sig === lastStreamsSignature) return;
    lastStreamsSignature = sig;

    streamsToolbarEl.replaceChildren();
    if (activeTypes.length >= 2) {
      const tabs = [
        { id: "all", label: `All (${sizeFiltered.length})` },
        ...(counts.video > 0 ? [{ id: "video", label: `Video (${counts.video})` }] : []),
        ...(counts.image > 0 ? [{ id: "image", label: `Images (${counts.image})` }] : []),
        ...(counts.audio > 0 ? [{ id: "audio", label: `Audio (${counts.audio})` }] : []),
        ...(counts.file > 0 ? [{ id: "file", label: `Files (${counts.file})` }] : []),
      ];
      streamsToolbarEl.appendChild(
        createSegmentedTabs({
          ariaLabel: "Filter media type",
          tabs,
          activeId: activeCategoryFilter,
          onChange: (id) => {
            activeCategoryFilter = id;
            lastStreamsSignature = "";
            renderDownloadsDropdown();
          },
        })
      );
    }

    if (hiddenSmallCount > 0) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = `lgh-ghost-pill${showSmallMedia ? " is-active" : ""}`;
      toggleBtn.textContent = showSmallMedia
        ? `Hide small (${hiddenSmallCount})`
        : `Show small (${hiddenSmallCount})`;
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
          { id: "image", title: "Images", items: visibleStreams.filter((s) => getStreamCategory(s) === "image") },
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

        const glyph = document.createElement("div");
        glyph.className = "lgh-glyph";
        glyph.innerHTML = lucideIcon(cat === "audio" ? "music" : cat === "image" ? "camera" : cat === "file" ? "fileText" : "film", 15, 2);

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
            s.durationText || "",
            est > 0 ? `~${formatBytes(est)}` : "",
            s.segmentCount > 0 ? `${s.segmentCount} segs` : "",
            s.isLive ? "LIVE" : "",
            s.hasAes128 ? "AES-128" : "",
            s.hasSeparateAudio ? "+Audio" : "",
          ].filter(Boolean).join(" · ") || (s.format || "Media");
          meta.title = meta.textContent;
        };

        const initialVariant = selectedVariants.get(s.streamKey) || s.defaultVariantId || null;
        updateStreamMeta(initialVariant);
        info.append(name, meta);

        let subCheckEl = null;
        let subSelectEl = null;
        const subs = !isCompact && Array.isArray(s.subtitles) ? s.subtitles : [];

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
          showBarToast(queued ? "Added to queue." : "Download started.", "ok");
        };

        let selectEl = null;
        const queueBtn = document.createElement("button");
        queueBtn.type = "button";
        queueBtn.className = "lgh-queue-btn";
        queueBtn.innerHTML = isCompact
          ? lucideIcon("listPlus", 14, 2)
          : `${lucideIcon("listPlus", 14, 2)}<span>Queue</span>`;
        queueBtn.title = "Add to download queue";
        queueBtn.setAttribute("aria-label", `Queue ${labelTxt}`);
        queueBtn.addEventListener("click", () => trigger(true));

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "lgh-dl-btn";
        if (s.hasUnsupportedDrm) {
          const drmTip = s.drmReason || "DRM-protected stream cannot be downloaded";
          const drmPill = document.createElement("span");
          drmPill.className = "lgh-badge";
          drmPill.textContent = "DRM";
          drmPill.title = drmTip;
          drmPill.style.cssText = "background:rgba(239,68,68,.18);color:#ef4444;border:1px solid rgba(239,68,68,.45);margin-left:6px;font-weight:700;";
          name.appendChild(drmPill);
          dlBtn.disabled = true;
          dlBtn.title = drmTip;
          queueBtn.disabled = true;
          queueBtn.title = drmTip;
        }
        dlBtn.innerHTML = `${lucideIcon("download", 14, 2.1)}<span>Download</span>`;
        dlBtn.addEventListener("click", () => trigger(false));

        if (isCompact) {
          const compactActions = document.createElement("div");
          compactActions.className = "lgh-stream-actions";
          compactActions.append(queueBtn, dlBtn);
          row.append(glyph, info, compactActions);
          streamsListEl.appendChild(row);
          continue;
        }

        const head = document.createElement("div");
        head.className = "lgh-stream-head";
        const badges = document.createElement("div");
        badges.className = "lgh-header-badges";

        let ccBadge = null;
        if (subs.length > 0) {
          ccBadge = document.createElement("span");
          ccBadge.className = "lgh-cc-badge";
          ccBadge.innerHTML = `${lucideIcon("subtitles", 12, 2.1)}<span>CC</span>`;
          ccBadge.title = `${subs.length} subtitle track${subs.length === 1 ? "" : "s"} detected`;
          badges.appendChild(ccBadge);
        }

        const badge = document.createElement("span");
        badge.className = "lgh-format-pill";
        badge.textContent = s.format || (s.kind === "hls" ? "HLS" : "MP4");
        badges.appendChild(badge);
        head.append(glyph, info, badges);
        row.appendChild(head);

        if (subs.length > 0) {
          const defaultSubOn = subOverrides.has(s.streamKey)
            ? subOverrides.get(s.streamKey)
            : settings.downloadSubtitles !== false;

          const subRow = document.createElement("div");
          subRow.className = "lgh-sub-row";

          const checkLabel = document.createElement("label");
          checkLabel.className = "lgh-sub-check";
          subCheckEl = document.createElement("input");
          subCheckEl.type = "checkbox";
          subCheckEl.checked = defaultSubOn;
          checkLabel.append(subCheckEl, document.createTextNode("With subs"));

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

          const syncSubState = () => {
            const on = Boolean(subCheckEl.checked);
            subSelectEl.disabled = !on;
            if (ccBadge) ccBadge.classList.toggle("is-off", !on);
            dlBtn.title = on ? "Download video + subtitles" : "Download video only (no subtitles)";
          };
          syncSubState();

          subCheckEl.addEventListener("change", () => {
            subOverrides.set(s.streamKey, subCheckEl.checked);
            syncSubState();
          });

          subRow.append(checkLabel, subSelectEl);
          row.appendChild(subRow);
        }

        const actions = document.createElement("div");
        actions.className = "lgh-stream-actions";
        if (s.kind === "hls" && Array.isArray(s.variants) && s.variants.length > 1) {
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
        actions.append(queueBtn, dlBtn);
        row.appendChild(actions);

        const bridgeProto = globalThis.__LGH_BRIDGE_PROTO__;
        const streamTargetUrl = s.url || s.masterUrl || "";
        if (bridgeProto && streamTargetUrl && /^https?:\/\//i.test(streamTargetUrl)) {
          const isBinaryMissing = bridgeStatus?.code === "BINARY_NOT_FOUND" || bridgeStatus?.binaryFound === false;
          const bRow = document.createElement("div");
          bRow.style.cssText = "display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--lgh-border);";

          const sendReBtn = document.createElement("button");
          sendReBtn.type = "button";
          sendReBtn.className = "lgh-ghost-pill";
          sendReBtn.innerHTML = `${lucideIcon("terminal", 11, 2)}<span>Send to RE</span>`;
          sendReBtn.disabled = isBinaryMissing;
          sendReBtn.title = isBinaryMissing
            ? "N_m3u8DL-RE binary not found. Place it in bridge/bin/ or set N_M3U8DL_RE_PATH."
            : "Dispatch stream to local N_m3u8DL-RE bridge";

          const keyBtn = document.createElement("button");
          keyBtn.type = "button";
          keyBtn.className = "lgh-ghost-pill";
          keyBtn.innerHTML = `${lucideIcon("key", 11, 2)}<span>Key</span>`;
          keyBtn.disabled = isBinaryMissing;
          keyBtn.title = "Optional user-supplied --key (in-memory only)";

          const copyBtn = document.createElement("button");
          copyBtn.type = "button";
          copyBtn.className = "lgh-ghost-pill";
          copyBtn.innerHTML = `${lucideIcon("copy", 11, 2)}<span>Copy CLI</span>`;
          copyBtn.title = "Copy redacted N_m3u8DL-RE command";

          const keyWrap = document.createElement("div");
          keyWrap.style.cssText = "display:flex;width:100%;margin-top:4px;";
          keyWrap.hidden = true;
          const keyInput = document.createElement("input");
          keyInput.type = "password";
          keyInput.autocomplete = "off";
          keyInput.spellcheck = false;
          keyInput.placeholder = "Optional KID:KEY or KEY (never saved)";
          keyInput.style.cssText = "flex:1 1 auto;min-width:0;height:24px;padding:0 8px;border:1px solid var(--lgh-border);border-radius:6px;background:var(--lgh-surface);color:var(--lgh-ink);font:500 11px/1 var(--lgh-font-mono);";
          keyWrap.appendChild(keyInput);

          keyBtn.addEventListener("click", () => {
            keyWrap.hidden = !keyWrap.hidden;
            if (!keyWrap.hidden) keyInput.focus();
          });

          const resolveReUrl = () => {
            const chosen = selectEl ? selectEl.value : (selectedVariants.get(s.streamKey) || s.defaultVariantId || null);
            if (chosen && Array.isArray(s.variants)) {
              const v = s.variants.find((item) => item.id === chosen);
              if (v?.url) return { url: v.url, variantId: chosen };
            }
            return { url: streamTargetUrl, variantId: chosen };
          };

          sendReBtn.addEventListener("click", () => {
            const { url, variantId } = resolveReUrl();
            const rawKey = keyInput.value.trim();
            keyInput.value = "";
            keyWrap.hidden = true;
            const wantSub = subCheckEl ? Boolean(subCheckEl.checked) : (settings.downloadSubtitles !== false);
            postToBridge("bridge-download", {
              streamKey: s.streamKey,
              variantId,
              url,
              keyMaterial: rawKey,
              downloadSubtitle: wantSub,
              customTitle: labelTxt,
            });
            showBarToast("Dispatched to N_m3u8DL-RE.", "ok");
          });

          copyBtn.addEventListener("click", async () => {
            try {
              const { url } = resolveReUrl();
              const headers = { ...(s.requestHeaders || {}) };
              if (!headers.Referer && !headers.referer && (s.pageUrl || location.href)) {
                headers.Referer = s.pageUrl || location.href;
              }
              const args = bridgeProto.buildN_m3u8DLArgs({
                url,
                headers,
                saveName: bridgeProto.toSafeSaveName(labelTxt, "mega-grab-video"),
                options: {
                  saveDir: settings.bridgeSaveDir || "~/Downloads/mega-grab/video",
                  remuxMp4: settings.remuxMp4 !== false,
                  downloadSubtitles: subCheckEl ? Boolean(subCheckEl.checked) : (settings.downloadSubtitles !== false),
                },
              }, { hasFfmpeg: true });
              const isWin = /Win/i.test(navigator.platform || navigator.userAgent || "");
              const cmd = bridgeProto.formatShellCommand("N_m3u8DL-RE", args, {
                shell: isWin ? "powershell" : "posix",
                redact: true,
              });
              await navigator.clipboard.writeText(cmd);
              showBarToast("Copied N_m3u8DL-RE command.", "ok");
            } catch (err) {
              showBarToast(err?.message || "Could not copy CLI command.", "error");
            }
          });

          bRow.append(sendReBtn, keyBtn, copyBtn);
          if (isBinaryMissing) {
            const setupLink = document.createElement("a");
            setupLink.href = bridgeProto.BRIDGE_SETUP_URL;
            setupLink.target = "_blank";
            setupLink.rel = "noopener noreferrer";
            setupLink.textContent = "Install binary";
            setupLink.style.cssText = "color:var(--lgh-accent);text-decoration:underline;font:600 11px/1 var(--lgh-font-sans);margin-left:4px;";
            bRow.appendChild(setupLink);
          }
          bRow.appendChild(keyWrap);
          row.appendChild(bRow);
        }

        streamsListEl.appendChild(row);
      }
    }
  }

  function renderLooperDropdown() {
    if (renderedMenu === "looper") return;
    renderedMenu = "looper";
    taskCardRefs.clear();

    dropdownEl.className = "lgh-dropdown lgh-surface is-right";
    dropdownEl.replaceChildren();

    const head = document.createElement("div");
    head.className = "lgh-dropdown-head";
    const h = document.createElement("p");
    h.className = "lgh-sec-title";
    h.textContent = "A-B Looper";

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "lgh-icon-close";
    closeBtn.title = "Close looper";
    closeBtn.setAttribute("aria-label", "Close A-B looper");
    closeBtn.innerHTML = lucideIcon("x", 15, 2);
    closeBtn.addEventListener("click", () => {
      openMenu = null;
      renderUI();
    });
    head.append(h, closeBtn);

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
    dropdownEl.append(head, grid, preview, errBox, actions);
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
      ico.innerHTML = lucideIcon("download", 15, 2);
      const lbl = document.createElement("span");
      if (activeTasks.length > 0) {
        const topStats = metricsTracker.compute(activeTasks[0]);
        lbl.textContent = `${topStats.pct}%`;
        lbl.style.fontFamily = "var(--lgh-font-mono)";
        lbl.style.fontVariantNumeric = "tabular-nums";
        lbl.style.color = "var(--lgh-accent)";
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
    const ccBtn = barEl.querySelector('[data-tool="subtitles"]');
    const badge = dlBtn.querySelector(".lgh-badge");
    const livePill = barEl.querySelector(".lgh-live-pill");
    const barProgress = barEl.querySelector(".lgh-bar-progress");

    badge.textContent = String(count);
    badge.hidden = count === 0;
    dlBtn.classList.toggle("is-active", openMenu === "downloads");
    dlBtn.setAttribute("aria-expanded", String(openMenu === "downloads"));

    const hasSubtitles = streams.some((s) => Array.isArray(s.subtitles) && s.subtitles.length > 0);
    if (ccBtn) {
      ccBtn.hidden = !hasSubtitles;
      const subOn = settings.downloadSubtitles !== false;
      ccBtn.classList.toggle("is-active", subOn);
      ccBtn.setAttribute("aria-pressed", String(subOn));
      ccBtn.title = subOn
        ? "Subtitles ON — click to download video only"
        : "Subtitles OFF — click to include subtitles";
    }

    if (activeTasks.length > 0) {
      const topTask = activeTasks[0];
      const stats = metricsTracker.compute(topTask);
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
      if (detail.settings && typeof detail.settings === "object") {
        settings = {
          prefetchEnabled: detail.settings.prefetchEnabled !== false,
          remuxMp4: detail.settings.remuxMp4 !== false,
          downloadSubtitles: detail.settings.downloadSubtitles !== false,
          bridgeSaveDir: typeof detail.settings.bridgeSaveDir === "string" ? detail.settings.bridgeSaveDir : "",
        };
      }
      if (detail.bridgeStatus && typeof detail.bridgeStatus === "object") {
        bridgeStatus = detail.bridgeStatus;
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

    if (type === "settings-changed") {
      if (detail.settings && typeof detail.settings === "object") {
        const prevSub = settings.downloadSubtitles !== false;
        settings = {
          prefetchEnabled: detail.settings.prefetchEnabled !== false,
          remuxMp4: detail.settings.remuxMp4 !== false,
          downloadSubtitles: detail.settings.downloadSubtitles !== false,
          bridgeSaveDir: typeof detail.settings.bridgeSaveDir === "string" ? detail.settings.bridgeSaveDir : "",
        };
        if (settings.downloadSubtitles !== prevSub) {
          subOverrides.clear();
          lastStreamsSignature = "";
        }
        renderUI();
      }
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

    if (type === "lgh:tasks-changed") {
      if (Array.isArray(detail.tasks)) {
        tasks.clear();
        for (const t of detail.tasks) {
          if (t?.taskId) {
            tasks.set(t.taskId, t);
            knownTaskIds.add(t.taskId);
          }
        }
        renderUI();
      }
      return;
    }

    if (type === "lgh:task-updated") {
      if (detail.task?.taskId) {
        const isBrandNew = !knownTaskIds.has(detail.task.taskId);
        knownTaskIds.add(detail.task.taskId);
        tasks.set(detail.task.taskId, detail.task);
        if (isBrandNew && !detail.task.finished && !barDismissed) {
          openMenu = "downloads";
        }
        renderUI();
      }
      return;
    }

    if (type === "lgh:bridge-status") {
      if (detail.status && typeof detail.status === "object") {
        bridgeStatus = detail.status;
        lastStreamsSignature = "";
        renderUI();
      }
      return;
    }

    if (type === "lgh:bridge-result") {
      if (detail.ok === false) {
        showBarToast(detail.error || "Bridge dispatch failed.", "error");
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
