/**
 * Mega Grab — ISOLATED World Content Bridge
 *
 * Bridges the page's MAIN world (engine.js & ui.js) with background.js:
 * - Syncs editorial light/dark theme (html[data-lgh-theme]) & settings
 * - Relays detected HLS/video streams, download commands, and task progress
 * - Opens streaming Port connections to background.js for CORS/Referer-bypassed fetches
 */

(() => {
  "use strict";

  const INIT_GUARD = Symbol.for("lgh:bridge-initialized");
  if (globalThis[INIT_GUARD]) return;
  globalThis[INIT_GUARD] = true;

  const api = globalThis.browser ?? globalThis.chrome;
  const THEME_KEY = "lgh_theme";
  const SETTINGS_KEY = "lgh_settings";
  const CH_TO_ISOLATED = "lgh:main->iso";
  const CH_TO_MAIN = "lgh:iso->main";

  const root = document.documentElement;
  const isFirefox = /\bFirefox\//i.test(navigator.userAgent || "");
  const activeProxyPorts = new Map();
  const activeSavePorts = new Map();

  function bytesToBase64(bytes) {
    const CHUNK = 0x8000;
    const parts = [];
    for (let i = 0; i < bytes.length; i += CHUNK) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK)));
    }
    return btoa(parts.join(""));
  }

  // Firefox ISOLATED content scripts receive MAIN-world ArrayBuffers via Xray
  // wrappers, where `value instanceof ArrayBuffer` is false across realms.
  function extractChunkBytes(value) {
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
  }

  const isValidTheme = (v) => v === "light" || v === "dark";
  const getSystemTheme = () =>
    window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";

  function emitToMain(type, detail = {}) {
    window.postMessage({ __lghChannel: CH_TO_MAIN, type, detail }, "*");
  }

  function applyTheme(theme) {
    const resolved = isValidTheme(theme) ? theme : getSystemTheme();
    if (root && root.dataset.lghTheme !== resolved) {
      root.dataset.lghTheme = resolved;
    }
    emitToMain("theme-changed", { theme: resolved });
  }

  // Apply system theme immediately before async storage resolves
  applyTheme(getSystemTheme());

  // Perform handshake with background worker to confirm tab allowlist & initial state
  async function initHandshake() {
    try {
      const state = await api.runtime.sendMessage({
        type: "lgh:frame-init",
        frameUrl: location.href,
      });
      if (!state) return;

      if (isValidTheme(state.theme)) {
        applyTheme(state.theme);
      } else {
        try {
          const stored = await api.storage.local.get(THEME_KEY);
          if (isValidTheme(stored?.[THEME_KEY])) applyTheme(stored[THEME_KEY]);
        } catch {}
      }

      emitToMain("init-state", {
        allowed: Boolean(state.allowed),
        isTop: Boolean(state.isTop),
        frameId: state.frameId ?? 0,
        theme: isValidTheme(state.theme) ? state.theme : getSystemTheme(),
        settings: {
          prefetchEnabled: state.settings?.prefetchEnabled !== false,
          remuxMp4: state.settings?.remuxMp4 !== false,
          downloadSubtitles: state.settings?.downloadSubtitles !== false,
          organizeFolders: !isFirefox && state.settings?.organizeFolders !== false,
          autoSave: !isFirefox && state.settings?.autoSave !== false,
        },
        streams: Array.isArray(state.streams) ? state.streams : [],
        tasks: Array.isArray(state.tasks) ? state.tasks : [],
      });
    } catch {
      // Background waking up; retry once shortly
      setTimeout(async () => {
        try {
          const state = await api.runtime.sendMessage({
            type: "lgh:frame-init",
            frameUrl: location.href,
          });
          if (state) {
            if (isValidTheme(state.theme)) applyTheme(state.theme);
            emitToMain("init-state", state);
          }
        } catch {}
      }, 150);
    }
  }

  initHandshake();

  // Watch live theme & settings updates from popup
  api.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes[THEME_KEY]) {
      const next = changes[THEME_KEY].newValue;
      applyTheme(isValidTheme(next) ? next : getSystemTheme());
    }
    if (changes[SETTINGS_KEY]) {
      const next = changes[SETTINGS_KEY].newValue;
      emitToMain("settings-changed", {
        settings: {
          prefetchEnabled: next?.prefetchEnabled !== false,
          remuxMp4: next?.remuxMp4 !== false,
          downloadSubtitles: next?.downloadSubtitles !== false,
          organizeFolders: !isFirefox && next?.organizeFolders !== false,
          autoSave: !isFirefox && next?.autoSave !== false,
        },
      });
    }
  });

  window.matchMedia?.("(prefers-color-scheme: dark)")?.addEventListener?.("change", async () => {
    try {
      const data = await api.storage.local.get(THEME_KEY);
      if (!isValidTheme(data?.[THEME_KEY])) {
        applyTheme(getSystemTheme());
      }
    } catch {}
  });

  // Listen for background -> frame messages (stream updates, task progress, download commands)
  api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return false;

    if (
      msg.type === "lgh:streams-changed" ||
      msg.type === "lgh:task-updated" ||
      msg.type === "lgh:tasks-changed" ||
      msg.type === "lgh:bridge-status" ||
      msg.type === "lgh:exec-download" ||
      msg.type === "lgh:exec-cancel" ||
      msg.type === "lgh:exec-pause" ||
      msg.type === "lgh:exec-resume" ||
      msg.type === "lgh:exec-player-cmd"
    ) {
      emitToMain(msg.type, msg);
      sendResponse?.({ ok: true });
      return false;
    }
    return false;
  });

  // Listen for MAIN world -> ISOLATED bridge messages
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__lghChannel !== CH_TO_ISOLATED) return;

    const { type, detail = {} } = data;

    if (type === "request-init") {
      initHandshake();
      return;
    }

    if (type === "set-theme") {
      if (isValidTheme(detail.theme)) {
        applyTheme(detail.theme);
        try {
          api.storage.local.set({ [THEME_KEY]: detail.theme })?.catch?.(() => {});
        } catch {}
      }
      return;
    }

    if (type === "set-settings") {
      if (detail.settings && typeof detail.settings === "object") {
        try {
          api.runtime.sendMessage({
            type: "lgh:popup-set-settings",
            settings: detail.settings,
          })?.catch?.(() => {});
        } catch {}
      }
      return;
    }

    if (type === "register-download-route") {
      try {
        api.runtime.sendMessage({
          type: "lgh:register-download-route",
          url: detail.url || "",
          fileName: detail.fileName || "",
          folder: detail.folder || "",
        })?.then?.(() => {
          if (detail.routeId) emitToMain("download-route-ack", { routeId: detail.routeId });
        })?.catch?.(() => {
          if (detail.routeId) emitToMain("download-route-ack", { routeId: detail.routeId });
        });
      } catch {
        if (detail.routeId) emitToMain("download-route-ack", { routeId: detail.routeId });
      }
      return;
    }

    if (type === "save-blob-start") {
      const saveId = String(detail.saveId || "");
      if (!saveId) return;
      (async () => {
        try {
          const prep = await api.runtime.sendMessage({ type: "lgh:prepare-silent-download" });
          if (!prep?.ok || !prep.portName) {
            emitToMain("save-blob-done", { saveId, ok: false, error: prep?.error || "Silent download unavailable" });
            return;
          }
          const port = api.runtime.connect({ name: prep.portName });
          let settled = false;
          let started = false;

          const finish = (ok, error = "") => {
            if (settled) return;
            settled = true;
            clearTimeout(startTimer);
            activeSavePorts.delete(saveId);
            try { port.disconnect(); } catch {}
            emitToMain("save-blob-done", { saveId, ok, error });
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
              finish(Boolean(msg.ok), msg.error || "");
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
      return;
    }

    if (type === "stream-upsert") {
      try {
        api.runtime.sendMessage({
          type: "lgh:stream-upsert",
          stream: detail.stream,
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "task-upsert") {
      try {
        api.runtime.sendMessage({
          type: "lgh:task-upsert",
          task: detail.task,
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "task-dismiss") {
      try {
        api.runtime.sendMessage({
          type: "lgh:task-dismiss",
          taskId: detail.taskId,
          clearFinished: Boolean(detail.clearFinished),
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "trigger-download") {
      try {
        api.runtime.sendMessage({
          type: "lgh:trigger-download",
          streamKey: detail.streamKey || null,
          variantId: detail.variantId || null,
          includeAudio: detail.includeAudio !== false,
          downloadSubtitle: Boolean(detail.downloadSubtitle),
          subtitleUrl: detail.subtitleUrl || null,
          subtitleLang: detail.subtitleLang || "",
          subtitleExt: detail.subtitleExt || "vtt",
          customTitle: detail.customTitle || "",
          queued: Boolean(detail.queued),
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "pause-download" || type === "resume-download") {
      try {
        api.runtime.sendMessage({
          type: type === "pause-download" ? "lgh:pause-download" : "lgh:resume-download",
          taskId: detail.taskId,
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "pause-all" || type === "resume-all") {
      try {
        api.runtime.sendMessage({
          type: type === "pause-all" ? "lgh:pause-all" : "lgh:resume-all",
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "cancel-download") {
      try {
        api.runtime.sendMessage({
          type: "lgh:cancel-download",
          taskId: detail.taskId,
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "bridge-ping") {
      try {
        api.runtime.sendMessage({ type: "lgh:bridge-ping" })
          ?.then?.((res) => {
            if (res) emitToMain("lgh:bridge-status", { status: res });
          })
          ?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "bridge-download") {
      try {
        api.runtime.sendMessage({
          type: "lgh:bridge-download",
          streamKey: detail.streamKey || null,
          variantId: detail.variantId || null,
          url: detail.url || "",
          headers: detail.headers || null,
          keyMaterial: detail.keyMaterial || "",
          downloadSubtitle: typeof detail.downloadSubtitle === "boolean" ? detail.downloadSubtitle : undefined,
          customTitle: detail.customTitle || "",
        })?.then?.((res) => {
          emitToMain("lgh:bridge-result", res || { ok: false });
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "bridge-cancel") {
      try {
        api.runtime.sendMessage({
          type: "lgh:bridge-cancel",
          taskId: detail.taskId,
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    if (type === "player-cmd") {
      try {
        api.runtime.sendMessage({
          type: "lgh:player-cmd",
          action: detail.action,
          frameId: detail.frameId,
          loopFrom: detail.loopFrom,
          loopTo: detail.loopTo,
          active: detail.active,
        })?.then?.((res) => {
          if (res) emitToMain("lgh:player-cmd-result", { action: detail.action, ...res });
        })?.catch?.(() => {});
      } catch {}
      return;
    }

    // Streaming CORS & Referer proxy request from engine.js
    if (type === "proxy-fetch") {
      const { requestId, url, referer, responseType, headers } = detail;
      if (!requestId || !url) return;

      try {
        const port = api.runtime.connect({ name: "lgh-proxy-stream" });
        activeProxyPorts.set(requestId, port);

        const cleanup = () => {
          activeProxyPorts.delete(requestId);
          try { port.disconnect(); } catch {}
        };

        port.onMessage.addListener((msg) => {
          if (msg.type === "text") {
            emitToMain("proxy-response", {
              requestId,
              kind: "text",
              status: msg.status,
              contentType: msg.contentType,
              text: msg.text,
            });
            cleanup();
          } else if (msg.type === "meta") {
            emitToMain("proxy-response", {
              requestId,
              kind: "meta",
              status: msg.status,
              contentType: msg.contentType,
              contentRange: msg.contentRange,
              total: msg.total,
            });
          } else if (msg.type === "chunk") {
            // Decode base64 to Uint8Array here and transfer ArrayBuffer zero-copy to MAIN world!
            const binary = atob(msg.b64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            window.postMessage(
              {
                __lghChannel: CH_TO_MAIN,
                type: "proxy-response",
                detail: {
                  requestId,
                  kind: "chunk",
                  buffer: bytes.buffer,
                  loaded: msg.loaded,
                  total: msg.total,
                },
              },
              "*",
              [bytes.buffer]
            );
          } else if (msg.type === "end") {
            emitToMain("proxy-response", {
              requestId,
              kind: "end",
              loaded: msg.loaded,
              total: msg.total,
            });
            cleanup();
          } else if (msg.type === "error") {
            emitToMain("proxy-response", {
              requestId,
              kind: "error",
              status: msg.status,
              aborted: Boolean(msg.aborted),
              message: msg.message || "Proxy fetch failed",
            });
            cleanup();
          }
        });

        port.onDisconnect.addListener(() => {
          if (activeProxyPorts.has(requestId)) {
            activeProxyPorts.delete(requestId);
            emitToMain("proxy-response", {
              requestId,
              kind: "error",
              message: "Background proxy disconnected",
            });
          }
        });

        port.postMessage({
          type: "fetch",
          url,
          referer: referer || location.href,
          responseType: responseType || "arraybuffer",
          headers: headers || {},
        });
      } catch (err) {
        emitToMain("proxy-response", {
          requestId,
          kind: "error",
          message: err?.message || "Failed to connect proxy",
        });
      }
      return;
    }

    if (type === "proxy-abort") {
      const { requestId } = detail;
      const port = activeProxyPorts.get(requestId);
      if (port) {
        activeProxyPorts.delete(requestId);
        try {
          port.postMessage({ type: "abort" });
          port.disconnect();
        } catch {}
      }
    }
  });

  // --- EME hook relay (lgh-eme-hook → background) ---
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.source !== "lgh-eme-hook") return;

    try {
      const runtime = globalThis.browser?.runtime ?? globalThis.chrome?.runtime;
      runtime?.sendMessage?.({
        type: data.type,
        payload: data.payload,
        messageType: data.messageType,
        timestamp: data.timestamp,
      })?.catch?.(() => {});
    } catch {}
  });
})();
