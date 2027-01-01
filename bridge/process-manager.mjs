/**
 * Mega Grab Bridge — Queued Process Manager for N_m3u8DL-RE
 *
 * Responsibilities:
 * - Binary discovery: N_M3U8DL_RE_PATH -> bridge/bin/ -> PATH (plus ffmpeg check)
 * - Strict filename validation via `sanitizeSaveName()`
 * - FIFO concurrency queue (`maxConcurrent = 2`)
 * - Zero-shell `child_process.spawn` execution with redacted stdout/stderr streaming
 * - Cancellation (queued & running), timeout protection, temp-dir & EOF cleanup
 */

import { spawn, execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  MSG_TYPES,
  sanitizeSaveName,
  validateDownloadRequest,
  buildN_m3u8DLArgs,
  redactArgs,
  collectTaskSecrets,
  redactString,
  formatShellCommand,
  parseProgressLine,
} from "./protocol.mjs";

export { sanitizeSaveName };

const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_BIN_DIR = path.join(BRIDGE_DIR, "bin");
export const DEFAULT_MAX_CONCURRENT = 2;
const DEFAULT_TIMEOUT_MS = 4 * 60 * 60 * 1000; // 4 hours safety guard

function isExistingFile(filePath) {
  try {
    return Boolean(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveExecutable(names, { env = process.env, explicitEnvVar = "", binDir = DEFAULT_BIN_DIR } = {}) {
  const isWin = process.platform === "win32";
  if (explicitEnvVar && env?.[explicitEnvVar]) {
    const candidate = String(env[explicitEnvVar]).trim();
    if (isExistingFile(candidate)) return candidate;
  }

  const exts = isWin
    ? Array.from(new Set([".exe", ".cmd", ".bat", ...(String(env?.PATHEXT || "").split(";").filter(Boolean))]))
    : [""];

  const expandCandidates = (dir) => {
    const list = [];
    for (const base of names) {
      if (path.extname(base)) {
        list.push(path.join(dir, base));
      } else {
        for (const ext of exts) {
          list.push(path.join(dir, `${base}${ext}`));
        }
        if (isWin) list.push(path.join(dir, base));
      }
    }
    return list;
  };

  if (binDir) {
    for (const p of expandCandidates(binDir)) {
      if (isExistingFile(p)) return p;
    }
  }

  const pathEnv = String(env?.PATH || env?.Path || "");
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    for (const p of expandCandidates(dir)) {
      if (isExistingFile(p)) return p;
    }
  }

  return "";
}

export function resolveBinary(opts = {}) {
  return resolveExecutable(["N_m3u8DL-RE"], {
    explicitEnvVar: "N_M3U8DL_RE_PATH",
    ...opts,
  });
}

export function resolveFfmpeg(opts = {}) {
  return resolveExecutable(["ffmpeg"], {
    explicitEnvVar: "FFMPEG_PATH",
    ...opts,
  });
}

export function getDefaultSaveDir() {
  return path.join(os.homedir(), "Downloads", "mega-grab", "video");
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === "win32" && typeof child.pid === "number") {
      execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {
        try { child.kill(); } catch {}
      });
    } else {
      child.kill("SIGTERM");
      const forceTimer = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill("SIGKILL");
        } catch {}
      }, 3000);
      forceTimer.unref?.();
    }
  } catch {
    try { child.kill(); } catch {}
  }
}

function safeRmDir(dirPath) {
  if (!dirPath) return;
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {}
}

