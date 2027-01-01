/**
 * Mega Grab — Extension Local Bridge Client (HTTP Companion + Native Messaging Fallback)
 *
 * Connects to the persistent local HTTP companion server (`http://127.0.0.1:17890`)
 * when available, and falls back to `runtime.connectNative("com.megagrab.bridge")`
 * for Chrome MV3 and Firefox MV2 background contexts (`globalThis.__LGH_BRIDGE_CLIENT__`).
 *
 * Design:
 * - Prefers persistent HTTP companion so Chrome MV3 service worker suspension never
 *   kills active `N_m3u8DL-RE` downloads and unpacked ID changes never break pairing.
 * - Falls back seamlessly to Native Messaging when the HTTP server is not running.
 * - Propagates structured `BINARY_NOT_FOUND` and `BRIDGE_NOT_INSTALLED` states.
 */

(() => {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_BRIDGE_CLIENT__) return;

  const api = globalThis.browser ?? globalThis.chrome;
  const PROTO = globalThis.__LGH_BRIDGE_PROTO__ || null;
  const HOST_NAME = PROTO?.BRIDGE_HOST_NAME || "com.megagrab.bridge";
  const DEFAULT_HTTP_BASE = "http://127.0.0.1:17890";
  const HTTP_POLL_INTERVAL_MS = 800;
  const MSG = PROTO?.MSG_TYPES || {
    PING: "PING",
    PONG: "PONG",
    DOWNLOAD_REQUEST: "DOWNLOAD_REQUEST",
    CANCEL_REQUEST: "CANCEL_REQUEST",
    DRY_RUN_REQUEST: "DRY_RUN_REQUEST",
    ACK: "ACK",
    PROGRESS: "PROGRESS",
    STDERR: "STDERR",
    DONE: "DONE",
    ERROR: "ERROR",
    BINARY_NOT_FOUND: "BINARY_NOT_FOUND",
  };

  let httpBase = DEFAULT_HTTP_BASE;
  let transportMode = "none"; // "http" | "native" | "none"
  let nativePort = null;
  let idleTimer = null;
  let reqCounter = 0;

  // requestId -> { resolve, reject, timer }
  const pendingRpcs = new Map();
  // taskId -> onEvent callback (Native Messaging)
  const taskListeners = new Map();
  // taskId -> { timer, onEvent, cancelled, lastPercent, lastPhase } (HTTP polling)
  const httpTasks = new Map();

  let lastStatus = {
    checked: false,
    connected: false,
    transport: "none",
    binaryFound: true,
    binaryPath: "",
    ffmpegFound: false,
    mkvmergeFound: false,
    defaultSaveDir: "",
    hostVersion: "",
    code: "",
    error: "",
    checkedAt: 0,
  };

  async function httpJson(pathname, { method = "GET", body = null, timeoutMs = 2000 } = {}) {
    if (typeof fetch !== "function") {
      throw new Error("fetch unavailable");
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const init = {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        ...(body ? { body: JSON.stringify(body) } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      };
      const res = await fetch(`${httpBase}${pathname}`, init);
      let data = null;
      try { data = await res.json(); } catch {}
      return { ok: res.ok, status: res.status, data };
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  async function pingHttp() {
    try {
      const res = await httpJson("/status", { method: "GET", timeoutMs: 1500 });
      if (!res.ok || !res.data || res.data.status !== "ok") return null;
      const d = res.data;
      transportMode = "http";
      lastStatus = {
        checked: true,
        connected: true,
        transport: "http",
        binaryFound: Boolean(d.binaryFound),
        binaryPath: d.binaryPath || "",
        ffmpegFound: Boolean(d.ffmpegFound),
        mkvmergeFound: Boolean(d.mkvmergeFound),
        defaultSaveDir: d.defaultSaveDir || "",
        hostVersion: d.hostVersion || "",
        code: d.binaryFound ? "" : MSG.BINARY_NOT_FOUND,
        error: d.binaryFound ? "" : (d.message || "N_m3u8DL-RE binary not found"),
        checkedAt: Date.now(),
      };
      return {
        ok: true,
        connected: true,
        transport: "http",
        binaryFound: Boolean(d.binaryFound),
        binaryPath: d.binaryPath || "",
        ffmpegFound: Boolean(d.ffmpegFound),
        mkvmergeFound: Boolean(d.mkvmergeFound),
        defaultSaveDir: d.defaultSaveDir || "",
        hostVersion: d.hostVersion || "",
        code: d.binaryFound ? "" : MSG.BINARY_NOT_FOUND,
        error: d.binaryFound ? "" : (d.message || "N_m3u8DL-RE binary not found"),
      };
    } catch {
      return null;
    }
  }

  function stopHttpTask(taskId) {
    const entry = httpTasks.get(taskId);
    if (!entry) return;
    if (entry.timer !== null) clearTimeout(entry.timer);
    httpTasks.delete(taskId);
  }

  function startHttpPoll(taskId, onEvent) {
    const entry = httpTasks.get(taskId);
    if (!entry) return;

    const pollOnce = async () => {
      const cur = httpTasks.get(taskId);
      if (!cur || cur.cancelled) return;
      try {
        const res = await httpJson(`/download/status?id=${encodeURIComponent(taskId)}`, {
          method: "GET",
          timeoutMs: 3000,
        });
        if (!httpTasks.has(taskId)) return;
        if (!res.ok || !res.data) {
          cur.consecutiveErrors = (cur.consecutiveErrors || 0) + 1;
          if (cur.consecutiveErrors >= 5) {
            stopHttpTask(taskId);
            try {
              onEvent?.({
                type: MSG.ERROR,
                taskId,
                code: "BRIDGE_DISCONNECTED",
                message: "Lost connection to local HTTP bridge.",
              });
            } catch {}
            return;
          }
        } else {
          cur.consecutiveErrors = 0;
          const st = res.data;
          if (st.state === "running" || st.state === "queued") {
            const changed = st.percent !== cur.lastPercent || st.phase !== cur.lastPhase || st.speedText !== cur.lastSpeed;
            if (changed && st.state === "running") {
              cur.lastPercent = st.percent;
              cur.lastPhase = st.phase;
              cur.lastSpeed = st.speedText;
              try {
                onEvent?.({
                  type: MSG.PROGRESS,
                  taskId,
                  percent: typeof st.percent === "number" ? st.percent : 0,
                  speedText: st.speedText || "",
                  etaText: st.etaText || "",
                  doneSegments: st.doneSegments || 0,
                  totalSegments: st.totalSegments || 0,
                  phase: st.phase || "downloading",
                });
              } catch {}
            }
          } else if (st.state === "done") {
            stopHttpTask(taskId);
            try {
              onEvent?.({
                type: MSG.DONE,
                taskId,
                ok: true,
                exitCode: 0,
                fileName: st.fileName || "",
                outputPath: st.outputPath || "",
              });
            } catch {}
            return;
          } else if (st.state === "cancelled" || st.state === "error") {
            stopHttpTask(taskId);
            try {
              onEvent?.({
                type: MSG.ERROR,
                taskId,
                code: st.errorCode || (st.state === "cancelled" ? "CANCELLED" : "PROCESS_FAILED"),
                message: st.error || (st.state === "cancelled" ? "Download cancelled." : "Download failed."),
              });
            } catch {}
            return;
          }
        }
      } catch {
        const latest = httpTasks.get(taskId);
        if (!latest) return;
        latest.consecutiveErrors = (latest.consecutiveErrors || 0) + 1;
        if (latest.consecutiveErrors >= 5) {
          stopHttpTask(taskId);
          try {
            onEvent?.({
              type: MSG.ERROR,
              taskId,
              code: "BRIDGE_DISCONNECTED",
              message: "Lost connection to local HTTP bridge.",
            });
          } catch {}
          return;
        }
      }
      const stillActive = httpTasks.get(taskId);
      if (stillActive && !stillActive.cancelled) {
        stillActive.timer = setTimeout(pollOnce, HTTP_POLL_INTERVAL_MS);
      }
    };

    entry.timer = setTimeout(pollOnce, HTTP_POLL_INTERVAL_MS);
  }

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleDisconnect() {
    clearIdleTimer();
    if (pendingRpcs.size > 0 || taskListeners.size > 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (pendingRpcs.size === 0 && taskListeners.size === 0 && nativePort) {
        try { nativePort.disconnect(); } catch {}
        nativePort = null;
      }
    }, 15000);
  }

  function failAllPending(code, message) {
    for (const [reqId, entry] of pendingRpcs.entries()) {
      clearTimeout(entry.timer);
      pendingRpcs.delete(reqId);
      entry.resolve({ ok: false, code, error: message });
    }
    for (const [taskId, onEvent] of taskListeners.entries()) {
      taskListeners.delete(taskId);
      try {
        onEvent({ type: MSG.ERROR, taskId, code, message });
      } catch {}
    }
  }

  function handleNativeMessage(msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.requestId && pendingRpcs.has(msg.requestId)) {
      const entry = pendingRpcs.get(msg.requestId);
      clearTimeout(entry.timer);
      pendingRpcs.delete(msg.requestId);
      if (msg.type === MSG.PONG) {
        lastStatus = {
          checked: true,
          connected: true,
          binaryFound: Boolean(msg.binaryFound),
          binaryPath: msg.binaryPath || "",
          ffmpegFound: Boolean(msg.ffmpegFound),
          defaultSaveDir: msg.defaultSaveDir || "",
          hostVersion: msg.hostVersion || "",
          code: msg.binaryFound ? "" : MSG.BINARY_NOT_FOUND,
          error: msg.binaryFound ? "" : (msg.message || "N_m3u8DL-RE binary not found"),
          checkedAt: Date.now(),
        };
      } else if (msg.type === MSG.BINARY_NOT_FOUND || msg.code === MSG.BINARY_NOT_FOUND) {
        lastStatus = {
          ...lastStatus,
          checked: true,
          connected: true,
          binaryFound: false,
          code: MSG.BINARY_NOT_FOUND,
          error: msg.message || "N_m3u8DL-RE binary not found",
          checkedAt: Date.now(),
        };
      }
      entry.resolve(msg);
      scheduleIdleDisconnect();
      return;
    }

    if (msg.type === MSG.BINARY_NOT_FOUND || msg.code === MSG.BINARY_NOT_FOUND) {
      lastStatus = {
        ...lastStatus,
        checked: true,
        connected: true,
        binaryFound: false,
        code: MSG.BINARY_NOT_FOUND,
        error: msg.message || "N_m3u8DL-RE binary not found",
        checkedAt: Date.now(),
      };
    }

    if (msg.taskId && taskListeners.has(msg.taskId)) {
      const listener = taskListeners.get(msg.taskId);
      try {
        listener(msg);
      } catch {}
      if (
        msg.type === MSG.DONE ||
        msg.type === MSG.ERROR ||
        msg.type === MSG.BINARY_NOT_FOUND
      ) {
        taskListeners.delete(msg.taskId);
        scheduleIdleDisconnect();
      }
    }
  }

  function ensurePort() {
    if (nativePort) return { ok: true, port: nativePort };
    if (!api?.runtime?.connectNative) {
      const err = "Native Messaging API is unavailable in this browser context.";
      lastStatus = {
        ...lastStatus,
        checked: true,
        connected: false,
        code: "BRIDGE_UNSUPPORTED",
        error: err,
        checkedAt: Date.now(),
      };
      return { ok: false, code: "BRIDGE_UNSUPPORTED", error: err };
    }

    try {
      const port = api.runtime.connectNative(HOST_NAME);
      port.onMessage.addListener(handleNativeMessage);
      port.onDisconnect.addListener(() => {
        const lastErr = api.runtime.lastError?.message || "";
        if (nativePort === port) nativePort = null;
        clearIdleTimer();
        const notInstalled = /not found|not specified|forbidden|cannot start|no such native/i.test(lastErr);
        const code = notInstalled ? "BRIDGE_NOT_INSTALLED" : "BRIDGE_DISCONNECTED";
        const message = lastErr || "Native Messaging host disconnected.";
        if (lastErr) {
          lastStatus = {
            ...lastStatus,
            checked: true,
            connected: false,
            code,
            error: message,
            checkedAt: Date.now(),
          };
        }
        failAllPending(code, message);
      });
      nativePort = port;
      clearIdleTimer();
      return { ok: true, port };
    } catch (err) {
      const message = err?.message || "Failed to connect to Native Messaging host.";
      lastStatus = {
        ...lastStatus,
        checked: true,
        connected: false,
        code: "BRIDGE_NOT_INSTALLED",
        error: message,
        checkedAt: Date.now(),
      };
      return { ok: false, code: "BRIDGE_NOT_INSTALLED", error: message };
    }
  }

  function sendRpc(payload, timeoutMs = 6000) {
    const conn = ensurePort();
    if (!conn.ok) return Promise.resolve({ ok: false, code: conn.code, error: conn.error });
    const requestId = `rpc_${Date.now().toString(36)}_${++reqCounter}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingRpcs.delete(requestId);
        scheduleIdleDisconnect();
        resolve({ ok: false, code: "BRIDGE_TIMEOUT", error: "Bridge host did not respond in time." });
      }, timeoutMs);
      pendingRpcs.set(requestId, { resolve, timer });
      try {
        conn.port.postMessage({ ...payload, requestId, protocolVersion: PROTO?.PROTOCOL_VERSION || 1 });
      } catch (err) {
        clearTimeout(timer);
        pendingRpcs.delete(requestId);
        resolve({ ok: false, code: "BRIDGE_SEND_FAILED", error: err?.message || "Failed to post message to bridge." });
      }
    });
  }

  async function ping() {
    const httpRes = await pingHttp();
    if (httpRes) return httpRes;

    const res = await sendRpc({ type: MSG.PING }, 5000);
    if (res?.type === MSG.PONG) {
      transportMode = "native";
      lastStatus = { ...lastStatus, transport: "native" };
      return {
        ok: true,
        connected: true,
        transport: "native",
        binaryFound: Boolean(res.binaryFound),
        binaryPath: res.binaryPath || "",
        ffmpegFound: Boolean(res.ffmpegFound),
        defaultSaveDir: res.defaultSaveDir || "",
        hostVersion: res.hostVersion || "",
        code: res.binaryFound ? "" : MSG.BINARY_NOT_FOUND,
        error: res.binaryFound ? "" : (res.message || "N_m3u8DL-RE binary not found"),
      };
    }
    transportMode = "none";
    lastStatus = { ...lastStatus, transport: "none" };
    return {
      ok: false,
      connected: false,
      transport: "none",
      binaryFound: lastStatus.binaryFound,
      binaryPath: "",
      ffmpegFound: false,
      defaultSaveDir: "",
      hostVersion: "",
      code: res?.code || "BRIDGE_NOT_INSTALLED",
      error: res?.error || res?.message || "Local Bridge host is not installed.",
    };
  }

  async function dryRun(requestPayload) {
    if (transportMode === "http") {
      try {
        const res = await httpJson("/dry-run", { method: "POST", body: requestPayload, timeoutMs: 5000 });
        if (res.data) return res.data;
      } catch {}
    }
    return sendRpc({ type: MSG.DRY_RUN_REQUEST, ...requestPayload }, 5000);
  }

  function dispatchNativeDownload(requestPayload, taskId, onEvent) {
    const conn = ensurePort();
    if (!conn.ok) {
      return { ok: false, code: conn.code, error: conn.error };
    }
    if (typeof onEvent === "function") {
      taskListeners.set(taskId, onEvent);
    }
    try {
      conn.port.postMessage({
        type: MSG.DOWNLOAD_REQUEST,
        protocolVersion: PROTO?.PROTOCOL_VERSION || 1,
        ...requestPayload,
        taskId,
      });
      transportMode = "native";
      return { ok: true, taskId };
    } catch (err) {
      taskListeners.delete(taskId);
      scheduleIdleDisconnect();
      return { ok: false, code: "BRIDGE_SEND_FAILED", error: err?.message || "Bridge send failed." };
    }
  }

  function dispatchDownload(requestPayload, onEvent) {
    const taskId = requestPayload.taskId || `re_${Date.now().toString(36)}_${++reqCounter}`;

    if (transportMode === "http" || (transportMode === "none" && !api?.runtime?.connectNative)) {
      const entry = {
        timer: null,
        onEvent,
        cancelled: false,
        lastPercent: -1,
        lastPhase: "",
        lastSpeed: "",
        consecutiveErrors: 0,
      };
      httpTasks.set(taskId, entry);

      httpJson("/download", {
        method: "POST",
        body: { ...requestPayload, taskId, protocolVersion: PROTO?.PROTOCOL_VERSION || 1 },
        timeoutMs: 8000,
      }).then((res) => {
        if (!httpTasks.has(taskId)) return;
        const d = res.data || {};
        if (!res.ok || d.accepted === false) {
          stopHttpTask(taskId);
          const isBinMissing = d.code === MSG.BINARY_NOT_FOUND || res.status === 422;
          if (isBinMissing) {
            lastStatus = {
              ...lastStatus,
              checked: true,
              connected: true,
              transport: "http",
              binaryFound: false,
              code: MSG.BINARY_NOT_FOUND,
              error: d.error || d.message || "N_m3u8DL-RE binary not found",
              checkedAt: Date.now(),
            };
          }
          try {
            onEvent?.({
              type: isBinMissing ? MSG.BINARY_NOT_FOUND : MSG.ERROR,
              taskId,
              code: isBinMissing ? MSG.BINARY_NOT_FOUND : (d.code || "BRIDGE_ERROR"),
              message: d.error || d.message || "Bridge download rejected.",
            });
          } catch {}
          return;
        }
        try {
          onEvent?.({
            type: MSG.ACK,
            taskId,
            accepted: true,
            queued: Boolean(d.queued),
            ...(typeof d.position === "number" ? { position: d.position } : {}),
          });
        } catch {}
        startHttpPoll(taskId, onEvent);
      }).catch(() => {
        if (!httpTasks.has(taskId)) return;
        stopHttpTask(taskId);
        // HTTP server unreachable — fall back to Native Messaging
        const fallback = dispatchNativeDownload(requestPayload, taskId, onEvent);
        if (!fallback.ok) {
          try {
            onEvent?.({
              type: MSG.ERROR,
              taskId,
              code: fallback.code || "BRIDGE_NOT_INSTALLED",
              message: fallback.error || "Local Bridge host is not running.",
            });
          } catch {}
        }
      });

      return { ok: true, taskId };
    }

    return dispatchNativeDownload(requestPayload, taskId, onEvent);
  }

  function cancelTask(taskId) {
    if (!taskId) return { ok: false, code: "INVALID_TASK_ID" };
    if (httpTasks.has(taskId)) {
      const entry = httpTasks.get(taskId);
      entry.cancelled = true;
      stopHttpTask(taskId);
      httpJson("/download/cancel", { method: "POST", body: { taskId }, timeoutMs: 3000 }).catch(() => {});
      return { ok: true };
    }
    if (!nativePort) return { ok: false, code: "NOT_CONNECTED" };
    try {
      nativePort.postMessage({
        type: MSG.CANCEL_REQUEST,
        protocolVersion: PROTO?.PROTOCOL_VERSION || 1,
        taskId,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, code: "BRIDGE_SEND_FAILED", error: err?.message || "Cancel send failed." };
    }
  }

  function getStatus() {
    return { ...lastStatus };
  }

  function getActiveCount() {
    return taskListeners.size + httpTasks.size;
  }

  function setHttpBase(url) {
    if (typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d+/.test(url)) {
      httpBase = url.replace(/\/+$/, "");
    }
  }

  async function testTool(tool, customPath = "") {
    try {
      const res = await httpJson("/tools/test", {
        method: "POST",
        body: { tool, path: customPath },
        timeoutMs: 6000,
      });
      return res.data || { ok: false, error: "HTTP companion unreachable" };
    } catch (err) {
      return { ok: false, error: err?.message || "HTTP companion unreachable" };
    }
  }

  async function installTool(tool) {
    try {
      const res = await httpJson("/tools/install", {
        method: "POST",
        body: { tool },
        timeoutMs: 5000,
      });
      return res.data || { state: "error", error: "HTTP companion unreachable" };
    } catch (err) {
      return { state: "error", error: err?.message || "HTTP companion unreachable" };
    }
  }

  async function getToolInstallStatus(tool) {
    try {
      const res = await httpJson(`/tools/install/status?tool=${encodeURIComponent(tool)}`, {
        method: "GET",
        timeoutMs: 3000,
      });
      return res.data || { state: "idle", progress: 0 };
    } catch (err) {
      return { state: "error", error: err?.message || "HTTP companion unreachable" };
    }
  }

  globalThis.__LGH_BRIDGE_CLIENT__ = Object.freeze({
    HOST_NAME,
    DEFAULT_HTTP_BASE,
    ping,
    dryRun,
    dispatchDownload,
    cancelTask,
    getStatus,
    getActiveCount,
    setHttpBase,
    testTool,
    installTool,
    getToolInstallStatus,
  });
})();
