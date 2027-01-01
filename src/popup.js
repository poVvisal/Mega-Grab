(() => {
  "use strict";

  const UI = window.__LGH_UI__;
  const LOCAL_THEME_KEY = "lgh_popup_theme";
  const STORAGE_THEME_KEY = UI.THEME_STORAGE_KEY;
  const LOCAL_VARIANTS_KEY = "lgh_selected_variants";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;

  const {
    lucideIcon,
    isValidTheme,
    getSystemTheme,
    formatBytes,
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
  } = UI;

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

  const setTheme = (t, { animate = false } = {}) => {
    const resolved = isValidTheme(t) ? t : "light";
    root.dataset.theme = resolved;
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      const next = resolved === "dark" ? "light" : "dark";
      const iconMarkup = lucideIcon(resolved === "dark" ? "sun" : "moon", 16, 1.9);
      if (animate && typeof animateIconSwap === "function") {
        animateIconSwap(btn, iconMarkup, { animate: true });
      } else {
        btn.innerHTML = iconMarkup;
      }
      btn.title = `Switch to ${next} mode`;
      btn.setAttribute("aria-label", `Switch to ${next} mode`);
      btn.setAttribute("aria-pressed", String(resolved === "dark"));
    }
  };

  let savedTheme = null;
  try { savedTheme = localStorage.getItem(LOCAL_THEME_KEY); } catch {}
  const initialTheme = isValidTheme(savedTheme) ? savedTheme : getSystemTheme();
  root.dataset.theme = initialTheme;

  const persistTheme = (theme) => {
    try { localStorage.setItem(LOCAL_THEME_KEY, theme); } catch {}
    try { api?.storage?.local?.set({ [STORAGE_THEME_KEY]: theme })?.catch?.(() => {}); } catch {}
  };

  let popupState = {
    tabId: -1,
    tabUrl: "",
    supported: false,
    baseDomain: "",
    enabled: false,
    allowedDomains: [],
    settings: { prefetchEnabled: true, remuxMp4: true, downloadSubtitles: true, organizeFolders: true, autoSave: true },
    streams: [],
    tasks: [],
    recentDownloads: [],
  };

  let recentExpanded = false;
  let sitesExpanded = false;
  try {
    recentExpanded = localStorage.getItem("lgh_sec_recent") === "1";
    sitesExpanded = localStorage.getItem("lgh_sec_sites") === "1";
  } catch {}

  let settingsViewOpen = false;
  let activeCategoryFilter = "all";
  let showSmallMedia = false;
  let lastStreamsSignature = "";
  let toastCtrl = null;
  let prefetchSwitch = null;
  let remuxSwitch = null;
  let subtitlesSwitch = null;
  let organizeFoldersSwitch = null;
  let autoSaveSwitch = null;
  const subOverrides = new Map();

  const metricsTracker = createTaskMetricsTracker();
  const taskCardRefs = new Map();

  function showToast(message, tone = "ok") {
    toastCtrl?.show(message, tone);
  }

  function createTaskCard(taskId) {
    const card = document.createElement("div");
    card.className = "card surface";
    card.dataset.taskId = taskId;

    const head = document.createElement("div");
    head.className = "task-head";

    const title = document.createElement("span");
    title.className = "card-title";

    const stagePill = document.createElement("span");
    stagePill.className = "stage-pill";

    const pctEl = document.createElement("span");
    pctEl.className = "task-pct";

    head.append(title, stagePill, pctEl);

    const track = document.createElement("div");
    track.className = "progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", "100");
    const fill = document.createElement("div");
    fill.className = "progress-fill";
    track.appendChild(fill);

    const footer = document.createElement("div");
    footer.className = "task-footer";

    const metaEl = document.createElement("span");
    metaEl.className = "task-meta";

    const controls = document.createElement("div");
    controls.className = "task-controls";

    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "mini-btn";
    pauseBtn.hidden = true;

    const retryBtn = document.createElement("button");
    retryBtn.type = "button";
    retryBtn.className = "mini-btn is-accent";
    retryBtn.innerHTML = `${lucideIcon("rotateCcw", 12, 2.2)}<span>Retry</span>`;
    retryBtn.hidden = true;

    const primaryActBtn = document.createElement("button");
    primaryActBtn.type = "button";
    primaryActBtn.className = "mini-btn";

    controls.append(pauseBtn, retryBtn, primaryActBtn);
    footer.append(metaEl, controls);

    const reBadge = document.createElement("span");
    reBadge.className = "re-badge";
    reBadge.textContent = "RE";
    reBadge.hidden = true;

    const titleWrap = document.createElement("span");
    titleWrap.style.cssText = "display:inline-flex;align-items:center;min-width:0;flex:1 1 auto;";
    titleWrap.append(reBadge, title);
    head.replaceChildren(titleWrap, statusWrap);

    const errEl = document.createElement("div");
    errEl.className = "task-error";
    errEl.setAttribute("role", "alert");
    errEl.hidden = true;

    card.append(head, track, footer, errEl);

    const ref = {
      card,
      title,
      reBadge,
      stagePill,
      pctEl,
      pauseBtn,
      retryBtn,
      primaryActBtn,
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
    if (ref.primaryActBtn.textContent !== actText) {
      ref.primaryActBtn.textContent = actText;
    }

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
          setupLink.className = "bridge-setup-link";
          setupLink.href = globalThis.__LGH_BRIDGE_PROTO__?.BRIDGE_SETUP_URL || "https://github.com/poVvisal/Mega-Grab/blob/main/bridge/bin/README.md";
          setupLink.target = "_blank";
          setupLink.rel = "noopener noreferrer";
          setupLink.textContent = "Setup guide";
          ref.errEl.appendChild(setupLink);
        }
      }
    }
  }

  function renderTasks() {
    const section = document.getElementById("tasks-section");
    const heading = document.getElementById("tasks-heading");
    const bulkActions = document.getElementById("tasks-bulk-actions");
    const list = document.getElementById("tasks-list");

    const taskList = (popupState.tasks || []).slice().sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    section.hidden = taskList.length === 0;

    const liveIds = new Set(taskList.map((t) => t.taskId));
    for (const [id, ref] of taskCardRefs.entries()) {
      if (!liveIds.has(id)) {
        ref.card.remove();
        taskCardRefs.delete(id);
      }
    }
    metricsTracker.prune(liveIds);

    if (taskList.length === 0) {
      bulkActions.replaceChildren();
      return;
    }

    heading.textContent = `Downloads (${taskList.length})`;

    const activeTasks = taskList.filter((t) => !t.finished);
    const runningTasks = activeTasks.filter((t) => t.state === "downloading" || t.state === "preparing" || t.state === "queued");
    const pausedTasks = activeTasks.filter((t) => t.state === "paused");
    const finishedCount = taskList.filter((t) => t.finished).length;

    bulkActions.replaceChildren();
    if (activeTasks.length >= 2) {
      const bulkPauseBtn = document.createElement("button");
      bulkPauseBtn.type = "button";
      bulkPauseBtn.className = "ghost-pill-btn";
      const shouldResumeAll = runningTasks.length === 0 && pausedTasks.length > 0;
      bulkPauseBtn.innerHTML = shouldResumeAll
        ? `${lucideIcon("play", 11, 2.2)}<span>Resume All</span>`
        : `${lucideIcon("pause", 11, 2.2)}<span>Pause All</span>`;
      bulkPauseBtn.addEventListener("click", () => {
        api.runtime.sendMessage({
          type: shouldResumeAll ? "lgh:resume-all" : "lgh:pause-all",
          tabId: popupState.tabId,
        });
      });
      bulkActions.appendChild(bulkPauseBtn);
    }

    if (finishedCount > 0) {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "ghost-pill-btn";
      clearBtn.innerHTML = `${lucideIcon("checkCheck", 12, 2)}<span>Clear Finished</span>`;
      clearBtn.addEventListener("click", async () => {
        popupState.tasks = popupState.tasks.filter((t) => !t.finished);
        await api.runtime.sendMessage({
          type: "lgh:task-dismiss",
          tabId: popupState.tabId,
          clearFinished: true,
        }).catch(() => {});
        renderTasks();
        renderStreams();
      });
      bulkActions.appendChild(clearBtn);
    }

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
    const toolbar = document.getElementById("streams-toolbar");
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

    const counts = { video: 0, image: 0, audio: 0, file: 0 };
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

    heading.textContent = sizeFiltered.length > 0 ? `Media (${sizeFiltered.length})` : "Media";
    empty.hidden = sizeFiltered.length > 0 || hiddenSmallCount > 0 || (popupState.tasks || []).length > 0;
    list.hidden = streams.length === 0;

    const showToolbar = activeTypes.length >= 2 || hiddenSmallCount > 0;
    toolbar.hidden = !showToolbar;

    const sig = [
      activeCategoryFilter,
      showSmallMedia ? "1" : "0",
      popupState.settings?.downloadSubtitles !== false ? "1" : "0",
      hiddenSmallCount,
      ...streams.map((s) => `${s.streamKey}:${s.segmentCount || 0}:${(s.variants || []).length}:${s.estimatedBytes || 0}:${s.hasSeparateAudio ? 1 : 0}:${(s.subtitles || []).length}:${s.label || ""}`),
    ].join("|");
    if (!force && sig === lastStreamsSignature) return;
    lastStreamsSignature = sig;

    toolbar.replaceChildren();
    if (activeTypes.length >= 2) {
      const tabDefs = [
        { id: "all", label: `All (${sizeFiltered.length})` },
        ...(counts.video > 0 ? [{ id: "video", label: `Video (${counts.video})` }] : []),
        ...(counts.image > 0 ? [{ id: "image", label: `Images (${counts.image})` }] : []),
        ...(counts.audio > 0 ? [{ id: "audio", label: `Audio (${counts.audio})` }] : []),
        ...(counts.file > 0 ? [{ id: "file", label: `Files (${counts.file})` }] : []),
      ];
      toolbar.appendChild(
        createSegmentedTabs({
          ariaLabel: "Filter media type",
          tabs: tabDefs,
          activeId: activeCategoryFilter,
          onChange: (id) => {
            activeCategoryFilter = id;
            renderStreams(true);
          },
        })
      );
    }

    if (hiddenSmallCount > 0) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = `ghost-pill-btn${showSmallMedia ? " is-active" : ""}`;
      toggleBtn.textContent = showSmallMedia
        ? `Hide small (${hiddenSmallCount})`
        : `Show small (${hiddenSmallCount})`;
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
          { id: "image", title: "Images", items: streams.filter((s) => getStreamCategory(s) === "image") },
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

      let cardIndex = 0;
      for (const s of group.items) {
        const cat = getStreamCategory(s);
        const isCompact = cat !== "video";

        const card = document.createElement("div");
        card.className = `card surface${isCompact ? " is-compact" : ""}`;
        card.style.setProperty("--lgh-stagger", String(Math.min(cardIndex++, 4)));

        const glyph = document.createElement("div");
        glyph.className = "media-glyph";
        glyph.innerHTML = lucideIcon(cat === "audio" ? "music" : cat === "image" ? "camera" : cat === "file" ? "fileText" : "film", 15, 2);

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
          meta.textContent = metaText || (s.kind === "hls" ? "HLS stream" : cat === "file" ? "File" : cat === "audio" ? "Audio" : "Video");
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
            showToast(queued ? "Added to queue." : "Download started.", "ok");
          }
        };

        const queueBtn = document.createElement("button");
        queueBtn.type = "button";
        queueBtn.className = "action-btn is-ghost";
        queueBtn.innerHTML = isCompact
          ? lucideIcon("listPlus", 14, 2)
          : `${lucideIcon("listPlus", 14, 2)}<span>Queue</span>`;
        queueBtn.title = "Add to download queue";
        queueBtn.setAttribute("aria-label", `Queue ${primaryTitle}`);
        queueBtn.addEventListener("click", () => startTask(true));

        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "action-btn is-primary";
        if (s.hasUnsupportedDrm) {
          const drmTip = s.drmReason || "DRM-protected stream cannot be downloaded";
          const drmPill = document.createElement("span");
          drmPill.className = "meta-badge";
          drmPill.textContent = "DRM";
          drmPill.title = drmTip;
          drmPill.style.cssText = "background:var(--lgh-danger-soft,rgba(239,68,68,.16));color:var(--lgh-danger,#ef4444);border:1px solid currentColor;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;margin-left:6px;";
          name.appendChild(drmPill);
          dlBtn.disabled = true;
          dlBtn.title = drmTip;
          dlBtn.innerHTML = `${lucideIcon("lock", 14, 2)}<span>DRM</span>`;
          queueBtn.disabled = true;
          queueBtn.title = drmTip;
        } else {
          dlBtn.innerHTML = `${lucideIcon("download", 14, 2.1)}<span>Download</span>`;
          dlBtn.addEventListener("click", () => startTask(false));
        }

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
        const headerBadges = document.createElement("div");
        headerBadges.className = "header-badges";

        let ccBadge = null;
        if (subs.length > 0) {
          ccBadge = document.createElement("span");
          ccBadge.className = "cc-badge";
          ccBadge.innerHTML = `${lucideIcon("subtitles", 12, 2.1)}<span>CC</span>`;
          ccBadge.title = `${subs.length} subtitle track${subs.length === 1 ? "" : "s"} detected`;
          headerBadges.appendChild(ccBadge);
        }

        const badge = document.createElement("span");
        badge.className = "format-pill";
        badge.textContent = s.format || (s.kind === "hls" ? "HLS" : "MP4");
        headerBadges.appendChild(badge);
        header.append(glyph, copy, headerBadges);
        card.appendChild(header);

        if (subs.length > 0) {
          const defaultSubOn = subOverrides.has(s.streamKey)
            ? subOverrides.get(s.streamKey)
            : popupState.settings?.downloadSubtitles !== false;

          const subRow = document.createElement("div");
          subRow.className = "sub-row";

          const checkLabel = document.createElement("label");
          checkLabel.className = "sub-check-label";
          subCheckEl = document.createElement("input");
          subCheckEl.type = "checkbox";
          subCheckEl.checked = defaultSubOn;
          checkLabel.append(subCheckEl, document.createTextNode("With subs"));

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

        // Local Bridge (N_m3u8DL-RE) secondary actions: Send to RE + optional --key + Copy CLI
        const bridgeProto = globalThis.__LGH_BRIDGE_PROTO__;
        const streamTargetUrl = s.url || s.masterUrl || "";
        if (bridgeProto && streamTargetUrl && /^https?:\/\//i.test(streamTargetUrl)) {
          const bridgeRow = document.createElement("div");
          bridgeRow.className = "bridge-row";

          const isBinaryMissing = popupState.bridgeStatus?.code === "BINARY_NOT_FOUND" || popupState.bridgeStatus?.binaryFound === false;

          const sendReBtn = document.createElement("button");
          sendReBtn.type = "button";
          sendReBtn.className = "bridge-btn";
          sendReBtn.innerHTML = `${lucideIcon("terminal", 12, 2)}<span>Send to RE</span>`;
          if (isBinaryMissing) {
            sendReBtn.disabled = true;
            sendReBtn.title = "N_m3u8DL-RE binary not found. Place it in bridge/bin/ or set N_M3U8DL_RE_PATH.";
          } else {
            sendReBtn.title = "Dispatch stream to local N_m3u8DL-RE bridge";
          }

          const keyToggleBtn = document.createElement("button");
          keyToggleBtn.type = "button";
          keyToggleBtn.className = "bridge-btn";
          keyToggleBtn.innerHTML = `${lucideIcon("key", 12, 2)}<span>Key</span>`;
          keyToggleBtn.title = "Optional user-supplied --key (KID:KEY or KEY, in-memory only)";
          keyToggleBtn.disabled = isBinaryMissing;

          const copyCliBtn = document.createElement("button");
          copyCliBtn.type = "button";
          copyCliBtn.className = "bridge-btn";
          copyCliBtn.innerHTML = `${lucideIcon("copy", 12, 2)}<span>Copy CLI</span>`;
          copyCliBtn.title = "Copy redacted N_m3u8DL-RE CLI command";

          const keyRow = document.createElement("div");
          keyRow.className = "bridge-key-row";
          keyRow.hidden = true;
          const keyInput = document.createElement("input");
          keyInput.type = "password";
          keyInput.autocomplete = "off";
          keyInput.spellcheck = false;
          keyInput.className = "bridge-key-input";
          keyInput.placeholder = "Optional KID:KEY or KEY (never saved)";
          keyInput.setAttribute("aria-label", "Optional decryption key for N_m3u8DL-RE");
          keyRow.appendChild(keyInput);

          keyToggleBtn.addEventListener("click", () => {
            keyRow.hidden = !keyRow.hidden;
            if (!keyRow.hidden) keyInput.focus();
          });

          const resolveReUrl = () => {
            const chosenVariant = selectEl ? selectEl.value : (savedVariants[s.streamKey] || s.defaultVariantId || null);
            if (chosenVariant && Array.isArray(s.variants)) {
              const v = s.variants.find((item) => item.id === chosenVariant);
              if (v?.url) return { url: v.url, variantId: chosenVariant };
            }
            return { url: streamTargetUrl, variantId: chosenVariant };
          };

          sendReBtn.addEventListener("click", async () => {
            const { url, variantId } = resolveReUrl();
            const rawKey = keyInput.value.trim();
            keyInput.value = "";
            keyRow.hidden = true;
            const wantSub = subCheckEl ? Boolean(subCheckEl.checked) : (popupState.settings?.downloadSubtitles !== false);
            const res = await api.runtime.sendMessage({
              type: "lgh:bridge-download",
              tabId: popupState.tabId,
              streamKey: s.streamKey,
              variantId,
              url,
              keyMaterial: rawKey,
              downloadSubtitle: wantSub,
              customTitle: primaryTitle,
            }).catch(() => null);
            if (res?.ok === false) {
              showToast(res.error || "Bridge dispatch failed.", "error");
            } else {
              showToast("Dispatched to N_m3u8DL-RE.", "ok");
            }
          });

          copyCliBtn.addEventListener("click", async () => {
            try {
              const { url } = resolveReUrl();
              const headers = { ...(s.requestHeaders || {}) };
              if (!headers.Referer && !headers.referer && (s.pageUrl || popupState.tabUrl)) {
                headers.Referer = s.pageUrl || popupState.tabUrl;
              }
              const args = bridgeProto.buildN_m3u8DLArgs({
                url,
                headers,
                saveName: bridgeProto.toSafeSaveName(primaryTitle, "mega-grab-video"),
                options: {
                  saveDir: popupState.settings?.bridgeSaveDir || "~/Downloads/mega-grab/video",
                  remuxMp4: popupState.settings?.remuxMp4 !== false,
                  downloadSubtitles: subCheckEl ? Boolean(subCheckEl.checked) : (popupState.settings?.downloadSubtitles !== false),
                },
              }, { hasFfmpeg: true });
              const isWin = /Win/i.test(navigator.platform || navigator.userAgent || "");
              const cmd = bridgeProto.formatShellCommand("N_m3u8DL-RE", args, {
                shell: isWin ? "powershell" : "posix",
                redact: true,
              });
              await navigator.clipboard.writeText(cmd);
              showToast("Copied N_m3u8DL-RE command.", "ok");
            } catch (err) {
              showToast(err?.message || "Could not copy CLI command.", "error");
            }
          });

          bridgeRow.append(sendReBtn, keyToggleBtn, copyCliBtn);
          if (isBinaryMissing) {
            const setupLink = document.createElement("a");
            setupLink.className = "bridge-setup-link";
            setupLink.href = bridgeProto.BRIDGE_SETUP_URL;
            setupLink.target = "_blank";
            setupLink.rel = "noopener noreferrer";
            setupLink.textContent = "Install binary";
            bridgeRow.appendChild(setupLink);
          }
          bridgeRow.appendChild(keyRow);
          card.appendChild(bridgeRow);
        }

        list.appendChild(card);
      }
    }
  }

  function syncCollapsibleSection(panelId, headId, toggleBtnId, expanded, { animate = false, label = "section" } = {}) {
    const panel = document.getElementById(panelId);
    const head = document.getElementById(headId);
    const btn = document.getElementById(toggleBtnId);
    if (!panel || !btn) return;
    panel.dataset.open = expanded ? "true" : "false";
    head?.setAttribute("aria-expanded", String(expanded));
    btn.setAttribute("aria-expanded", String(expanded));
    btn.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${label}`);
    btn.title = expanded ? `Compact ${label}` : `Expand ${label}`;
    const iconName = expanded ? "chevronsDownUp" : "chevronsUpDown";
    animateIconSwap?.(btn, lucideIcon(iconName, 14, 2), { animate });
  }

  function renderRecentDownloads() {
    const section = document.getElementById("recent-section");
    const countEl = document.getElementById("recent-count");
    const previewEl = document.getElementById("recent-preview");
    const listEl = document.getElementById("recent-list");
    if (!section || !listEl) return;

    const items = Array.isArray(popupState.recentDownloads) ? popupState.recentDownloads : [];
    if (items.length === 0) {
      section.hidden = true;
      return;
    }

    section.hidden = false;
    countEl.textContent = `Recent Downloads (${items.length})`;
    const latest = items[0];
    previewEl.textContent = latest?.path || latest?.fileName || "";
    previewEl.title = latest?.path || latest?.fileName || "";

    listEl.replaceChildren();
    for (const item of items) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "recent-row";
      btn.title = item.downloadId
        ? `Show in folder: ${item.path}`
        : `Click to copy path: ${item.path}`;

      const glyph = document.createElement("span");
      glyph.className = "recent-glyph";
      const iconName =
        item.folder === "video"
          ? "film"
          : item.folder === "audio"
            ? "music"
            : item.folder === "images"
              ? "image"
              : "fileText";
      glyph.innerHTML = lucideIcon(iconName, 14, 2);

      const copy = document.createElement("span");
      copy.className = "recent-copy";
      const nameEl = document.createElement("span");
      nameEl.className = "recent-name";
      nameEl.textContent = item.fileName || "download";
      const pathEl = document.createElement("span");
      pathEl.className = "recent-path";
      pathEl.textContent = item.path || item.fileName || "";
      copy.append(nameEl, pathEl);

      const meta = document.createElement("span");
      meta.className = "recent-meta";
      if (item.size > 0) {
        const sizeSpan = document.createElement("span");
        sizeSpan.textContent = formatBytes(item.size);
        meta.appendChild(sizeSpan);
      }
      const actionIcon = document.createElement("span");
      actionIcon.innerHTML = lucideIcon(item.downloadId ? "folderOpen" : "copy", 12, 2);
      meta.appendChild(actionIcon);

      btn.addEventListener("click", async () => {
        if (typeof item.downloadId === "number") {
          const res = await api.runtime.sendMessage({
            type: "lgh:show-download",
            downloadId: item.downloadId,
          }).catch(() => null);
          if (res?.ok) return;
        }
        try {
          await navigator.clipboard.writeText(item.path || item.fileName || "");
          showToast(`Copied: ${item.path || item.fileName}`);
        } catch {
          showToast(item.path || item.fileName);
        }
      });

      btn.append(glyph, copy, meta);
      li.appendChild(btn);
      listEl.appendChild(li);
    }
  }

  function renderAllowedSites() {
    const domains = popupState.allowedDomains || [];
    document.getElementById("sites-count").textContent = `Allowed Sites (${domains.length})`;
    const preview = document.getElementById("sites-preview");
    if (preview) {
      preview.textContent = domains.length === 0
        ? "No sites enabled yet"
        : domains.slice(0, 2).map((d) => `*.${d}`).join(", ") + (domains.length > 2 ? ` +${domains.length - 2}` : "");
    }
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
      rm.innerHTML = lucideIcon("x", 12, 2.1);
      rm.addEventListener("click", async () => {
        const isCurrent = popupState.baseDomain === domain;
        li.classList.add("is-exiting");
        const exitWait = prefersReducedMotion?.()
          ? Promise.resolve()
          : new Promise((r) => setTimeout(r, 130));
        const [res] = await Promise.all([
          api.runtime.sendMessage({
            type: "lgh:popup-set-domain",
            domain,
            enabled: false,
            reloadTabId: isCurrent ? popupState.tabId : -1,
          }),
          exitWait,
        ]);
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
      const isWebK = host === "webk.telegram.org" || (host === "web.telegram.org" && pathname.startsWith("/k/"));
      const isWebA = host === "web.telegram.org" && pathname.startsWith("/a/");
      if (isWebK) {
        titleEl.textContent = "Telegram WebK";
        descEl.textContent = "Active. Download from the media viewer, right-click menu, or selection bar.";
        btn.hidden = true;
      } else if (isWebA) {
        titleEl.textContent = "Telegram WebA";
        descEl.textContent = "Active. Right-click media or select messages to batch download.";
        btn.hidden = true;
      } else {
        titleEl.textContent = "Telegram Downloader";
        descEl.textContent = "Switch to Telegram WebK (/k/) or WebA (/a/) to enable media downloads.";
        btn.hidden = false;
        btn.innerHTML = `${lucideIcon("arrowUpRight", 14, 2)}<span>Open Telegram WebK (/k/)</span>`;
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
      descEl.textContent = "Active below the video player. Play any video to download.";
      btn.hidden = true;
      return;
    }

    hlsControls.hidden = false;
    section.hidden = true;
  }

  function renderViews({ animate = false } = {}) {
    const mainView = document.getElementById("main-view");
    const settingsView = document.getElementById("settings-view");
    const settingsBtn = document.getElementById("settings-toggle");

    mainView.classList.remove("is-entering-left", "is-entering-right");
    settingsView.classList.remove("is-entering-left", "is-entering-right");

    mainView.hidden = settingsViewOpen;
    settingsView.hidden = !settingsViewOpen;
    settingsBtn.classList.toggle("is-active", settingsViewOpen);
    settingsBtn.setAttribute("aria-expanded", String(settingsViewOpen));

    if (animate && !prefersReducedMotion?.()) {
      const target = settingsViewOpen ? settingsView : mainView;
      const cls = settingsViewOpen ? "is-entering-right" : "is-entering-left";
      void target.offsetWidth;
      target.classList.add(cls);
    }
  }

  function renderAll() {
    renderViews();
    renderContextModule();
    const status = document.getElementById("status");
    const siteBtn = document.getElementById("site-btn");

    if (!popupState.supported || !popupState.baseDomain) {
      status.dataset.state = "warn";
      status.textContent = "Restricted tab";
      siteBtn.innerHTML = `${lucideIcon("power", 14, 2)}<span>Unavailable on browser pages</span>`;
      siteBtn.dataset.variant = "secondary";
      siteBtn.disabled = true;
    } else if (popupState.enabled) {
      status.dataset.state = "active";
      status.textContent = `Active · ${popupState.baseDomain}`;
      siteBtn.innerHTML = `${lucideIcon("power", 14, 2)}<span>Disable on *.${popupState.baseDomain}</span>`;
      siteBtn.dataset.variant = "secondary";
      siteBtn.disabled = false;
    } else {
      status.dataset.state = "neutral";
      status.textContent = "Opt-in inactive";
      siteBtn.innerHTML = `${lucideIcon("power", 14, 2)}<span>Enable on *.${popupState.baseDomain}</span>`;
      siteBtn.dataset.variant = "primary";
      siteBtn.disabled = false;
    }

    prefetchSwitch?.setChecked(popupState.settings?.prefetchEnabled !== false);
    remuxSwitch?.setChecked(popupState.settings?.remuxMp4 !== false);
    subtitlesSwitch?.setChecked(popupState.settings?.downloadSubtitles !== false);
    organizeFoldersSwitch?.setChecked(popupState.settings?.organizeFolders !== false);
    autoSaveSwitch?.setChecked(popupState.settings?.autoSave !== false);

    renderTasks();
    renderStreams(true);
    renderRecentDownloads();
    renderAllowedSites();
    renderDirectFolderCard();
  }

  async function renderDirectFolderCard() {
    const collapseEl = document.getElementById("direct-folder-collapse");
    const card = document.getElementById("direct-folder-card");
    const iconEl = document.getElementById("direct-folder-icon");
    const statusEl = document.getElementById("direct-folder-status");
    const statusText = document.getElementById("direct-folder-status-text");
    const hintEl = document.getElementById("direct-folder-hint");
    const actionBtn = document.getElementById("direct-folder-action");
    const clearBtn = document.getElementById("direct-folder-clear");
    if (!collapseEl || !card || !globalThis.__LGH_FS__) return;

    const status = await globalThis.__LGH_FS__.getDirHandleStatus();
    if (!status.supported) {
      collapseEl.hidden = true;
      return;
    }

    collapseEl.hidden = false;
    const autoSaveOn = popupState.settings?.autoSave !== false;
    collapseEl.dataset.open = autoSaveOn ? "true" : "false";

    if (clearBtn) {
      clearBtn.innerHTML = `${lucideIcon("trash2", 13, 2)}<span>Clear</span>`;
    }

    const prevState = card.dataset.state || "";
    if (status.hasHandle && status.granted) {
      card.dataset.state = "ok";
      statusEl.dataset.state = "ok";
      if (iconEl) animateIconSwap?.(iconEl, lucideIcon("folderCheck", 15, 2), { animate: prevState !== "" && prevState !== "ok" });
      statusText.textContent = `Connected: ${status.name}`;
      hintEl.textContent = "Writes directly into video/, audio/, images/, and docs/ with zero Save As prompts.";
      actionBtn.innerHTML = `${lucideIcon("folderOpen", 14, 2)}<span>Change Folder</span>`;
      actionBtn.dataset.variant = "secondary";
      actionBtn.dataset.mode = "pick";
      clearBtn.hidden = false;
    } else if (status.hasHandle && !status.granted) {
      card.dataset.state = "warn";
      statusEl.dataset.state = "warn";
      if (iconEl) animateIconSwap?.(iconEl, lucideIcon("alertCircle", 15, 2), { animate: prevState !== "" && prevState !== "warn" });
      statusText.textContent = `Reconnect: ${status.name}`;
      hintEl.textContent = "Click once to re-enable zero-prompt direct folder saves.";
      actionBtn.innerHTML = `${lucideIcon("folderOpen", 14, 2)}<span>Reconnect Folder</span>`;
      actionBtn.dataset.variant = "primary";
      actionBtn.dataset.mode = "reconnect";
      clearBtn.hidden = false;
    } else {
      card.dataset.state = "neutral";
      statusEl.dataset.state = "neutral";
      if (iconEl) animateIconSwap?.(iconEl, lucideIcon("folder", 15, 2), { animate: prevState !== "" && prevState !== "neutral" });
      statusText.textContent = "Chrome Downloads";
      hintEl.textContent = "Pick a folder once to bypass Chrome's \"Ask where to save\" dialog completely.";
      actionBtn.innerHTML = `${lucideIcon("folderOpen", 14, 2)}<span>Choose Folder</span>`;
      actionBtn.dataset.variant = "primary";
      actionBtn.dataset.mode = "pick";
      clearBtn.hidden = true;
    }
  }

  function renderBridgeSettingsCard() {
    const iconEl = document.getElementById("bridge-icon");
    const badgeEl = document.getElementById("bridge-status-badge");
    const textEl = document.getElementById("bridge-status-text");
    const hintEl = document.getElementById("bridge-status-hint");
    const dirInput = document.getElementById("bridge-save-dir");
    if (!badgeEl || !textEl || !hintEl) return;

    if (iconEl) iconEl.innerHTML = lucideIcon("terminal", 14, 2);
    if (dirInput && document.activeElement !== dirInput) {
      dirInput.value = popupState.settings?.bridgeSaveDir || "";
    }

    const st = popupState.bridgeStatus;
    if (!st || !st.checked) {
      badgeEl.dataset.state = "neutral";
      textEl.textContent = "Not tested";
      hintEl.textContent = "Optional native CLI handoff. Click Test Bridge to check host, N_m3u8DL-RE, and ffmpeg.";
      return;
    }
    if (st.connected && st.binaryFound) {
      badgeEl.dataset.state = "ok";
      textEl.textContent = st.ffmpegFound ? "Ready (+ffmpeg)" : "Ready";
      hintEl.textContent = `Host v${st.hostVersion || "1"} connected · Binary: ${st.binaryPath || "N_m3u8DL-RE"}`;
      return;
    }
    if (st.connected && (st.code === "BINARY_NOT_FOUND" || st.binaryFound === false)) {
      badgeEl.dataset.state = "warn";
      textEl.textContent = "Binary missing";
      hintEl.textContent = "Bridge connected, but N_m3u8DL-RE binary was not found. Follow Setup guide to install.";
      return;
    }
    badgeEl.dataset.state = "warn";
    textEl.textContent = "Not installed";
    hintEl.textContent = st.error || "Run node bridge/install-host.mjs --chrome-id=<ID> to register the host.";
  }

  document.addEventListener("DOMContentLoaded", async () => {
    toastCtrl = createToastController(document.getElementById("popup-toast"));

    setTheme(root.dataset.theme);
    const settingsBtn = document.getElementById("settings-toggle");
    settingsBtn.innerHTML = lucideIcon("settings", 16, 1.9);

    const backBtn = document.getElementById("settings-back");
    backBtn.innerHTML = `${lucideIcon("chevronLeft", 15, 2)}<span>Back</span>`;

    const updateSettings = async () => {
      const prevSub = popupState.settings?.downloadSubtitles !== false;
      const settings = {
        prefetchEnabled: prefetchSwitch.getChecked(),
        remuxMp4: remuxSwitch.getChecked(),
        downloadSubtitles: subtitlesSwitch.getChecked(),
        organizeFolders: organizeFoldersSwitch.getChecked(),
        autoSave: autoSaveSwitch.getChecked(),
      };
      if (settings.downloadSubtitles !== prevSub) {
        subOverrides.clear();
      }
      popupState.settings = settings;
      renderDirectFolderCard();
      await api.runtime.sendMessage({
        type: "lgh:popup-set-settings",
        settings,
      });
      renderStreams(true);
    };

    const switchesHost = document.getElementById("settings-switches");
    prefetchSwitch = createSwitch({
      id: "opt-prefetch",
      label: "RAM Prefetcher",
      description: "Buffer HLS segments ahead into memory",
      checked: true,
      onChange: updateSettings,
    });
    remuxSwitch = createSwitch({
      id: "opt-remux",
      label: "Auto-MP4 Remux",
      description: "Pack MPEG-TS and split audio into .mp4",
      checked: true,
      onChange: updateSettings,
    });
    subtitlesSwitch = createSwitch({
      id: "opt-subtitles",
      label: "Download Subtitles",
      description: "Include detected .vtt / .srt tracks with videos by default",
      checked: true,
      onChange: updateSettings,
    });
    organizeFoldersSwitch = createSwitch({
      id: "opt-organize-folders",
      label: "Sort into mega-grab/ folders",
      description: "Organize saves into mega-grab/video, audio, images, and docs",
      checked: true,
      onChange: updateSettings,
    });
    autoSaveSwitch = createSwitch({
      id: "opt-auto-save",
      label: "Auto-save without prompt",
      description: "Drop files directly into folders without Save As dialog",
      checked: true,
      onChange: updateSettings,
    });
    switchesHost.append(prefetchSwitch.el, remuxSwitch.el, subtitlesSwitch.el, organizeFoldersSwitch.el, autoSaveSwitch.el);

    document.getElementById("direct-folder-action")?.addEventListener("click", (ev) => {
      const mode = ev.currentTarget?.dataset?.mode || "pick";
      const url = api.runtime.getURL(`folder-picker.html?mode=${encodeURIComponent(mode)}`);
      api.tabs.create({ url });
      window.close();
    });

    document.getElementById("direct-folder-clear")?.addEventListener("click", async () => {
      await globalThis.__LGH_FS__?.clearSavedDirHandle?.();
      await renderDirectFolderCard();
      showToast("Direct Save Folder cleared");
    });

    document.getElementById("bridge-test-btn")?.addEventListener("click", async () => {
      const btn = document.getElementById("bridge-test-btn");
      if (btn) btn.disabled = true;
      try {
        const status = await api.runtime.sendMessage({
          type: "lgh:bridge-ping",
          tabId: popupState.tabId,
        }).catch(() => ({ ok: false, connected: false, code: "BRIDGE_NOT_INSTALLED", error: "Bridge check failed." }));
        popupState.bridgeStatus = { ...(status || {}), checked: true };
        renderBridgeSettingsCard();
        renderStreams(true);
        if (status?.connected && status?.binaryFound) {
          showToast("Local Bridge ready.", "ok");
        } else if (status?.code === "BINARY_NOT_FOUND" || status?.binaryFound === false) {
          showToast("N_m3u8DL-RE binary not found.", "error");
        } else {
          showToast(status?.error || "Bridge host not installed.", "error");
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("bridge-save-dir-btn")?.addEventListener("click", async () => {
      const input = document.getElementById("bridge-save-dir");
      const bridgeSaveDir = (input?.value || "").trim();
      popupState.settings = { ...(popupState.settings || {}), bridgeSaveDir };
      await api.runtime.sendMessage({
        type: "lgh:popup-set-settings",
        settings: { bridgeSaveDir },
      }).catch(() => {});
      showToast(bridgeSaveDir ? "Bridge save dir updated." : "Bridge save dir reset to default.", "ok");
    });

    document.getElementById("theme-toggle").addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      setTheme(next, { animate: true });
      persistTheme(next);
    });

    settingsBtn.addEventListener("click", () => {
      settingsViewOpen = !settingsViewOpen;
      renderViews({ animate: true });
    });
    backBtn.addEventListener("click", () => {
      settingsViewOpen = false;
      renderViews({ animate: true });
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

    syncCollapsibleSection("recent-panel", "recent-head", "recent-toggle", recentExpanded, { animate: false, label: "recent downloads" });
    syncCollapsibleSection("sites-panel", "sites-head", "sites-toggle", sitesExpanded, { animate: false, label: "allowed sites" });

    const toggleRecent = () => {
      recentExpanded = !recentExpanded;
      try { localStorage.setItem("lgh_sec_recent", recentExpanded ? "1" : "0"); } catch {}
      syncCollapsibleSection("recent-panel", "recent-head", "recent-toggle", recentExpanded, { animate: true, label: "recent downloads" });
    };
    const toggleSites = () => {
      sitesExpanded = !sitesExpanded;
      try { localStorage.setItem("lgh_sec_sites", sitesExpanded ? "1" : "0"); } catch {}
      syncCollapsibleSection("sites-panel", "sites-head", "sites-toggle", sitesExpanded, { animate: true, label: "allowed sites" });
    };

    document.getElementById("recent-head")?.addEventListener("click", (e) => {
      if (e.target?.closest?.("#recent-clear")) return;
      toggleRecent();
    });
    document.getElementById("recent-head")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleRecent();
      }
    });
    document.getElementById("recent-clear")?.addEventListener("click", async (e) => {
      e.stopPropagation();
      await api.runtime.sendMessage({ type: "lgh:clear-recent-downloads" }).catch(() => {});
      popupState.recentDownloads = [];
      renderRecentDownloads();
      showToast("Recent downloads cleared");
    });

    document.getElementById("sites-head")?.addEventListener("click", () => {
      toggleSites();
    });
    document.getElementById("sites-head")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        toggleSites();
      }
    });

    api.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName !== "local") return;
      if (changes?.lgh_recent_downloads) {
        popupState.recentDownloads = Array.isArray(changes.lgh_recent_downloads.newValue)
          ? changes.lgh_recent_downloads.newValue
          : [];
        renderRecentDownloads();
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
    renderBridgeSettingsCard();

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
      } else if (msg.type === "lgh:popup-tasks-changed" && msg.tabId === popupState.tabId && Array.isArray(msg.tasks)) {
        popupState.tasks = msg.tasks;
        renderTasks();
        renderStreams();
      } else if (msg.type === "lgh:popup-bridge-status" && msg.status) {
        popupState.bridgeStatus = { ...msg.status, checked: true };
        renderBridgeSettingsCard();
        renderStreams(true);
      }
    });
  });
})();