export function createProcessManager({
  maxConcurrent = DEFAULT_MAX_CONCURRENT,
  env = process.env,
  binDir = DEFAULT_BIN_DIR,
  defaultSaveDir = getDefaultSaveDir(),
  tmpRoot = path.join(os.tmpdir(), "mega-grab-re"),
  spawnFn = spawn,
} = {}) {
  const concurrencyLimit = Math.max(1, Number.isFinite(maxConcurrent) ? Math.floor(maxConcurrent) : DEFAULT_MAX_CONCURRENT);
  const running = new Map(); // taskId -> RunningEntry
  const queue = [];          // QueuedEntry[]
  let taskSeq = 0;

  function getCapabilities() {
    const binaryPath = resolveBinary({ env, binDir });
    const ffmpegPath = resolveFfmpeg({ env, binDir });
    return {
      binaryFound: Boolean(binaryPath),
      binaryPath,
      ffmpegFound: Boolean(ffmpegPath),
      ffmpegPath,
      hasFfmpeg: Boolean(ffmpegPath),
      defaultSaveDir,
      maxConcurrent: concurrencyLimit,
    };
  }

  function dryRunDownload(rawTask) {
    const caps = getCapabilities();
    const validated = validateDownloadRequest(rawTask);
    if (validated.saveName) {
      sanitizeSaveName(validated.saveName);
    }
    const taskId = validated.taskId || `dry_${Date.now().toString(36)}_${++taskSeq}`;
    const tmpDir = validated.options.tmpDir || path.join(tmpRoot, taskId);
    const args = buildN_m3u8DLArgs(validated, {
      defaultSaveDir: caps.defaultSaveDir,
      defaultTmpDir: tmpDir,
      hasFfmpeg: caps.hasFfmpeg,
    });
    const redactedArgs = redactArgs(args);
    const binaryLabel = caps.binaryPath || "N_m3u8DL-RE";
    const shell = process.platform === "win32" ? "powershell" : "posix";
    return {
      ok: true,
      dryRun: true,
      taskId,
      binary: binaryLabel,
      binaryFound: caps.binaryFound,
      ffmpegFound: caps.ffmpegFound,
      args: redactedArgs,
      command: formatShellCommand(binaryLabel, args, { shell, redact: true }),
    };
  }

  function emitSafe(onEvent, event) {
    try {
      onEvent?.(event);
    } catch {}
  }

  function startEntry(entry) {
    const { taskId, validated, onEvent, secrets } = entry;
    const caps = getCapabilities();

    if (!caps.binaryFound) {
      emitSafe(onEvent, {
        type: MSG_TYPES.BINARY_NOT_FOUND,
        taskId,
        code: MSG_TYPES.BINARY_NOT_FOUND,
        message: "N_m3u8DL-RE binary not found. Place it in bridge/bin/ or set N_M3U8DL_RE_PATH.",
      });
      pumpQueue();
      return;
    }

    const saveDir = validated.options.saveDir || caps.defaultSaveDir;
    const ownsTmpDir = !validated.options.tmpDir;
    const tmpDir = validated.options.tmpDir || path.join(tmpRoot, taskId);

    try {
      fs.mkdirSync(saveDir, { recursive: true });
      fs.mkdirSync(tmpDir, { recursive: true });
    } catch (err) {
      emitSafe(onEvent, {
        type: MSG_TYPES.ERROR,
        taskId,
        code: "DIR_CREATE_FAILED",
        message: redactString(err?.message || "Failed to prepare output/temp directory", secrets),
      });
      pumpQueue();
      return;
    }

    const args = buildN_m3u8DLArgs(validated, {
      defaultSaveDir: saveDir,
      defaultTmpDir: tmpDir,
      hasFfmpeg: caps.hasFfmpeg,
    });

    const child = spawnFn(caps.binaryPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const runState = {
      taskId,
      child,
      onEvent,
      secrets,
      tmpDir: ownsTmpDir ? tmpDir : "",
      cancelled: false,
      timedOut: false,
      settled: false,
      lastStderr: "",
      lastEmitAt: 0,
      lastPhase: "",
      timeoutTimer: null,
    };

    running.set(taskId, runState);

    const timeoutMs = validated.options.timeoutMs > 0 ? validated.options.timeoutMs : DEFAULT_TIMEOUT_MS;
    runState.timeoutTimer = setTimeout(() => {
      if (runState.settled) return;
      runState.timedOut = true;
      killProcessTree(child);
    }, timeoutMs);
    runState.timeoutTimer.unref?.();

    const finish = (finalEvent) => {
      if (runState.settled) return;
      runState.settled = true;
      if (runState.timeoutTimer) clearTimeout(runState.timeoutTimer);
      running.delete(taskId);
      if (runState.tmpDir) safeRmDir(runState.tmpDir);
      emitSafe(onEvent, finalEvent);
      pumpQueue();
    };

    let stdoutBuf = "";
    const handleStdoutChunk = (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r\n|\n|\r/);
      stdoutBuf = lines.pop() || "";
      for (const rawLine of lines) {
        const safeLine = redactString(rawLine, secrets).trim();
        if (!safeLine) continue;
        const parsed = parseProgressLine(safeLine);
        const now = Date.now();
        if (parsed) {
          const important = parsed.phase !== runState.lastPhase || parsed.percent === 100 || (now - runState.lastEmitAt) >= 200;
          if (important) {
            runState.lastEmitAt = now;
            runState.lastPhase = parsed.phase;
            emitSafe(onEvent, {
              type: MSG_TYPES.PROGRESS,
              taskId,
              percent: parsed.percent,
              speedText: parsed.speedText,
              etaText: parsed.etaText,
              doneSegments: parsed.doneSegments,
              totalSegments: parsed.totalSegments,
              phase: parsed.phase,
              line: safeLine,
            });
          }
        }
      }
    };

    let stderrBuf = "";
    const handleStderrChunk = (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const lines = stderrBuf.split(/\r\n|\n|\r/);
      stderrBuf = lines.pop() || "";
      for (const rawLine of lines) {
        const safeLine = redactString(rawLine, secrets).trim();
        if (!safeLine) continue;
        runState.lastStderr = safeLine;
        emitSafe(onEvent, {
          type: MSG_TYPES.STDERR,
          taskId,
          line: safeLine,
        });
      }
    };

    child.stdout?.on("data", handleStdoutChunk);
    child.stderr?.on("data", handleStderrChunk);

    child.on("error", (err) => {
      if (err?.code === "ENOENT") {
        finish({
          type: MSG_TYPES.BINARY_NOT_FOUND,
          taskId,
          code: MSG_TYPES.BINARY_NOT_FOUND,
          message: "N_m3u8DL-RE binary not found. Place it in bridge/bin/ or set N_M3U8DL_RE_PATH.",
        });
        return;
      }
      finish({
        type: MSG_TYPES.ERROR,
        taskId,
        code: err?.code || "SPAWN_ERROR",
        message: redactString(err?.message || "Failed to spawn N_m3u8DL-RE", secrets),
      });
    });

    child.on("close", (code, signal) => {
      // Flush any trailing line buffers
      if (stdoutBuf.trim()) handleStdoutChunk(Buffer.from("\n"));
      if (stderrBuf.trim()) handleStderrChunk(Buffer.from("\n"));

      if (runState.cancelled) {
        finish({
          type: MSG_TYPES.ERROR,
          taskId,
          code: "CANCELLED",
          message: "Download cancelled.",
          exitCode: code,
          signal: signal || null,
        });
        return;
      }
      if (runState.timedOut) {
        finish({
          type: MSG_TYPES.ERROR,
          taskId,
          code: "TIMEOUT",
          message: "Download timed out.",
          exitCode: code,
        });
        return;
      }
      if (code === 0) {
        finish({
          type: MSG_TYPES.DONE,
          taskId,
          ok: true,
          exitCode: 0,
          fileName: validated.saveName || "",
          outputPath: validated.saveName ? path.join(saveDir, validated.saveName) : saveDir,
        });
        return;
      }
      finish({
        type: MSG_TYPES.ERROR,
        taskId,
        code: "PROCESS_FAILED",
        exitCode: code,
        signal: signal || null,
        message: redactString(
          runState.lastStderr || `N_m3u8DL-RE exited abnormally (code ${code ?? "null"})`,
          secrets
        ),
      });
    });
  }

  function pumpQueue() {
    while (running.size < concurrencyLimit && queue.length > 0) {
      const next = queue.shift();
      emitSafe(next.onEvent, {
        type: MSG_TYPES.ACK,
        taskId: next.taskId,
        accepted: true,
        queued: false,
      });
      startEntry(next);
    }
  }

  function spawnDownload(rawTask, onEvent) {
    let validated;
    try {
      validated = validateDownloadRequest(rawTask);
      if (validated.saveName) sanitizeSaveName(validated.saveName);
    } catch (err) {
      const taskId = String(rawTask?.taskId || `re_${Date.now().toString(36)}_${++taskSeq}`);
      emitSafe(onEvent, {
        type: MSG_TYPES.ERROR,
        taskId,
        code: "INVALID_REQUEST",
        message: err?.message || "Invalid download request",
      });
      return { accepted: false, taskId, code: "INVALID_REQUEST" };
    }

    const taskId = validated.taskId || `re_${Date.now().toString(36)}_${++taskSeq}`;
    const caps = getCapabilities();
    if (!caps.binaryFound) {
      emitSafe(onEvent, {
        type: MSG_TYPES.BINARY_NOT_FOUND,
        taskId,
        code: MSG_TYPES.BINARY_NOT_FOUND,
        message: "N_m3u8DL-RE binary not found. Place it in bridge/bin/ or set N_M3U8DL_RE_PATH.",
      });
      return { accepted: false, taskId, code: MSG_TYPES.BINARY_NOT_FOUND };
    }

    const secrets = collectTaskSecrets(validated);
    const entry = { taskId, validated, onEvent, secrets };

    if (running.size >= concurrencyLimit) {
      queue.push(entry);
      emitSafe(onEvent, {
        type: MSG_TYPES.ACK,
        taskId,
        accepted: true,
        queued: true,
        position: queue.length,
      });
      return { accepted: true, taskId, queued: true, position: queue.length };
    }

    emitSafe(onEvent, {
      type: MSG_TYPES.ACK,
      taskId,
      accepted: true,
      queued: false,
    });
    startEntry(entry);
    return { accepted: true, taskId, queued: false };
  }

  function cancel(taskId) {
    const qIdx = queue.findIndex((item) => item.taskId === taskId);
    if (qIdx >= 0) {
      const [removed] = queue.splice(qIdx, 1);
      emitSafe(removed.onEvent, {
        type: MSG_TYPES.ERROR,
        taskId,
        code: "CANCELLED",
        message: "Queued download cancelled.",
      });
      return { ok: true, cancelled: true, wasQueued: true };
    }

    const active = running.get(taskId);
    if (!active) {
      return { ok: false, cancelled: false, code: "TASK_NOT_FOUND" };
    }
    active.cancelled = true;
    killProcessTree(active.child);
    return { ok: true, cancelled: true, wasQueued: false };
  }

  function killAll() {
    while (queue.length > 0) {
      const item = queue.shift();
      emitSafe(item.onEvent, {
        type: MSG_TYPES.ERROR,
        taskId: item.taskId,
        code: "CANCELLED",
        message: "Bridge host shutting down.",
      });
    }
    for (const active of running.values()) {
      active.cancelled = true;
      killProcessTree(active.child);
    }
  }

  function getStats() {
    return {
      runningCount: running.size,
      queuedCount: queue.length,
      maxConcurrent: concurrencyLimit,
      runningIds: Array.from(running.keys()),
      queuedIds: queue.map((q) => q.taskId),
    };
  }

  return {
    getCapabilities,
    dryRunDownload,
    spawnDownload,
    enqueueDownload: spawnDownload,
    cancel,
    killAll,
    getStats,
  };
}
