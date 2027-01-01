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
  isPrerollUrl,
  detectServiceName,
  cleanMediaTitle,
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

function listSubdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(dir, d.name));
  } catch {
    return [];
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
    for (const dir of [binDir, ...listSubdirs(binDir)]) {
      for (const p of expandCandidates(dir)) {
        if (isExistingFile(p)) return p;
      }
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

export function testExecutable(resolvedPath, versionFlag = "--version") {
  return new Promise((resolve) => {
    if (!resolvedPath || !isExistingFile(resolvedPath)) {
      resolve({ ok: false, found: false, path: "", version: "", error: "Binary not found" });
      return;
    }
    try {
      execFile(resolvedPath, [versionFlag], { timeout: 5000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            found: true,
            path: resolvedPath,
            version: "",
            error: err.message || "Failed to execute binary",
          });
          return;
        }
        const firstLine = String(stdout || stderr || "")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean) || "ok";
        resolve({
          ok: true,
          found: true,
          path: resolvedPath,
          version: firstLine.slice(0, 100),
          error: "",
        });
      });
    } catch (err) {
      resolve({
        ok: false,
        found: true,
        path: resolvedPath,
        version: "",
        error: err?.message || "Failed to execute binary",
      });
    }
  });
}

function buildChildEnv(baseEnv, extraDirs = []) {
  const env = { ...(baseEnv || process.env) };
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  const existing = String(env[pathKey] || "").split(path.delimiter).filter(Boolean);
  const merged = [];
  const seen = new Set();
  for (const dir of [...extraDirs, ...existing]) {
    if (!dir) continue;
    const norm = process.platform === "win32" ? dir.toLowerCase() : dir;
    if (seen.has(norm)) continue;
    seen.add(norm);
    merged.push(dir);
  }
  env[pathKey] = merged.join(path.delimiter);
  return env;
}

const MEDIA_EXTS = new Set([".mp4", ".mkv", ".ts", ".m4a", ".webm", ".mov", ".aac", ".mp3", ".flac", ".srt", ".vtt"]);

export function findMediaFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && MEDIA_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => {
        const full = path.join(dir, e.name);
        const stat = fs.statSync(full);
        return { name: e.name, path: full, size: stat.size, mtimeMs: stat.mtimeMs };
      })
      .filter((f) => f.size > 0);
  } catch {
    return [];
  }
}

export function cleanIntermediates(dir) {
  const exact = new Set(["meta.json", "raw.mpd", "raw.m3u8"]);
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const hasMkv = entries.some(
      (e) => e.isFile() && e.name.toLowerCase().endsWith(".mkv") && fs.statSync(path.join(dir, e.name)).size > 0
    );
    const exts = hasMkv
      ? [".mp4", ".m4a", ".m4s", ".dec", ".init.mp4"]
      : [".m4s", ".dec", ".init.mp4"];

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && (exact.has(entry.name) || exts.some((ext) => entry.name.endsWith(ext)))) {
        try { fs.unlinkSync(full); } catch {}
      }
    }
  } catch {}
}

