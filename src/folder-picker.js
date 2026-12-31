/**
 * Mega Grab — Direct Save Folder Picker Helper
 *
 * Runs in a dedicated extension tab so Windows/macOS folder pickers and
 * File System Access permission prompts never dismiss the toolbar popup.
 */

(() => {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const fsHelper = globalThis.__LGH_FS__;
  const UI = globalThis.__LGH_UI__ || {};
  const { lucideIcon, formatBytes, animateIconSwap } = UI;
  const params = new URLSearchParams(location.search);
  const mode = params.get("mode") || "pick";

  let recentExpanded = false;
  try {
    recentExpanded = localStorage.getItem("lgh_sec_picker_recent") === "1";
  } catch {}
  let recentItems = [];

  const root = document.documentElement;
  const statusBox = document.getElementById("status-box");
  const statusText = document.getElementById("status-text");
  const titleEl = document.getElementById("picker-title");
  const primaryBtn = document.getElementById("btn-primary");
  const secondaryBtn = document.getElementById("btn-secondary");
  const clearBtn = document.getElementById("btn-clear");
  const pinBtn = document.getElementById("btn-pin");
  const chromeDlBtn = document.getElementById("btn-chrome-dl");

  let currentHandle = null;

  const setStatus = (state, text) => {
    statusBox.dataset.state = state;
    statusText.textContent = text;
  };

  async function syncTheme() {
    try {
      const stored = await api?.storage?.local?.get("lgh_theme");
      const theme = stored?.lgh_theme === "dark" || stored?.lgh_theme === "light"
        ? stored.lgh_theme
        : (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
      root.dataset.theme = theme;
    } catch {
      root.dataset.theme = window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
  }

  async function refreshState() {
    if (!fsHelper || typeof window.showDirectoryPicker !== "function") {
      setStatus("err", "Direct Save Folder is not supported in this browser.");
      primaryBtn.disabled = true;
      return;
    }

    currentHandle = await fsHelper.getSavedDirHandle();
    const status = await fsHelper.getDirHandleStatus();

    if (status.hasHandle && status.granted) {
      titleEl.textContent = "Direct Save Folder Active";
      setStatus("ok", `Connected: ${status.name} (keep tab open/pinned for zero prompts)`);
      primaryBtn.textContent = "Change Folder";
      secondaryBtn.hidden = true;
      clearBtn.hidden = false;
      pinBtn.hidden = false;
    } else if (status.hasHandle && !status.granted) {
      titleEl.textContent = mode === "reconnect" ? "Reconnect Direct Save Folder" : "Direct Save Folder";
      setStatus("warn", `Reconnect needed: ${status.name}`);
      primaryBtn.textContent = `Reconnect "${status.name}"`;
      secondaryBtn.hidden = false;
      secondaryBtn.textContent = "Choose Different";
      clearBtn.hidden = false;
      pinBtn.hidden = true;
    } else {
      titleEl.textContent = "Choose Direct Save Folder";
      setStatus("neutral", "Not set (currently using Chrome Downloads)");
      primaryBtn.textContent = "Choose Folder";
      secondaryBtn.hidden = true;
      clearBtn.hidden = true;
      pinBtn.hidden = true;
    }
  }

  async function onConnected(handle) {
    currentHandle = handle;
    // Warm up offscreen document so direct-write is ready immediately
    try {
      await api?.runtime?.sendMessage({ type: "lgh:prepare-silent-download" });
    } catch {}
    // Pin this tab automatically so Chrome does not revoke FileSystem permission
    try {
      const tab = await api?.tabs?.getCurrent?.();
      if (tab?.id && !tab.pinned) {
        await api?.tabs?.update?.(tab.id, { pinned: true });
      }
    } catch {}
    await refreshState();
  }

  async function pickNewFolder() {
    try {
      const handle = await window.showDirectoryPicker({
        id: "mega-grab-direct-save",
        mode: "readwrite",
        startIn: "downloads",
      });
      await fsHelper.setSavedDirHandle(handle);
      await onConnected(handle);
    } catch (err) {
      if (err?.name === "AbortError") return;
      setStatus("err", err?.message || "Could not open folder picker.");
    }
  }

  async function reconnectExisting() {
    if (!currentHandle) {
      await pickNewFolder();
      return;
    }
    try {
      const result = await currentHandle.requestPermission({ mode: "readwrite" });
      if (result === "granted") {
        await onConnected(currentHandle);
      } else {
        setStatus("warn", "Permission was not granted. Click again or choose another folder.");
      }
    } catch (err) {
      if (err?.name === "AbortError") return;
      setStatus("err", err?.message || "Reconnect failed.");
    }
  }

  primaryBtn.addEventListener("click", async () => {
    const status = await fsHelper.getDirHandleStatus();
    if (status.hasHandle && !status.granted) {
      await reconnectExisting();
    } else {
      await pickNewFolder();
    }
  });

  secondaryBtn.addEventListener("click", () => {
    pickNewFolder();
  });

  clearBtn.addEventListener("click", async () => {
    await fsHelper.clearSavedDirHandle();
    currentHandle = null;
    await refreshState();
  });

  pinBtn?.addEventListener("click", async () => {
    try {
      const tab = await api?.tabs?.getCurrent?.();
      if (tab?.id) {
        await api?.tabs?.update?.(tab.id, { pinned: !tab.pinned });
      }
    } catch {}
  });

  chromeDlBtn?.addEventListener("click", () => {
    try {
      api?.tabs?.create?.({ url: "chrome://settings/downloads" });
    } catch {}
  });

  function syncRecentToggle({ animate = false } = {}) {
    const panel = document.getElementById("picker-recent-panel");
    const head = document.getElementById("picker-recent-head");
    const btn = document.getElementById("picker-recent-toggle");
    if (!panel || !btn) return;
    panel.dataset.open = recentExpanded ? "true" : "false";
    head?.setAttribute("aria-expanded", String(recentExpanded));
    btn.setAttribute("aria-expanded", String(recentExpanded));
    btn.setAttribute("aria-label", `${recentExpanded ? "Collapse" : "Expand"} recent downloads`);
    btn.title = recentExpanded ? "Compact recent downloads" : "Expand recent downloads";
    if (typeof lucideIcon === "function") {
      const markup = lucideIcon(recentExpanded ? "chevronsDownUp" : "chevronsUpDown", 14, 2);
      if (typeof animateIconSwap === "function") {
        animateIconSwap(btn, markup, { animate });
      } else {
        btn.innerHTML = markup;
      }
    }
  }

  function renderRecentDownloads() {
    const panel = document.getElementById("picker-recent-panel");
    const countEl = document.getElementById("picker-recent-count");
    const previewEl = document.getElementById("picker-recent-preview");
    const listEl = document.getElementById("picker-recent-list");
    if (!panel || !listEl) return;

    if (!Array.isArray(recentItems) || recentItems.length === 0) {
      panel.hidden = true;
      return;
    }

    panel.hidden = false;
    countEl.textContent = `Recent Downloads (${recentItems.length})`;
    const latest = recentItems[0];
    previewEl.textContent = latest?.path || latest?.fileName || "";
    previewEl.title = latest?.path || latest?.fileName || "";

    listEl.replaceChildren();
    for (const item of recentItems) {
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
      if (typeof lucideIcon === "function") {
        glyph.innerHTML = lucideIcon(iconName, 14, 2);
      }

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
      if (item.size > 0 && typeof formatBytes === "function") {
        const sizeSpan = document.createElement("span");
        sizeSpan.textContent = formatBytes(item.size);
        meta.appendChild(sizeSpan);
      }
      if (typeof lucideIcon === "function") {
        const actionIcon = document.createElement("span");
        actionIcon.innerHTML = lucideIcon(item.downloadId ? "folderOpen" : "copy", 12, 2);
        meta.appendChild(actionIcon);
      }

      btn.addEventListener("click", async () => {
        if (typeof item.downloadId === "number") {
          const res = await api?.runtime?.sendMessage({
            type: "lgh:show-download",
            downloadId: item.downloadId,
          }).catch(() => null);
          if (res?.ok) return;
        }
        try {
          await navigator.clipboard.writeText(item.path || item.fileName || "");
          setStatus("ok", `Copied path: ${item.path || item.fileName}`);
        } catch {}
      });

      btn.append(glyph, copy, meta);
      li.appendChild(btn);
      listEl.appendChild(li);
    }
  }

  async function loadRecentDownloads() {
    try {
      const data = await api?.storage?.local?.get("lgh_recent_downloads");
      recentItems = Array.isArray(data?.lgh_recent_downloads) ? data.lgh_recent_downloads : [];
    } catch {
      recentItems = [];
    }
    renderRecentDownloads();
  }

  const togglePickerRecent = () => {
    recentExpanded = !recentExpanded;
    try { localStorage.setItem("lgh_sec_picker_recent", recentExpanded ? "1" : "0"); } catch {}
    syncRecentToggle({ animate: true });
  };

  document.getElementById("picker-recent-head")?.addEventListener("click", (e) => {
    if (e.target?.closest?.("#picker-recent-clear")) return;
    togglePickerRecent();
  });
  document.getElementById("picker-recent-head")?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      togglePickerRecent();
    }
  });
  document.getElementById("picker-recent-clear")?.addEventListener("click", async (e) => {
    e.stopPropagation();
    await api?.runtime?.sendMessage({ type: "lgh:clear-recent-downloads" }).catch(() => {});
    recentItems = [];
    renderRecentDownloads();
  });

  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes?.lgh_recent_downloads) {
      recentItems = Array.isArray(changes.lgh_recent_downloads.newValue)
        ? changes.lgh_recent_downloads.newValue
        : [];
      renderRecentDownloads();
    }
  });

  syncTheme();
  syncRecentToggle({ animate: false });
  refreshState();
  loadRecentDownloads();
})();
