/**
 * Mega Grab — Shared UI Core (Tokens, Official Lucide Icons, Helpers & WAI-ARIA Primitives)
 *
 * Single source of truth consumed by:
 * - src/popup.js (extension toolbar popup)
 * - src/ui.js (top-frame Shadow DOM player bar)
 * - src/telegram/* (Telegram WebK & WebA overlays)
 *
 * At build time, scripts/build.mjs injects the compiled :host CSS from
 * src/shared/tokens.css into SHADOW_TOKENS_CSS so Shadow DOM has zero-FOUC
 * synchronous tokens without duplicating values.
 */

(() => {
  "use strict";

  if (window.__LGH_UI__) return;

  const THEME_STORAGE_KEY = "lgh_theme";
  const LEGACY_TELEGRAM_THEME_KEY = "tmd_theme";
  const POPUP_THEME_CACHE_KEY = "lgh_popup_theme";
  const SPEED_EWMA_ALPHA = 0.28;
  const MIN_VIDEO_BYTES = 10 * 1024 * 1024;
  const MIN_AUDIO_BYTES = 4 * 1024 * 1024;

  // Populated at build time by scripts/build.mjs from src/shared/tokens.css
  const SHADOW_TOKENS_CSS = "__LGH_SHADOW_TOKENS_CSS__";

  const integerFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 0 });
  const decimalFormat = new Intl.NumberFormat("en", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const STATE_LABELS = {
    preparing: "Preparing",
    queued: "Queued",
    paused: "Paused",
    downloading: "Downloading",
    remuxing: "Remuxing",
    saving: "Saving",
    completed: "Saved",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  // Official Lucide icon paths (24x24 viewBox, MIT License — https://lucide.dev)
  const LUCIDE_ICONS = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    chevronLeft: '<path d="m15 18-6-6 6-6"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
    film: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    fileText: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
    listPlus: '<path d="M11 12H3"/><path d="M16 6H3"/><path d="M16 18H3"/><path d="M18 9v6"/><path d="M21 12h-6"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    pause: '<rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    rotateCcw: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    trash2: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    alertCircle: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    pictureInPicture2: '<path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4"/><rect width="10" height="7" x="12" y="13" rx="2"/>',
    repeat: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
    subtitles: '<rect width="18" height="14" x="3" y="5" rx="2"/><path d="M7 15h4M15 15h2M7 11h2M13 11h4"/>',
    checkCheck: '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/>',
    arrowUpRight: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    folderOpen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
    folderCheck: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/><path d="m9 13 2 2 4-4"/>',
    chevronsUpDown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
    chevronsDownUp: '<path d="m7 20 5-5 5 5"/><path d="m7 4 5 5 5-5"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    image: '<rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  };

  function lucideIcon(name, size = 16, strokeWidth = 2) {
    const inner = LUCIDE_ICONS[name] || "";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
  }

  function isValidTheme(v) {
    return v === "light" || v === "dark";
  }

  function getSystemTheme() {
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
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
    if (cat === "file" || cat === "image") return false;
    if (stream?.isSocial || stream?.isActivePost) return false;
    if (Number(stream?.durationSec) > 30) return false;
    const est = estimateStreamBytes(stream, stream.defaultVariantId || null);
    if (!est || est <= 0) return false;
    if (cat === "audio") return est < MIN_AUDIO_BYTES;
    return est < MIN_VIDEO_BYTES;
  }

  function pickDefaultSubtitleIndex(subtitles) {
    if (!Array.isArray(subtitles) || subtitles.length === 0) return -1;
    const engIdx = subtitles.findIndex((sub) => {
      const lang = String(sub?.lang || "").toLowerCase();
      const label = String(sub?.label || "").toLowerCase();
      return (
        lang === "en" ||
        lang.startsWith("en-") ||
        lang.startsWith("en_") ||
        lang === "eng" ||
        /\b(english|eng)\b/.test(label)
      );
    });
    return engIdx >= 0 ? engIdx : 0;
  }

  function sortStreamsByPriority(list) {
    const order = { video: 0, image: 1, audio: 2, file: 3 };
    return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
      const aAct = a?.isActivePost ? 1 : 0;
      const bAct = b?.isActivePost ? 1 : 0;
      if (aAct !== bAct) return bAct - aAct;
      const ca = order[getStreamCategory(a)] ?? 9;
      const cb = order[getStreamCategory(b)] ?? 9;
      if (ca !== cb) return ca - cb;
      if (ca === 0) {
        const aIsAdaptive = (a.kind === "hls" || a.kind === "dash") ? 1 : 0;
        const bIsAdaptive = (b.kind === "hls" || b.kind === "dash") ? 1 : 0;
        if (aIsAdaptive !== bIsAdaptive) return bIsAdaptive - aIsAdaptive;
        const aEst = estimateStreamBytes(a, a.defaultVariantId);
        const bEst = estimateStreamBytes(b, b.defaultVariantId);
        if (aEst !== bEst) return bEst - aEst;
        return (b.durationSec || 0) - (a.durationSec || 0);
      }
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });
  }

  function createTaskMetricsTracker() {
    const metrics = new Map();

    function compute(task) {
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
      if (task.state === "completed") pct = 100;
      else if (task.state === "remuxing") pct = 94;
      else if (task.state === "saving") pct = 98;
      else if (total > 0) pct = Math.min(99, Math.round((received / total) * 100));
      else if (totalSegs > 0) pct = Math.min(92, Math.round((doneSegs / totalSegs) * 92));

      const now = performance.now();
      let m = metrics.get(task.taskId);
      if (!m) {
        m = { lastBytes: received, lastAt: now, ewmaBps: 0 };
        metrics.set(task.taskId, m);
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
      const speedStr = !task.finished && task.state !== "paused" && bps >= 1024 ? `${formatBytes(bps)}/s` : "";
      let etaStr = "";
      if (!task.finished && task.state !== "paused" && bps >= 1024 && estTotal > received) {
        etaStr = formatEta((estTotal - received) / bps);
      }

      const stageLabel = STATE_LABELS[task.state] || task.state || "Working";
      return { pct, received, doneSegs, totalSegs, speedStr, etaStr, sizeStr, stageLabel };
    }

    function deleteId(taskId) {
      metrics.delete(taskId);
    }

    function prune(liveIds) {
      for (const id of metrics.keys()) {
        if (!liveIds.has(id)) metrics.delete(id);
      }
    }

    return { compute, delete: deleteId, prune };
  }

  /**
   * Accessible WAI-ARIA Switch primitive (`role="switch"`).
   */
  function createSwitch({ id, label, description = "", checked = false, onChange }) {
    const row = document.createElement("div");
    row.className = "lgh-switch-row";

    const copy = document.createElement("div");
    copy.className = "lgh-switch-copy";

    const titleEl = document.createElement("label");
    titleEl.className = "lgh-switch-title";
    titleEl.htmlFor = id;
    titleEl.textContent = label;
    copy.appendChild(titleEl);

    if (description) {
      const descEl = document.createElement("span");
      descEl.className = "lgh-switch-desc";
      descEl.id = `${id}-desc`;
      descEl.textContent = description;
      copy.appendChild(descEl);
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = id;
    btn.className = "lgh-switch";
    btn.setAttribute("role", "switch");
    btn.setAttribute("aria-checked", String(Boolean(checked)));
    if (description) btn.setAttribute("aria-describedby", `${id}-desc`);

    const thumb = document.createElement("span");
    thumb.className = "lgh-switch-thumb";
    btn.appendChild(thumb);

    const setChecked = (val, emit = false) => {
      const next = Boolean(val);
      btn.setAttribute("aria-checked", String(next));
      if (emit && typeof onChange === "function") onChange(next);
    };

    btn.addEventListener("click", () => {
      const cur = btn.getAttribute("aria-checked") === "true";
      setChecked(!cur, true);
    });

    row.append(copy, btn);
    return {
      el: row,
      control: btn,
      getChecked: () => btn.getAttribute("aria-checked") === "true",
      setChecked: (v) => setChecked(v, false),
    };
  }

  const lastTabIndicatorState = new Map();

  function prefersReducedMotion() {
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  }

  /**
   * Contextual icon swap (Principle 7: scale 0.25 -> 1, opacity 0 -> 1, blur 4px -> 0px,
   * cubic-bezier(0.2, 0, 0, 1), bounce 0). Respects prefers-reduced-motion.
   */
  function animateIconSwap(container, svgMarkup, { animate = true } = {}) {
    if (!container) return;
    container.innerHTML = svgMarkup;
    if (!animate || prefersReducedMotion()) return;
    const svg = container.firstElementChild;
    if (!svg || typeof svg.animate !== "function") return;
    try {
      svg.animate(
        [
          { opacity: 0, transform: "scale(0.25)", filter: "blur(4px)" },
          { opacity: 1, transform: "scale(1)", filter: "blur(0px)" },
        ],
        { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" }
      );
    } catch {
      // Ignore WAAPI errors in restricted contexts
    }
  }

  /**
   * Accessible WAI-ARIA Segmented Tabs primitive (`role="tablist"` + roving tabindex + arrow keys)
   * with a sliding background pill indicator that persists position across re-renders.
   */
  function createSegmentedTabs({ ariaLabel = "Filter", tabs = [], activeId, onChange, className = "lgh-tabs", tabClassName = "lgh-tab" }) {
    const list = document.createElement("div");
    list.className = className;
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", ariaLabel);

    const indicator = document.createElement("span");
    indicator.className = "lgh-tabs-indicator";
    indicator.setAttribute("aria-hidden", "true");
    list.appendChild(indicator);

    const buttons = [];
    for (const tab of tabs) {
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = tab.id === activeId;
      btn.className = `${tabClassName}${isSelected ? " is-active" : ""}`;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      btn.dataset.tabId = tab.id;
      btn.textContent = tab.label;

      btn.addEventListener("click", () => {
        if (typeof onChange === "function") onChange(tab.id);
      });

      btn.addEventListener("keydown", (e) => {
        const idx = buttons.indexOf(btn);
        if (idx < 0) return;
        let nextIdx = -1;
        if (e.key === "ArrowRight") nextIdx = (idx + 1) % buttons.length;
        else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + buttons.length) % buttons.length;
        else if (e.key === "Home") nextIdx = 0;
        else if (e.key === "End") nextIdx = buttons.length - 1;
        if (nextIdx >= 0) {
          e.preventDefault();
          const target = buttons[nextIdx];
          target.focus();
          if (typeof onChange === "function") onChange(target.dataset.tabId);
        }
      });

      buttons.push(btn);
      list.appendChild(btn);
    }

    const syncIndicator = () => {
      const activeBtn = buttons.find((b) => b.classList.contains("is-active")) || buttons[0];
      if (!activeBtn) return;
      const nextLeft = activeBtn.offsetLeft;
      const nextWidth = activeBtn.offsetWidth;
      if (!nextWidth) return;

      const prev = lastTabIndicatorState.get(ariaLabel);
      const shouldSlide =
        prev &&
        prev.tabId !== activeBtn.dataset.tabId &&
        !prefersReducedMotion();

      if (shouldSlide) {
        indicator.style.transition = "none";
        indicator.style.width = `${prev.width}px`;
        indicator.style.transform = `translateX(${prev.left}px)`;
        // Force style flush so the browser interpolates from previous tab to active tab
        void indicator.offsetWidth;
        indicator.style.transition = "";
      } else {
        indicator.style.transition = "none";
      }

      indicator.style.width = `${nextWidth}px`;
      indicator.style.transform = `translateX(${nextLeft}px)`;
      indicator.dataset.ready = "true";

      lastTabIndicatorState.set(ariaLabel, {
        tabId: activeBtn.dataset.tabId,
        left: nextLeft,
        width: nextWidth,
      });

      if (!shouldSlide) {
        requestAnimationFrame(() => {
          indicator.style.transition = "";
        });
      }
    };

    requestAnimationFrame(syncIndicator);
    list.syncIndicator = syncIndicator;
    return list;
  }

  /**
   * Accessible interruptible Toast controller (`role="status"` / `role="alert"`).
   */
  function createToastController(el, { durationMs = 3200, iconClass = "lgh-toast-icon" } = {}) {
    let timer = null;

    function hide() {
      clearTimeout(timer);
      timer = null;
      if (el) el.dataset.visible = "false";
    }

    function show(message, tone = "ok") {
      if (!el) return;
      el.replaceChildren();
      const iconWrap = document.createElement("span");
      iconWrap.className = iconClass;
      iconWrap.innerHTML = tone === "error" ? lucideIcon("alertCircle", 15, 2) : lucideIcon("check", 15, 2.2);
      const msgSpan = document.createElement("span");
      msgSpan.textContent = message;
      el.append(iconWrap, msgSpan);
      el.dataset.tone = tone;
      el.setAttribute("role", tone === "error" ? "alert" : "status");
      el.title = "Click to dismiss";
      el.onclick = hide;
      el.dataset.visible = "true";
      clearTimeout(timer);
      timer = setTimeout(hide, durationMs);
    }

    return { show, hide };
  }

  /**
   * Shadow-DOM-safe dismissable popover/dropdown listener (outside click + Escape).
   */
  function bindDismissablePopover({ containerEl, isOpen, onClose }) {
    const onPointerDown = (e) => {
      if (!isOpen() || !containerEl || containerEl.hidden) return;
      const path = typeof e.composedPath === "function" ? e.composedPath() : [];
      if (!path.includes(containerEl)) onClose();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape" && isOpen()) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }

  window.__LGH_UI__ = {
    THEME_STORAGE_KEY,
    LEGACY_TELEGRAM_THEME_KEY,
    POPUP_THEME_CACHE_KEY,
    MIN_VIDEO_BYTES,
    MIN_AUDIO_BYTES,
    STATE_LABELS,
    SHADOW_TOKENS_CSS,
    lucideIcon,
    isValidTheme,
    getSystemTheme,
    formatBytes,
    formatEta,
    formatClock,
    estimateStreamBytes,
    getStreamCategory,
    isBelowMinSize,
    pickDefaultSubtitleIndex,
    sortStreamsByPriority,
    createTaskMetricsTracker,
    createSwitch,
    createSegmentedTabs,
    createToastController,
    animateIconSwap,
    prefersReducedMotion,
    bindDismissablePopover,
  };
})();
