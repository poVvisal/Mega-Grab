/**
 * Mega Grab — Extension Native Messaging Bridge Client
 *
 * Wraps `runtime.connectNative("com.megagrab.bridge")` for Chrome MV3 and
 * Firefox MV2 background contexts (`globalThis.__LGH_BRIDGE_CLIENT__`).
 *
 * Design:
 * - Lazy-connects on first PING / DRY_RUN_REQUEST / DOWNLOAD_REQUEST.
 * - Disconnects automatically when idle (no active tasks or pending RPCs)
 *   so Chrome MV3 service workers can suspend cleanly.
 * - Propagates structured `BINARY_NOT_FOUND` and `BRIDGE_NOT_INSTALLED` states.
 */

(() => {
  "use strict";

  if (typeof globalThis !== "undefined" && globalThis.__LGH_BRIDGE_CLIENT__) return;

  const api = globalThis.browser ?? globalThis.chrome;
  const PROTO = globalThis.__LGH_BRIDGE_PROTO__ || null;
  const HOST_NAME = PROTO?.BRIDGE_HOST_NAME || "com.megagrab.bridge";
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

  let nativePort = null;
  let idleTimer = null;
  let reqCounter = 0;

  // requestId -> { resolve, reject, timer }
  const pendingRpcs = new Map();
  // taskId -> onEvent callback
  const taskListeners = new Map();

  let lastStatus = {
    checked: false,
    connected: false,
    binaryFound: true,
    binaryPath: "",
    ffmpegFound: false,
    defaultSaveDir: "",
    hostVersion: "",
    code: "",
    error: "",
    checkedAt: 0,
  };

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
    const res = await sendRpc({ type: MSG.PING }, 5000);
    if (res?.type === MSG.PONG) {
      return {
        ok: true,
        connected: true,
        binaryFound: Boolean(res.binaryFound),
        binaryPath: res.binaryPath || "",
        ffmpegFound: Boolean(res.ffmpegFound),
        defaultSaveDir: res.defaultSaveDir || "",
        hostVersion: res.hostVersion || "",
        code: res.binaryFound ? "" : MSG.BINARY_NOT_FOUND,
        error: res.binaryFound ? "" : (res.message || "N_m3u8DL-RE binary not found"),
      };
    }
    return {
      ok: false,
      connected: false,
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
    return sendRpc({ type: MSG.DRY_RUN_REQUEST, ...requestPayload }, 5000);
  }

  function dispatchDownload(requestPayload, onEvent) {
    const conn = ensurePort();
    if (!conn.ok) {
      return { ok: false, code: conn.code, error: conn.error };
    }
    const taskId = requestPayload.taskId || `re_${Date.now().toString(36)}_${++reqCounter}`;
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
      return { ok: true, taskId };
    } catch (err) {
      taskListeners.delete(taskId);
      scheduleIdleDisconnect();
      return { ok: false, code: "BRIDGE_SEND_FAILED", error: err?.message || "Bridge send failed." };
    }
  }

  function cancelTask(taskId) {
    if (!taskId || !nativePort) return { ok: false, code: "NOT_CONNECTED" };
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
    return taskListeners.size;
  }

  globalThis.__LGH_BRIDGE_CLIENT__ = Object.freeze({
    HOST_NAME,
    ping,
    dryRun,
    dispatchDownload,
    cancelTask,
    getStatus,
    getActiveCount,
  });
})();
