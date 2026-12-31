(() => {
  "use strict";

  const LOCAL_THEME_KEY = "lgh_popup_theme";
  const STORAGE_THEME_KEY = "lgh_theme";
  const LOCAL_VARIANTS_KEY = "lgh_selected_variants";
  const SPEED_EWMA_ALPHA = 0.28;
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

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

  // Inline SVG icons
  const ICON_SUN = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`;
  const ICON_MOON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;
  const ICON_GEAR = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
  const ICON_BACK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>`;
  const ICON_POWER = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/><line x1="12" y1="2" x2="12" y2="12"/></svg>`;
  const ICON_FILM = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/></svg>`;
  const ICON_AUDIO = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
  const ICON_FILE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
  const MIN_VIDEO_BYTES = 10 * 1024 * 1024;
  const MIN_AUDIO_BYTES = 4 * 1024 * 1024;
  const ICON_DL = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
  const ICON_QUEUE = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const ICON_PAUSE = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`;
  const ICON_PLAY = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>`;
  const ICON_RETRY = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>`;
  const ICON_TRASH = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`;
  const ICON_CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
  const ICON_ALERT = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;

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

  function estimateStreamBytes(stream, variantId) {
    if (!stream) return 0;
    const v = (stream.variants || []).find((x) => x.id === variantId) || stream.variants?.[0];
    if (v?.estimatedBytes > 0) return v.estimatedBytes;
    if (stream.estimatedBytes > 0) return stream.estimatedBytes;
    if (!stream.durationSec || stream.durationSec <= 0) return 0;
    if (!v?.bandwidth || v.bandwidth <= 0) return 0;
    return Math.round((v.bandwidth * stream.durationSec) / 8);
  }

  function loadSavedVariants() {
    try {
      const raw = localStorage.getItem(LOCAL_VARIANTS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveSelectedVariant(streamKey, variantId) {
    if (!streamKey || !variantId) return;
    try {
      const map = loadSavedVariants();
      map[streamKey] = variantId;
      const keys = Object.keys(map);
      if (keys.length > 50) delete map[keys[0]];
      localStorage.setItem(LOCAL_VARIANTS_KEY, JSON.stringify(map));
    } catch {}
  }

  const isValidTheme = (t) => t === "light" || t === "dark";

  const setTheme = (t) => {
    const resolved = isValidTheme(t) ? t : "light";
    root.dataset.theme = resolved;
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      const next = resolved === "dark" ? "light" : "dark";
      btn.innerHTML = resolved === "dark" ? ICON_SUN : ICON_MOON;
      btn.title = `Switch to ${next} mode`;
      btn.setAttribute("aria-label", `Switch to ${next} mode`);
      btn.setAttribute("aria-pressed", String(resolved === "dark"));
    }
  };

  let savedTheme = null;
  try { savedTheme = localStorage.getItem(LOCAL_THEME_KEY); } catch {}
  const initialTheme = isValidTheme(savedTheme)
    ? savedTheme
    : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  root.dataset.theme = initialTheme;

  const persistTheme = (theme) => {
    try { localStorage.setItem(LOCAL_THEME_KEY, theme); } catch {}
    try { api?.storage?.local?.set({ [STORAGE_THEME_KEY]: theme, tmd_theme: theme })?.catch?.(() => {}); } catch {}
  };

  let popupState = {
    tabId: -1,
    tabUrl: "",
    supported: false,
    baseDomain: "",
    enabled: false,
    allowedDomains: [],
    settings: { prefetchEnabled: true, remuxMp4: true },
    streams: [],
    tasks: [],
  };

  let settingsViewOpen = false;
  let activeCategoryFilter = "all"; // "all" | "video" | "audio" | "file"
  let showSmallMedia = false;
  let toastTimer = null;
  let lastStreamsSignature = "";
  const taskMetrics = new Map();
  const taskCardRefs = new Map();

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
    if (!est || est <= 0) return false; // Keep HLS/streams with unknown size
    if (cat === "audio") return est < MIN_AUDIO_BYTES;
    return est < MIN_VIDEO_BYTES;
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

  function showToast(message, tone = "ok") {
    const toast = document.getElementById("popup-toast");
    if (!toast) return;
    toast.replaceChildren();
    const iconWrap = document.createElement("span");
    iconWrap.className = "toast-icon";
    iconWrap.innerHTML = tone === "error" ? ICON_ALERT : ICON_CHECK;
    const msgSpan = document.createElement("span");
    msgSpan.textContent = message;
    toast.append(iconWrap, msgSpan);
    toast.dataset.tone = tone;
    toast.setAttribute("role", tone === "error" ? "alert" : "status");
    toast.title = "Click to dismiss";
    toast.onclick = () => {
      clearTimeout(toastTimer);
      toast.dataset.visible = "false";
    };
    toast.dataset.visible = "true";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.dataset.visible = "false";
    }, 3400);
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
    if (task.state === "completed") pct = 100;
    else if (task.state === "remuxing") pct = 94;
    else if (task.state === "saving") pct = 98;
    else if (total > 0) pct = Math.min(99, Math.round((received / total) * 100));
    else if (totalSegs > 0) pct = Math.min(92, Math.round((doneSegs / totalSegs) * 92));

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

    return { pct, doneSegs, totalSegs, speedStr, etaStr, sizeStr, stageIdx };
  }

  function createTaskCard(taskId) {
    const card = document.createElement("div");
    card.className = "card glass-surface";
    card.dataset.taskId = taskId;

    const head = document.createElement("div");
    head.className = "task-head";

    const title = document.createElement("span");
    title.className = "card-title";

    const pctEl = document.createElement("span");
    pctEl.className = "task-pct";
    head.append(title, pctEl);

    const track = document.createElement("div");
    track.className = "progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    const fill = document.createElement("div");
    fill.className = "progress-fill";
    track.appendChild(fill);

    const stepper = document.createElement("div");
    stepper.className = "stepper";
    const stepEls = ["Fetch", "Remux", "Save"].map((label) => {
      const step = document.createElement("div");
      step.className = "step";
      const dot = document.createElement("span");
      dot.className = "step-dot";
      step.append(dot, document.createTextNode(label));
      stepper.appendChild(step);
      return step;
    });

    const footer = document.createElement("div");
    footer.className = "task-footer";

    const metrics = document.createElement("div");
    metrics.className = "task-metrics";
    const leftTxt = document.createElement("span");
    const rightTxt = document.createElement("span");
    metrics.append(leftTxt, rightTxt);

    const controls = document.createElement("div");
    controls.className = "task-controls";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "mini-icon-btn";
    pauseBtn.hidden = true;

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mini-icon-btn is-accent";
    retryBtn.innerHTML = `${ICON_RETRY}<span>Retry</span>`;
    retryBtn.hidden = true;

    const primaryActBtn = document.createElement("button");
    primaryActBtn.type = "button";
    primaryActBtn.className = "mini-icon-btn";

    controls.append(pauseBtn, retryBtn, primaryActBtn);
    footer.append(metrics, controls);

    const errEl = document.createElement("div");
    errEl.className = "task-error";
    errEl.setAttribute("role", "alert");
    errEl.hidden = true;

    card.append(head, track, stepper, footer, errEl);

    const ref = {
      card,
      title,
      pctEl,
      pauseBtn,
      retryBtn,
      primaryActBtn,
      stepEls,
      track,
      fill,
      leftTxt,
      rightTxt,
      errEl,
      task: null,
      pauseMode: "",
    };

    pauseBtn.addEventListener("click", () => {
      const cur = ref.task;
      if (!cur) return;
      const isPaused = cur.state === "paused";
      api.runtime.sendMessage({
        type: isPaused ? "lgh:resume-download" : "lgh:pause-download",
        tabId: popupState.tabId,
        taskId: cur.taskId,
      });
    });

    retryBtn.addEventListener("click", async () => {
      const cur = ref.task;
      if (!cur || !cur.streamKey) return;
      popupState.tasks = popupState.tasks.filter((t) => t.taskId !== cur.taskId);
      await api.runtime.sendMessage({
        type: "lgh:task-dismiss",
        tabId: popupState.tabId,
        taskId: cur.taskId,
      }).catch(() => {});
      const savedVariants = loadSavedVariants();
      const variantId = cur.variantId || savedVariants[cur.streamKey] || null;
      const res = await api.runtime.sendMessage({
        type: "lgh:trigger-download",
        tabId: popupState.tabId,
        streamKey: cur.streamKey,
        variantId,
        includeAudio: true,
        queued: false,
      }).catch(() => null);
      renderTasks();
      renderStreams();
      if (res?.ok === false) {
        showToast(res.error || "Could not restart download.", "error");
      } else {
        showToast("Download restarted.", "ok");
      }
    });

    primaryActBtn.addEventListener("click", async () => {
      const cur = ref.task;
      if (!cur) return;
      if (cur.finished) {
        popupState.tasks = popupState.tasks.filter((t) => t.taskId !== cur.taskId);
        await api.runtime.sendMessage({
          type: "lgh:task-dismiss",
          tabId: popupState.tabId,
          taskId: cur.taskId,
        }).catch(() => {});
        renderTasks();
        renderStreams();
      } else {
        api.runtime.sendMessage({
          type: "lgh:cancel-download",
          tabId: popupState.tabId,
          taskId: cur.taskId,
        });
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
      const mode = task.state === "paused" ? "resume" : "pause";
      if (ref.pauseMode !== mode) {
        ref.pauseMode = mode;
        ref.pauseBtn.innerHTML = mode === "resume" ? `${ICON_PLAY}<span>Resume</span>` : `${ICON_PAUSE}<span>Pause</span>`;
      }
    }

    const canRetry = isErr && Boolean(task.streamKey);
    ref.retryBtn.hidden = !canRetry;

    const actText = task.finished ? "Clear" : "Cancel";
    if (ref.primaryActBtn.textContent !== actText) {
      ref.primaryActBtn.textContent = actText;
    }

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
    if (errMsg && ref.errEl.textContent !== errMsg) {
      ref.errEl.textContent = errMsg;
    }
  }

  function renderTasks() {
    const section = document.getElementById("tasks-section");
    const heading = document.getElementById("tasks-heading");
    const list = document.getElementById("tasks-list");

    const taskList = (popupState.tasks || []).slice().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    section.hidden = taskList.length === 0;

    const liveIds = new Set(taskList.map((t) => t.taskId));
    for (const [id, ref] of taskCardRefs.entries()) {
      if (!liveIds.has(id)) {
        ref.card.remove();
        taskCardRefs.delete(id);
        taskMetrics.delete(id);
      }
    }

    if (taskList.length === 0) return;

    heading.textContent = `Downloads (${taskList.length})`;

    taskList.forEach((task, idx) => {
      let ref = taskCardRefs.get(task.taskId);
      if (!ref) {
        ref = createTaskCard(task.taskId);
        taskCardRefs.set(task.taskId, ref);
      }
      patchTaskCard(ref, task);

      const currentAtIdx = list.children[idx];
      if (currentAtIdx !== ref.card) {
        list.insertBefore(ref.card, currentAtIdx || null);
      }
    });
  }

  function renderStreams(force = false) {
    const section = document.getElementById("streams-section");
    const heading = document.getElementById("streams-heading");
    const empty = document.getElementById("streams-empty");
    const list = document.getElementById("streams-list");

    section.hidden = !popupState.enabled;
    if (!popupState.enabled) {
      lastStreamsSignature = "";
      return;
    }

    const claimedKeys = new Set();
    const claimedIds = new Set();
    for (const t of popupState.tasks || []) {
      if (t.state === "cancelled" || t.state === "failed") continue;
      if (t.streamKey) claimedKeys.add(t.streamKey);
      if (t.streamId) claimedIds.add(t.streamId);
    }
    const unclaimed = sortStreamsByPriority(
      (popupState.streams || []).filter(
        (s) => !claimedKeys.has(s.streamKey) && !claimedIds.has(s.streamId)
      )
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

    const streams = activeCategoryFilter === "all"
      ? sizeFiltered
      : sizeFiltered.filter((s) => getStreamCategory(s) === activeCategoryFilter);

    heading.textContent = sizeFiltered.length > 0 ? `Detected Media (${sizeFiltered.length})` : "Detected Media";
    empty.hidden = sizeFiltered.length > 0 || hiddenSmallCount > 0 || (popupState.tasks || []).length > 0;
    list.hidden = streams.length === 0 && hiddenSmallCount === 0;

    let toolbar = document.getElementById("streams-toolbar");
    if (!toolbar) {
      toolbar = document.createElement("div");
      toolbar.id = "streams-toolbar";
      toolbar.className = "media-toolbar";
      section.insertBefore(toolbar, list);
    }

    const showToolbar = activeTypes.length >= 2 || hiddenSmallCount > 0;
    toolbar.hidden = !showToolbar;

    const sig = [
      activeCategoryFilter,
      showSmallMedia ? "1" : "0",
      hiddenSmallCount,
      ...streams.map((s) => `${s.streamKey}:${s.segmentCount || 0}:${(s.variants || []).length}:${s.estimatedBytes || 0}:${s.hasSeparateAudio ? 1 : 0}:${(s.subtitles || []).length}:${s.label || ""}`),
    ].join("|");
    if (!force && sig === lastStreamsSignature) return;
    lastStreamsSignature = sig;

    toolbar.replaceChildren();
    if (activeTypes.length >= 2) {
      const pills = document.createElement("div");
      pills.className = "filter-pills";
      const tabDefs = [
        { id: "all", label: `All (${sizeFiltered.length})` },
        ...(counts.video > 0 ? [{ id: "video", label: `Video (${counts.video})` }] : []),
        ...(counts.audio > 0 ? [{ id: "audio", label: `Audio (${counts.audio})` }] : []),
        ...(counts.file > 0 ? [{ id: "file", label: `Files (${counts.file})` }] : []),
      ];
      for (const tab of tabDefs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `filter-pill${activeCategoryFilter === tab.id ? " is-active" : ""}`;
        btn.textContent = tab.label;
        btn.addEventListener("click", () => {
          activeCategoryFilter = tab.id;
          renderStreams(true);
        });
        pills.appendChild(btn);
      }
      toolbar.appendChild(pills);
    }

    if (hiddenSmallCount > 0) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = `small-toggle-btn${showSmallMedia ? " is-active" : ""}`;
      toggleBtn.textContent = showSmallMedia
        ? `Hide <10 MB (${hiddenSmallCount})`
        : `Show hidden (${hiddenSmallCount})`;
      toggleBtn.title = "Toggle videos under 10 MB and audio under 4 MB";
      toggleBtn.addEventListener("click", () => {
        showSmallMedia = !showSmallMedia;
        renderStreams(true);
      });
      toolbar.appendChild(toggleBtn);
    }

    list.replaceChildren();
    const savedVariants = loadSavedVariants();

    const groups = activeCategoryFilter === "all"
      ? [
          { id: "video", title: "Videos", items: streams.filter((s) => getStreamCategory(s) === "video") },
          { id: "audio", title: "Audio", items: streams.filter((s) => getStreamCategory(s) === "audio") },
          { id: "file", title: "Files", items: streams.filter((s) => getStreamCategory(s) === "file") },
        ].filter((g) => g.items.length > 0)
      : [{ id: activeCategoryFilter, title: "", items: streams }];

    const showGroupLabels = activeCategoryFilter === "all" && groups.length > 1;

    for (const group of groups) {
      if (showGroupLabels && group.title) {
        const gLabel = document.createElement("div");
        gLabel.className = "media-group-label";
        gLabel.textContent = `${group.title} (${group.items.length})`;
        list.appendChild(gLabel);
      }

      for (const s of group.items) {
        const cat = getStreamCategory(s);
        const isCompact = cat !== "video";

        const card = document.createElement("div");
        card.className = `card glass-surface${isCompact ? " is-compact" : ""}`;

        const glyph = document.createElement("div");
        glyph.className = "media-glyph";
        glyph.innerHTML = cat === "audio" ? ICON_AUDIO : cat === "file" ? ICON_FILE : ICON_FILM;

        const copy = document.createElement("div");
        copy.className = "stream-copy";

        const name = document.createElement("span");
        name.className = "card-title";
        const primaryTitle = (s.mediaTitle && s.mediaTitle.trim()) || s.label || s.format || "Stream";
        name.textContent = primaryTitle;
        name.title = primaryTitle;

        const meta = document.createElement("span");
        meta.className = "card-meta";
        const initialVariant = savedVariants[s.streamKey] || s.defaultVariantId || null;

        const updateMeta = (variantId) => {
          const est = estimateStreamBytes(s, variantId);
          const hostHint = s.frameId > 0 && s.frameHost ? s.frameHost : "";
          const metaText = [
            s.durationText || "",
            est > 0 ? `~${formatBytes(est)}` : "",
            s.segmentCount > 0 ? `${s.segmentCount} segs` : "",
            s.hasSeparateAudio ? "+Audio" : "",
            hostHint,
          ].filter(Boolean).join(" · ");
          meta.textContent = metaText || (s.kind === "hls" ? "HLS stream" : cat === "file" ? "File" : cat === "audio" ? "Audio" : "Direct video");
          meta.title = meta.textContent;
        };
        updateMeta(initialVariant);
        copy.append(name, meta);

        let selectEl = null;
        let subCheckEl = null;
        let subSelectEl = null;
        const subs = Array.isArray(s.subtitles) ? s.subtitles : [];

        const startTask = async (queued) => {
          const chosenVariant = selectEl ? selectEl.value : (savedVariants[s.streamKey] || s.defaultVariantId || null);
          if (chosenVariant) saveSelectedVariant(s.streamKey, chosenVariant);

          const wantSub = Boolean(subCheckEl?.checked && subs.length > 0);
          const chosenSub = wantSub ? (subs[parseInt(subSelectEl?.value || "0", 10)] || subs[0]) : null;

          const res = await api.runtime.sendMessage({
            type: "lgh:trigger-download",
            tabId: popupState.tabId,
            streamKey: s.streamKey,
            variantId: chosenVariant,
            includeAudio: true,
            downloadSubtitle: Boolean(chosenSub),
            subtitleUrl: chosenSub?.url || null,
            subtitleLang: chosenSub?.lang || "",
            subtitleExt: chosenSub?.ext || "vtt",
            customTitle: primaryTitle,
            queued,
          }).catch(() => null);
          if (res?.ok === false) {
            showToast(res.error || "Download failed to start.", "error");
          } else {
            showToast(
              queued
                ? "Added to queue — track progress here or in the player bar."
                : "Download started — track progress here or in the player bar.",
              "ok"
            );
          }
        };

        const queueBtn = document.createElement("button");
        queueBtn.type = "button";
        queueBtn.className = "action-btn is-ghost";
        queueBtn.innerHTML = isCompact ? ICON_QUEUE : `${ICON_QUEUE}<span>Queue</span>`;
        queueBtn.title = "Add to sequential download queue";
        queueBtn.setAttribute("aria-label", `Queue ${primaryTitle}`);
        queueBtn.addEventListener("click", () => startTask(true));

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "action-btn is-primary";
        dlBtn.innerHTML = isCompact ? `${ICON_DL}<span>Get</span>` : `${ICON_DL}<span>Download</span>`;
        dlBtn.addEventListener("click", () => startTask(false));

        if (isCompact) {
          const compactActions = document.createElement("div");
          compactActions.className = "compact-actions";
          compactActions.append(queueBtn, dlBtn);
          card.append(glyph, copy, compactActions);
          list.appendChild(card);
          continue;
        }

        const header = document.createElement("div");
        header.className = "stream-header";
        const badge = document.createElement("span");
        badge.className = "format-pill";
        badge.textContent = s.format || (s.kind === "hls" ? "HLS" : "MP4");
        header.append(glyph, copy, badge);
        card.appendChild(header);

        // Inline Subtitle checkbox (checked by default) + language selector (defaults to English)
        if (subs.length > 0) {
          const subRow = document.createElement("div");
          subRow.className = "sub-row";

          const checkLabel = document.createElement("label");
          checkLabel.className = "sub-check-label";
          subCheckEl = document.createElement("input");
          subCheckEl.type = "checkbox";
          subCheckEl.checked = true;
          checkLabel.append(subCheckEl, document.createTextNode("Subs"));

          subSelectEl = document.createElement("select");
          subSelectEl.className = "sub-select";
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
          card.appendChild(subRow);
        }

        const actions = document.createElement("div");
        actions.className = "card-actions";
        if (s.kind === "hls" && Array.isArray(s.variants) && s.variants.length > 1) {
          selectEl = document.createElement("select");
          selectEl.className = "stream-select";
          selectEl.setAttribute("aria-label", `Select quality for ${primaryTitle}`);
          for (const v of s.variants) {
            const opt = document.createElement("option");
            opt.value = v.id;
            opt.textContent = v.label;
            if (v.id === initialVariant) opt.selected = true;
            selectEl.appendChild(opt);
          }
          selectEl.addEventListener("change", () => {
            saveSelectedVariant(s.streamKey, selectEl.value);
            updateMeta(selectEl.value);
          });
          actions.appendChild(selectEl);
        }
        actions.append(queueBtn, dlBtn);
        card.appendChild(actions);
        list.appendChild(card);
      }
    }
  }

  function renderAllowedSites() {
    const domains = popupState.allowedDomains || [];
    document.getElementById("sites-count").textContent = `Allowed Sites (${domains.length})`;
    document.getElementById("sites-empty").hidden = domains.length > 0;

    const list = document.getElementById("sites-list");
    list.hidden = domains.length === 0;
    list.replaceChildren();

    for (const domain of domains) {
      const li = document.createElement("li");
      li.className = "site-item";

      const span = document.createElement("span");
      span.textContent = `*.${domain}`;

      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "site-remove";
      rm.title = `Remove ${domain}`;
      rm.setAttribute("aria-label", `Remove ${domain}`);
      rm.innerHTML = ICON_TRASH;
      rm.addEventListener("click", async () => {
        const isCurrent = popupState.baseDomain === domain;
        const res = await api.runtime.sendMessage({
          type: "lgh:popup-set-domain",
          domain,
          enabled: false,
          reloadTabId: isCurrent ? popupState.tabId : -1,
        });
        if (res?.ok) {
          popupState.allowedDomains = res.allowedDomains;
          if (isCurrent) {
            popupState.enabled = false;
            popupState.streams = [];
          }
          renderAll();
          showToast(`Removed *.${domain}`, "ok");
        }
      });

      li.append(span, rm);
      list.appendChild(li);
    }
  }

  function renderContextModule() {
    const section = document.getElementById("context-section");
    const titleEl = document.getElementById("context-title");
    const descEl = document.getElementById("context-desc");
    const btn = document.getElementById("context-btn");
    const hlsControls = document.getElementById("hls-controls");
    const urlStr = popupState.tabUrl || "";

    let parsed = null;
    try { parsed = urlStr ? new URL(urlStr) : null; } catch {}
    const host = parsed?.hostname?.toLowerCase() || "";
    const pathname = parsed?.pathname || "/";

    if (host === "web.telegram.org" || host === "webk.telegram.org" || host === "webz.telegram.org") {
      hlsControls.hidden = false;
      section.hidden = false;
      titleEl.textContent = "Telegram WebK Downloader";
      const isWebK = host === "webk.telegram.org" || (host === "web.telegram.org" && pathname.startsWith("/k/"));
      if (isWebK) {
        descEl.textContent = "Active on Telegram WebK. Use the media viewer download button, right-click menu, or batch D/L.";
        btn.hidden = true;
      } else {
        descEl.textContent = "Telegram Media Downloader requires WebK (/k/).";
        btn.hidden = false;
        btn.textContent = "Switch to Telegram WebK (/k/)";
        btn.onclick = async () => {
          if (popupState.tabId >= 0) {
            await api.tabs.update(popupState.tabId, { url: "https://web.telegram.org/k/" });
            window.close();
          }
        };
      }
      return;
    }

    if (host === "youtube.com" || host.endsWith(".youtube.com")) {
      section.hidden = false;
      hlsControls.hidden = true;
      titleEl.textContent = "YouTube Downloader";
      descEl.textContent = "Active in-page under the video player. Videos are captured automatically when playing.";
      btn.hidden = true;
      return;
    }

    hlsControls.hidden = false;
    section.hidden = true;
  }

  function renderViews() {
    const mainView = document.getElementById("main-view");
    const settingsView = document.getElementById("settings-view");
    const settingsBtn = document.getElementById("settings-toggle");

    mainView.hidden = settingsViewOpen;
    settingsView.hidden = !settingsViewOpen;
    settingsBtn.classList.toggle("is-active", settingsViewOpen);
    settingsBtn.setAttribute("aria-expanded", String(settingsViewOpen));
  }

  function renderAll() {
    renderViews();
    renderContextModule();
    const status = document.getElementById("status");
    const siteBtn = document.getElementById("site-btn");

    if (!popupState.supported || !popupState.baseDomain) {
      status.dataset.state = "warn";
      status.textContent = "Restricted tab";
      siteBtn.innerHTML = `${ICON_POWER}<span>Unavailable on browser pages</span>`;
      siteBtn.dataset.variant = "secondary";
      siteBtn.disabled = true;
    } else if (popupState.enabled) {
      status.dataset.state = "active";
      status.textContent = `Active · ${popupState.baseDomain}`;
      siteBtn.innerHTML = `${ICON_POWER}<span>Disable on *.${popupState.baseDomain}</span>`;
      siteBtn.dataset.variant = "secondary";
      siteBtn.disabled = false;
    } else {
      status.dataset.state = "neutral";
      status.textContent = "Inactive · Opt-in";
      siteBtn.innerHTML = `${ICON_POWER}<span>Enable on *.${popupState.baseDomain}</span>`;
      siteBtn.dataset.variant = "primary";
      siteBtn.disabled = false;
    }

    document.getElementById("opt-prefetch").checked = popupState.settings?.prefetchEnabled !== false;
    document.getElementById("opt-remux").checked = popupState.settings?.remuxMp4 !== false;

    renderTasks();
    renderStreams(true);
    renderAllowedSites();
  }

  document.addEventListener("DOMContentLoaded", async () => {
    setTheme(root.dataset.theme);
    const settingsBtn = document.getElementById("settings-toggle");
    settingsBtn.innerHTML = ICON_GEAR;

    const backBtn = document.getElementById("settings-back");
    backBtn.innerHTML = `${ICON_BACK}<span>Back to Downloads</span>`;

    document.getElementById("theme-toggle").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      setTheme(next);
      persistTheme(next);
    });

    settingsBtn.addEventListener("click", () => {
      settingsViewOpen = !settingsViewOpen;
      renderViews();
    });
    backBtn.addEventListener("click", () => {
      settingsViewOpen = false;
      renderViews();
      settingsBtn.focus();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && settingsViewOpen) {
        e.preventDefault();
        settingsViewOpen = false;
        renderViews();
        settingsBtn.focus();
      }
    });

    const state = await api.runtime.sendMessage({ type: "lgh:popup-get-state" }).catch(() => null);
    if (state) {
      popupState = { ...popupState, ...state };
      if (isValidTheme(state.theme)) {
        try { localStorage.setItem(LOCAL_THEME_KEY, state.theme); } catch {}
        setTheme(state.theme);
      } else if (isValidTheme(savedTheme)) {
        persistTheme(savedTheme);
      }
    }
    renderAll();

    document.getElementById("site-btn").addEventListener("click", async () => {
      if (!popupState.supported || !popupState.baseDomain) return;
      const nextEnabled = !popupState.enabled;
      const siteBtn = document.getElementById("site-btn");
      siteBtn.disabled = true;
      siteBtn.textContent = nextEnabled ? "Enabling & reloading..." : "Disabling & reloading...";

      const res = await api.runtime.sendMessage({
        type: "lgh:popup-set-domain",
        domain: popupState.baseDomain,
        enabled: nextEnabled,
        reloadTabId: popupState.tabId,
      });

      if (res?.ok) {
        popupState.enabled = nextEnabled;
        popupState.allowedDomains = res.allowedDomains || [];
        popupState.streams = [];
        popupState.tasks = [];
        renderAll();
        setTimeout(() => window.close(), 220);
      } else {
        showToast(res?.error || "Could not update site permission.", "error");
        renderAll();
      }
    });

    const updateSettings = async () => {
      const settings = {
        prefetchEnabled: document.getElementById("opt-prefetch").checked,
        remuxMp4: document.getElementById("opt-remux").checked,
      };
      popupState.settings = settings;
      await api.runtime.sendMessage({
        type: "lgh:popup-set-settings",
        settings,
      });
    };

    document.getElementById("opt-prefetch").addEventListener("change", updateSettings);
    document.getElementById("opt-remux").addEventListener("change", updateSettings);

    api.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg.type !== "string") return;
      if (msg.type === "lgh:popup-streams-changed" && msg.tabId === popupState.tabId) {
        popupState.streams = msg.streams || [];
        renderStreams();
      } else if (msg.type === "lgh:popup-task-updated" && msg.tabId === popupState.tabId && msg.task?.taskId) {
        const idx = (popupState.tasks || []).findIndex((t) => t.taskId === msg.task.taskId);
        if (idx >= 0) popupState.tasks[idx] = msg.task;
        else popupState.tasks = [msg.task, ...(popupState.tasks || [])];
        renderTasks();
        renderStreams();
      }
    });
  });
})();
