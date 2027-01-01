(() => {
  "use strict";

  const THEME_KEY = "lgh_theme";
  const LEGACY_THEME_KEY = "tmd_theme";
  const SETTINGS_KEY = "lgh_settings";
  const RECENT_KEY = "lgh_recent_downloads";
  const api = globalThis.browser ?? globalThis.chrome;
  const root = document.documentElement;
  const isFirefox = /\bFirefox\//i.test(navigator.userAgent || "");

  const emitRecentDownloads = (items) => {
    const list = Array.isArray(items) ? items : [];
    window.dispatchEvent(new CustomEvent("tmd:recent-changed", { detail: { items: list } }));
  };

  const applySettingsFlags = (settings) => {
    const organizeEnabled = !isFirefox && settings?.organizeFolders !== false;
    const autoSaveEnabled = !isFirefox && settings?.autoSave !== false;
    root.dataset.lghOrganizeFolders = organizeEnabled ? "true" : "false";
    root.dataset.lghAutoSave = autoSaveEnabled ? "true" : "false";
  };
  applySettingsFlags(null);

  const CH_TMD_TO_ISO = "tmd:main->iso";
  const CH_TMD_TO_MAIN = "tmd:iso->main";
  const activeSavePorts = new Map();

  const emitToMain = (type, detail = {}) => {
    window.postMessage({ __tmdChannel: CH_TMD_TO_MAIN, type, detail }, "*");
  };

  const bytesToBase64 = (bytes) => {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(""));
  };

  // Firefox ISOLATED content scripts receive MAIN-world ArrayBuffers via Xray
  // wrappers, where `value instanceof ArrayBuffer` is false across realms.
  const extractChunkBytes = (value) => {
    if (!value) return new Uint8Array(0);
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (ArrayBuffer.isView(value)) {
      return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    }
    const byteLength = typeof value.byteLength === "number" ? value.byteLength : 0;
    if (byteLength > 0) {
      try {
        if (value.buffer && typeof value.byteOffset === "number") {
          const view = new Uint8Array(value.buffer, value.byteOffset, byteLength);
          if (view.byteLength === byteLength) return view;
        } else {
          const view = new Uint8Array(value);
          if (view.byteLength === byteLength) return view;
        }
      } catch {}
      try {
        if (typeof structuredClone === "function") {
          const cloned = structuredClone(value);
          if (cloned instanceof ArrayBuffer) return new Uint8Array(cloned);
          if (ArrayBuffer.isView(cloned)) {
            return new Uint8Array(cloned.buffer, cloned.byteOffset, cloned.byteLength);
          }
        }
      } catch {}
      try {
        if (typeof value.slice === "function") {
          const view = new Uint8Array(value.slice(0));
          if (view.byteLength === byteLength) return view;
        }
      } catch {}
    }
    return new Uint8Array(0);
  };

  const isValidTheme = (value) => value === "light" || value === "dark";
  const getSystemTheme = () =>
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  const applyTheme = (theme) => {
    const resolved = isValidTheme(theme) ? theme : getSystemTheme();
    if (root.dataset.lghTheme !== resolved) {
      root.dataset.lghTheme = resolved;
    }
    if (root.dataset.tmdTheme !== resolved) {
      root.dataset.tmdTheme = resolved;
    }
    window.dispatchEvent(new CustomEvent("tmd:theme-changed", { detail: { theme: resolved } }));
  };

  // Apply system preference immediately before async storage resolves.
  if (!isValidTheme(root.dataset.lghTheme)) {
    applyTheme(getSystemTheme());
  }

  const readStoredTheme = async () => {
    try {
      const data = await api?.storage?.local?.get([THEME_KEY, LEGACY_THEME_KEY, SETTINGS_KEY, RECENT_KEY]);
      if (isValidTheme(data?.[THEME_KEY])) {
        applyTheme(data[THEME_KEY]);
      } else if (isValidTheme(data?.[LEGACY_THEME_KEY])) {
        applyTheme(data[LEGACY_THEME_KEY]);
        api?.storage?.local?.set({ [THEME_KEY]: data[LEGACY_THEME_KEY] })?.catch?.(() => {});
      }
      applySettingsFlags(data?.[SETTINGS_KEY]);
      emitRecentDownloads(data?.[RECENT_KEY]);
    } catch {
      // Ignore storage access errors.
    }
  };

  readStoredTheme();

  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes?.[THEME_KEY]) {
      const next = changes[THEME_KEY].newValue;
      applyTheme(isValidTheme(next) ? next : getSystemTheme());
    }
    if (changes?.[SETTINGS_KEY]) {
      applySettingsFlags(changes[SETTINGS_KEY].newValue);
    }
    if (changes?.[RECENT_KEY]) {
      emitRecentDownloads(changes[RECENT_KEY].newValue);
    }
  });

  window.addEventListener("tmd:register-download-route", (event) => {
    const detail = event?.detail || {};
    const ack = () => {
      if (detail.routeId) {
        window.dispatchEvent(new CustomEvent("tmd:download-route-ack", { detail: { routeId: detail.routeId } }));
      }
    };
    try {
      api?.runtime?.sendMessage({
        type: "lgh:register-download-route",
        url: detail.url || "",
        fileName: detail.fileName || "",
        folder: detail.folder || "",
      })?.then?.(ack, ack);
    } catch {
      ack();
    }
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__tmdChannel !== CH_TMD_TO_ISO) return;

    const { type, detail = {} } = data;

    if (type === "save-blob-start") {
      const saveId = String(detail.saveId || "");
      if (!saveId) return;
      (async () => {
        try {
          const prep = await api?.runtime?.sendMessage({ type: "lgh:prepare-silent-download" });
          if (!prep?.ok || !prep.portName) {
            emitToMain("save-blob-done", { saveId, ok: false, error: prep?.error || "Silent download unavailable" });
            return;
          }
          const port = api.runtime.connect({ name: prep.portName });
          let settled = false;
          let started = false;

          const finish = (ok, error = "", extra = {}) => {
            if (settled) return;
            settled = true;
            clearTimeout(startTimer);
            activeSavePorts.delete(saveId);
            try { port.disconnect(); } catch {}
            emitToMain("save-blob-done", {
              saveId,
              ok,
              error,
              path: extra.path || "",
              downloadId: typeof extra.downloadId === "number" ? extra.downloadId : null,
            });
          };

          const startTimer = setTimeout(() => {
            if (!started) finish(false, "Silent download receiver timed out");
          }, 2500);

          activeSavePorts.set(saveId, port);

          port.onMessage.addListener((msg) => {
            if (!msg || settled) return;
            if (msg.type === "started") {
              started = true;
              clearTimeout(startTimer);
              emitToMain("save-blob-ready", { saveId, ok: true });
            } else if (msg.type === "ack") {
              emitToMain("save-blob-chunk-ack", { saveId, seq: msg.seq });
            } else if (msg.type === "done") {
              finish(Boolean(msg.ok), msg.error || "", { path: msg.path || "", downloadId: msg.downloadId });
            }
          });

          port.onDisconnect.addListener(() => {
            if (!settled) finish(false, "Save port disconnected");
          });

          port.postMessage({
            type: "start",
            saveId,
            fileName: detail.fileName || "download",
            folder: detail.folder || "",
            mime: detail.mime || "application/octet-stream",
            expectedSize: typeof detail.expectedSize === "number" && detail.expectedSize >= 0 ? detail.expectedSize : 0,
            organizeFolders: prep.organizeFolders !== false,
          });
        } catch (err) {
          emitToMain("save-blob-done", { saveId, ok: false, error: err?.message || "Failed to start silent save" });
        }
      })();
      return;
    }

    if (type === "save-blob-chunk") {
      const saveId = String(detail.saveId || "");
      const port = activeSavePorts.get(saveId);
      if (!port) return;
      try {
        const expectedBytes = typeof detail.byteLength === "number" && detail.byteLength >= 0 ? detail.byteLength : 0;
        let b64 = "";
        if (typeof detail.b64 === "string") {
          if (expectedBytes > 0 && !detail.b64.length) {
            throw new Error(`Empty base64 chunk (expected ${expectedBytes} bytes)`);
          }
          b64 = detail.b64;
        } else {
          const bytes = extractChunkBytes(detail.buffer);
          if (expectedBytes > 0 && bytes.byteLength !== expectedBytes) {
            throw new Error(`Chunk transfer mismatch (${bytes.byteLength}/${expectedBytes} bytes)`);
          }
          b64 = bytes.length ? bytesToBase64(bytes) : "";
        }
        port.postMessage({
          type: "chunk",
          saveId,
          seq: detail.seq,
          b64,
        });
      } catch (err) {
        activeSavePorts.delete(saveId);
        try { port.disconnect(); } catch {}
        emitToMain("save-blob-done", { saveId, ok: false, error: err?.message || "Chunk relay failed" });
      }
      return;
    }

    if (type === "save-blob-end") {
      const saveId = String(detail.saveId || "");
      const port = activeSavePorts.get(saveId);
      if (!port) return;
      try {
        port.postMessage({
          type: "end",
          saveId,
          expectedSize: typeof detail.expectedSize === "number" && detail.expectedSize >= 0 ? detail.expectedSize : 0,
        });
      } catch (err) {
        activeSavePorts.delete(saveId);
        try { port.disconnect(); } catch {}
        emitToMain("save-blob-done", { saveId, ok: false, error: err?.message || "End relay failed" });
      }
    }
  });

  window.addEventListener("tmd:request-recent", () => {
    if (!api?.runtime?.id) return;
    try {
      api?.storage?.local?.get(RECENT_KEY)?.then?.((data) => {
        emitRecentDownloads(data?.[RECENT_KEY]);
      })?.catch?.(() => {});
    } catch {}
  });

  window.addEventListener("tmd:clear-recent", () => {
    try {
      api?.runtime?.sendMessage({ type: "lgh:clear-recent-downloads" })?.catch?.(() => {});
    } catch {}
  });

  window.addEventListener("tmd:show-download", (event) => {
    const downloadId = event?.detail?.downloadId;
    if (typeof downloadId !== "number") return;
    try {
      api?.runtime?.sendMessage({ type: "lgh:show-download", downloadId })?.catch?.(() => {});
    } catch {}
  });

  window.addEventListener("tmd:set-theme", (event) => {
    const next = event?.detail?.theme;
    if (!isValidTheme(next)) return;
    applyTheme(next);
    try {
      api?.storage?.local?.set({ [THEME_KEY]: next })?.catch?.(() => {});
    } catch {
      // Ignore storage errors.
    }
  });

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", async () => {
    try {
      const data = await api?.storage?.local?.get(THEME_KEY);
      if (!isValidTheme(data?.[THEME_KEY])) {
        applyTheme(getSystemTheme());
      }
    } catch {
      // Ignore storage errors.
    }
  });
})();