function extractBestErrorLine(tailText, fallback) {
  const lines = String(tailText || "")
    .split(/\r\n|\n|\r/)
    .map((l) => l.trim())
    .filter(Boolean);
  const nonStack = lines.filter((l) => !/^at\s+/.test(l));
  return nonStack.pop() || lines.pop() || fallback;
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

export function resolveMkvmerge(opts = {}) {
  return resolveExecutable(["mkvmerge"], {
    explicitEnvVar: "MKVMERGE_PATH",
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
  verifyOutput = spawnFn === spawn,
} = {}) {
  const concurrencyLimit = Math.max(1, Number.isFinite(maxConcurrent) ? Math.floor(maxConcurrent) : DEFAULT_MAX_CONCURRENT);
  const running = new Map(); // taskId -> RunningEntry
  const queue = [];          // QueuedEntry[]
  const taskStates = new Map(); // taskId -> latest snapshot for HTTP polling
  const MAX_TASK_HISTORY = 100;
  let taskSeq = 0;

  function updateTaskState(taskId, patch) {
    if (!taskId) return;
    const prev = taskStates.get(taskId) || {
      taskId,
      state: "queued",
      percent: 0,
      speedText: "",
      etaText: "",
      phase: "queued",
      doneSegments: 0,
      totalSegments: 0,
      fileName: "",
      outputPath: "",
      error: "",
      errorCode: "",
      updatedAt: Date.now(),
    };
    const next = { ...prev, ...patch, updatedAt: Date.now() };
    taskStates.set(taskId, next);
    if (taskStates.size > MAX_TASK_HISTORY) {
      const oldestKey = taskStates.keys().next().value;
      if (oldestKey && !running.has(oldestKey)) taskStates.delete(oldestKey);
    }
  }

  function getTaskStatus(taskId) {
    const st = taskStates.get(taskId);
    return st ? { ...st } : null;
  }

  function listTasks() {
    return Array.from(taskStates.values()).map((st) => ({ ...st }));
  }

  async function probeTools() {
    const caps = getCapabilities();
    if (spawnFn !== spawn) {
      return {
        ...caps,
        tools: {
          downloader: {
            ok: caps.binaryFound,
            found: caps.binaryFound,
            path: caps.binaryPath,
            version: "",
            error: caps.binaryFound ? "" : "Binary not found",
          },
          ffmpeg: {
            ok: caps.ffmpegFound,
            found: caps.ffmpegFound,
            path: caps.ffmpegPath,
            version: "",
            error: caps.ffmpegFound ? "" : "Binary not found",
          },
          mkvmerge: {
            ok: caps.mkvmergeFound,
            found: caps.mkvmergeFound,
            path: caps.mkvmergePath,
            version: "",
            error: caps.mkvmergeFound ? "" : "Binary not found",
          },
        },
      };
    }
    const [downloader, ffmpeg, mkvmerge] = await Promise.all([
      testExecutable(caps.binaryPath, "--version"),
      testExecutable(caps.ffmpegPath, "-version"),
      testExecutable(caps.mkvmergePath, "--version"),
    ]);
    return { ...caps, tools: { downloader, ffmpeg, mkvmerge } };
  }

  async function testNamedTool(tool, customPath = "") {
    const key = String(tool || "downloader").toLowerCase();
    const versionFlag = key === "ffmpeg" ? "-version" : "--version";
    let resolved = "";
    if (customPath && String(customPath).trim()) {
      const cleaned = String(customPath).trim().replace(/^"|"$/g, "");
      if (cleaned.includes("/") || cleaned.includes("\\")) {
        resolved = isExistingFile(cleaned) ? cleaned : "";
      } else {
        resolved = resolveExecutable([cleaned], { env, binDir });
      }
    } else if (key === "ffmpeg") {
      resolved = resolveFfmpeg({ env, binDir });
    } else if (key === "mkvmerge") {
      resolved = resolveMkvmerge({ env, binDir });
    } else {
      resolved = resolveBinary({ env, binDir });
    }
    if (spawnFn !== spawn) {
      return {
        ok: Boolean(resolved),
        found: Boolean(resolved),
        path: resolved,
        version: "",
        error: resolved ? "" : "Binary not found",
      };
    }
    return testExecutable(resolved, versionFlag);
  }

  function getCapabilities() {
    const binaryPath = resolveBinary({ env, binDir });
    const ffmpegPath = resolveFfmpeg({ env, binDir });
    const mkvmergePath = resolveMkvmerge({ env, binDir });
    return {
      binaryFound: Boolean(binaryPath),
      binaryPath,
      ffmpegFound: Boolean(ffmpegPath),
      ffmpegPath,
      hasFfmpeg: Boolean(ffmpegPath),
      mkvmergeFound: Boolean(mkvmergePath),
      mkvmergePath,
      hasMkvmerge: Boolean(mkvmergePath),
      defaultSaveDir,
      binDir,
      maxConcurrent: concurrencyLimit,
    };
  }

  function resolveSaveLocation(validated, caps) {
    if (validated.options.saveDir) {
      return { saveDir: validated.options.saveDir, saveName: validated.saveName };
    }
    if (validated.options.organizeByService && (validated.pageUrl || validated.pageTitle)) {
      const service = sanitizeSaveName(detectServiceName(validated.pageUrl));
      const title = cleanMediaTitle(validated.pageTitle || validated.saveName || "Untitled", service);
      return {
        saveDir: path.join(caps.defaultSaveDir, service, title),
        saveName: validated.saveName || title,
      };
    }
    return { saveDir: caps.defaultSaveDir, saveName: validated.saveName };
  }

  function dryRunDownload(rawTask) {
    const caps = getCapabilities();
    const validated = validateDownloadRequest(rawTask);
    if (validated.saveName) {
      sanitizeSaveName(validated.saveName);
    }
    const { saveDir, saveName } = resolveSaveLocation(validated, caps);
    const effectiveTask = saveName !== validated.saveName ? { ...validated, saveName } : validated;
    const taskId = validated.taskId || `dry_${Date.now().toString(36)}_${++taskSeq}`;
    const tmpDir = validated.options.tmpDir || path.join(tmpRoot, taskId);
    const args = buildN_m3u8DLArgs(effectiveTask, {
      defaultSaveDir: saveDir,
      defaultTmpDir: tmpDir,
      hasFfmpeg: caps.hasFfmpeg,
      hasMkvmerge: caps.hasMkvmerge,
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
      mkvmergeFound: caps.mkvmergeFound,
      isPreroll: isPrerollUrl(validated.url),
      saveDir,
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

    const { saveDir, saveName } = resolveSaveLocation(validated, caps);
    const effectiveTask = saveName !== validated.saveName ? { ...validated, saveName } : validated;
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

    const args = buildN_m3u8DLArgs(effectiveTask, {
      defaultSaveDir: saveDir,
      defaultTmpDir: tmpDir,
      hasFfmpeg: caps.hasFfmpeg,
      hasMkvmerge: caps.hasMkvmerge,
    });

    const startedAtMs = Date.now() - 1000;
    const extraPathDirs = [
      binDir,
      caps.binaryPath ? path.dirname(caps.binaryPath) : "",
      caps.ffmpegPath ? path.dirname(caps.ffmpegPath) : "",
      caps.mkvmergePath ? path.dirname(caps.mkvmergePath) : "",
    ];
    const childEnv = buildChildEnv(env, extraPathDirs);

    const child = spawnFn(caps.binaryPath, args, {
      cwd: saveDir,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    updateTaskState(taskId, {
      state: "running",
      phase: "starting",
      fileName: validated.saveName || "",
      outputPath: saveDir,
      error: "",
      errorCode: "",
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
      outputTail: "",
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
      if (finalEvent.type === MSG_TYPES.DONE) {
        updateTaskState(taskId, {
          state: "done",
          percent: 100,
          phase: "done",
          fileName: finalEvent.fileName || validated.saveName || "",
          outputPath: finalEvent.outputPath || saveDir,
        });
      } else {
        updateTaskState(taskId, {
          state: finalEvent.code === "CANCELLED" ? "cancelled" : "error",
          phase: finalEvent.code === "CANCELLED" ? "cancelled" : "error",
          error: finalEvent.message || "Download failed",
          errorCode: finalEvent.code || "ERROR",
        });
      }
      emitSafe(onEvent, finalEvent);
      pumpQueue();
    };

    const appendTail = (safeLine) => {
      runState.outputTail = `${runState.outputTail}\n${safeLine}`.slice(-2400);
    };

    const emitParsedProgress = (safeLine) => {
      const parsed = parseProgressLine(safeLine);
      if (!parsed) return;
      const now = Date.now();
      const important = parsed.phase !== runState.lastPhase || parsed.percent === 100 || (now - runState.lastEmitAt) >= 200;
      if (important) {
        runState.lastEmitAt = now;
        runState.lastPhase = parsed.phase;
        updateTaskState(taskId, {
          state: "running",
          percent: parsed.percent,
          speedText: parsed.speedText,
          etaText: parsed.etaText,
          doneSegments: parsed.doneSegments,
          totalSegments: parsed.totalSegments,
          phase: parsed.phase,
        });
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
    };

    let stdoutBuf = "";
    const handleStdoutChunk = (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r\n|\n|\r/);
      stdoutBuf = lines.pop() || "";
      for (const rawLine of lines) {
        const safeLine = redactString(rawLine, secrets).trim();
        if (!safeLine) continue;
        appendTail(safeLine);
        emitParsedProgress(safeLine);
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
        appendTail(safeLine);
        emitParsedProgress(safeLine);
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
        if (verifyOutput) {
          cleanIntermediates(saveDir);
          const produced = findMediaFiles(saveDir).filter((f) => f.mtimeMs >= startedAtMs);
          if (produced.length === 0) {
            const detail = extractBestErrorLine(runState.outputTail, "");
            finish({
              type: MSG_TYPES.ERROR,
              taskId,
              code: "NO_MEDIA_PRODUCED",
              exitCode: 0,
              message: redactString(
                `N_m3u8DL-RE exited 0 but no media file was produced in ${saveDir}${detail ? ` (${detail})` : ""}`,
                secrets
              ),
            });
            return;
          }
          const primary = produced.sort((a, b) => b.size - a.size)[0];
          finish({
            type: MSG_TYPES.DONE,
            taskId,
            ok: true,
            exitCode: 0,
            fileName: primary.name,
            outputPath: primary.path,
          });
          return;
        }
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
      const bestErr = extractBestErrorLine(
        runState.lastStderr ? `${runState.outputTail}\n${runState.lastStderr}` : runState.outputTail,
        `N_m3u8DL-RE exited abnormally (code ${code ?? "null"})`
      );
      finish({
        type: MSG_TYPES.ERROR,
        taskId,
        code: "PROCESS_FAILED",
        exitCode: code,
        signal: signal || null,
        message: redactString(bestErr, secrets),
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
      updateTaskState(taskId, {
        state: "queued",
        phase: "queued",
        fileName: validated.saveName || "",
        outputPath: validated.options.saveDir || caps.defaultSaveDir,
      });
      emitSafe(onEvent, {
        type: MSG_TYPES.ACK,
        taskId,
        accepted: true,
        queued: true,
        position: queue.length,
      });
      return { accepted: true, taskId, queued: true, position: queue.length };
    }

    updateTaskState(taskId, {
      state: "running",
      phase: "starting",
      fileName: validated.saveName || "",
      outputPath: validated.options.saveDir || caps.defaultSaveDir,
    });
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
      updateTaskState(taskId, {
        state: "cancelled",
        phase: "cancelled",
        error: "Queued download cancelled.",
        errorCode: "CANCELLED",
      });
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
    probeTools,
    testNamedTool,
    dryRunDownload,
    spawnDownload,
    enqueueDownload: spawnDownload,
    cancel,
    killAll,
    getStats,
    getTaskStatus,
    listTasks,
  };
}
