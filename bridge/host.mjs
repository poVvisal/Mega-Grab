#!/usr/bin/env node
/**
 * Mega Grab Bridge — Native Messaging Host & Optional Dev HTTP Server
 *
 * Modes:
 *   node bridge/host.mjs                     # Default: Native Messaging stdio host
 *   node bridge/host.mjs --dry-run           # Read JSON payload from stdin (or --input <file>), print redacted command
 *   node bridge/host.mjs --http [--port N]   # Dev-only 127.0.0.1 HTTP server with random bearer token
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { MSG_TYPES, PROTOCOL_VERSION } from "./protocol.mjs";
import { createFrameDecoder, writeNativeMessage } from "./native-framing.mjs";
import { createProcessManager } from "./process-manager.mjs";
import { createToolInstaller, INSTALLABLE_TOOLS } from "./tool-installer.mjs";
import { loadDevice, extractKeys } from "./cdm-sidecar.mjs";

export const HOST_VERSION = "1.1.0";
export const DEFAULT_HTTP_PORT = 17890;

export function createHostHandler(pm, send) {
  return async function handleMessage(msg) {
    if (!msg || typeof msg !== "object") {
      send({ type: MSG_TYPES.ERROR, code: "INVALID_MESSAGE", message: "Message must be a JSON object." });
      return;
    }

    const requestId = msg.requestId || undefined;

    if (msg.type === MSG_TYPES.PING) {
      const caps = pm.getCapabilities();
      send({
        type: MSG_TYPES.PONG,
        requestId,
        protocolVersion: PROTOCOL_VERSION,
        hostVersion: HOST_VERSION,
        binaryFound: caps.binaryFound,
        binaryPath: caps.binaryPath,
        ffmpegFound: caps.ffmpegFound,
        defaultSaveDir: caps.defaultSaveDir,
        maxConcurrent: caps.maxConcurrent,
        ...(caps.binaryFound ? {} : { code: MSG_TYPES.BINARY_NOT_FOUND, message: "N_m3u8DL-RE binary not found." }),
      });
      return;
    }

    if (msg.type === MSG_TYPES.DRY_RUN_REQUEST) {
      try {
        const res = pm.dryRunDownload(msg);
        send({ ...res, requestId });
      } catch (err) {
        send({
          type: MSG_TYPES.ERROR,
          requestId,
          code: "INVALID_REQUEST",
          message: err?.message || "Invalid dry-run payload",
        });
      }
      return;
    }

    if (msg.type === MSG_TYPES.DOWNLOAD_REQUEST) {
      if (msg.licenseResponseB64 && !msg.keyMaterial?.length) {
        try {
          const device = await loadDevice();
          msg.keyMaterial = await extractKeys(msg.licenseResponseB64, device);
        } catch (err) {
          console.error("[host] Key derivation failed:", err?.message || err);
          send({
            type: MSG_TYPES.ERROR,
            requestId,
            code: "KEY_DERIVATION_FAILED",
            message: err?.message || "Key derivation failed",
          });
          return;
        }
      }
      pm.spawnDownload(msg, (event) => {
        send(event);
      });
      return;
    }

    if (msg.type === MSG_TYPES.CANCEL_REQUEST) {
      const res = pm.cancel(msg.taskId);
      send({
        type: MSG_TYPES.ACK,
        requestId,
        taskId: msg.taskId || "",
        ...res,
      });
      return;
    }

    send({
      type: MSG_TYPES.ERROR,
      requestId,
      code: "UNKNOWN_TYPE",
      message: `Unsupported message type: ${String(msg.type || "")}`,
    });
  };
}

async function readAllStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

async function runDryRunCli(args) {
  const inputIdx = args.indexOf("--input");
  const rawText = inputIdx >= 0 && args[inputIdx + 1]
    ? fs.readFileSync(args[inputIdx + 1], "utf8").trim()
    : await readAllStdin();

  if (!rawText) {
    console.error("No JSON payload provided on stdin or --input.");
    process.exit(1);
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (err) {
    console.error(`Invalid JSON input: ${err?.message || err}`);
    process.exit(1);
  }

  const pm = createProcessManager();
  try {
    const result = pm.dryRunDownload(payload);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(0);
  } catch (err) {
    console.error(JSON.stringify({ ok: false, code: "INVALID_REQUEST", message: err?.message || String(err) }));
    process.exit(1);
  }
}

export function createHttpServer(
  pm,
  {
    port = DEFAULT_HTTP_PORT,
    token = crypto.randomBytes(24).toString("hex"),
    toolInstaller = null,
  } = {}
) {
  const installer = toolInstaller || createToolInstaller({ binDir: pm.getCapabilities?.().binDir });
  const readJsonBody = (req) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      req.on("data", (chunk) => {
        total += chunk.length;
        if (total > 1048576) {
          reject(Object.assign(new Error("Body too large"), { status: 413, code: "FRAME_TOO_LARGE" }));
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8").trim();
          resolve(text ? JSON.parse(text) : {});
        } catch (err) {
          reject(Object.assign(new Error(`Invalid JSON: ${err?.message}`), { status: 400, code: "INVALID_JSON" }));
        }
      });
      req.on("error", reject);
    });

  const replyJson = (res, status, data) => {
    if (res.headersSent) return;
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };

  const server = http.createServer(async (req, res) => {
    const origin = String(req.headers.origin || "");
    const fromExtension = /^(chrome|moz)-extension:\/\//.test(origin);
    const providedToken = String(req.headers["x-megagrab-token"] || "");
    const hasValidToken = Boolean(token) && providedToken === token;
    const isAuthorized = fromExtension || hasValidToken;

    if (fromExtension) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-MegaGrab-Token");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    const pathname = reqUrl.pathname;

    // Read-only health/status endpoints allow extension origins, valid token, or no-Origin local probes
    const allowRead = isAuthorized || !origin;

    if (req.method === "GET" && pathname === "/status") {
      if (!allowRead) return replyJson(res, 403, { ok: false, code: "FORBIDDEN", message: "Forbidden origin." });
      const caps = typeof pm.probeTools === "function" ? await pm.probeTools() : pm.getCapabilities();
      return replyJson(res, 200, {
        ok: true,
        status: "ok",
        type: MSG_TYPES.PONG,
        protocolVersion: PROTOCOL_VERSION,
        hostVersion: HOST_VERSION,
        port,
        ...caps,
        stats: pm.getStats(),
        ...(caps.binaryFound ? {} : { code: MSG_TYPES.BINARY_NOT_FOUND, message: "N_m3u8DL-RE binary not found." }),
      });
    }

    if (req.method === "GET" && pathname === "/download/status") {
      if (!allowRead) return replyJson(res, 403, { ok: false, code: "FORBIDDEN", message: "Forbidden origin." });
      const id = reqUrl.searchParams.get("id") || "";
      const task = typeof pm.getTaskStatus === "function" ? pm.getTaskStatus(id) : null;
      if (!task) return replyJson(res, 404, { ok: false, code: "TASK_NOT_FOUND", message: "Download not found." });
      return replyJson(res, 200, { ok: true, ...task });
    }

    if (req.method === "GET" && pathname === "/tasks") {
      if (!allowRead) return replyJson(res, 403, { ok: false, code: "FORBIDDEN", message: "Forbidden origin." });
      return replyJson(res, 200, {
        ok: true,
        tasks: typeof pm.listTasks === "function" ? pm.listTasks() : [],
        stats: pm.getStats(),
      });
    }

    if (req.method === "GET" && pathname === "/tools/install/status") {
      if (!allowRead) return replyJson(res, 403, { ok: false, code: "FORBIDDEN", message: "Forbidden origin." });
      const tool = reqUrl.searchParams.get("tool") || "";
      return replyJson(res, 200, installer.getStatus(tool));
    }

    if (!isAuthorized) {
      return replyJson(res, 403, {
        ok: false,
        code: "UNAUTHORIZED",
        message: "Extension origin or valid X-MegaGrab-Token required.",
      });
    }

    if (req.method === "POST" && pathname === "/tools/test") {
      try {
        const body = await readJsonBody(req);
        const result = typeof pm.testNamedTool === "function"
          ? await pm.testNamedTool(body.tool || "downloader", body.path || "")
          : { ok: false, found: false, path: "", version: "", error: "Tool probe unavailable" };
        return replyJson(res, 200, result);
      } catch (err) {
        return replyJson(res, err?.status || 400, { ok: false, error: err?.message });
      }
    }

    if (req.method === "POST" && pathname === "/tools/install") {
      try {
        const body = await readJsonBody(req);
        const tool = String(body.tool || "").trim().toLowerCase();
        if (!INSTALLABLE_TOOLS.has(tool)) {
          return replyJson(res, 400, { ok: false, error: 'Invalid tool name. Expected "downloader" or "mkvmerge".' });
        }
        const st = installer.startInstall(tool);
        return replyJson(res, 202, st);
      } catch (err) {
        return replyJson(res, err?.status || 400, { ok: false, error: err?.message });
      }
    }

    if (req.method === "POST" && pathname === "/ping") {
      const caps = pm.getCapabilities();
      return replyJson(res, 200, {
        type: MSG_TYPES.PONG,
        protocolVersion: PROTOCOL_VERSION,
        hostVersion: HOST_VERSION,
        ...caps,
        ...(caps.binaryFound ? {} : { code: MSG_TYPES.BINARY_NOT_FOUND, message: "N_m3u8DL-RE binary not found." }),
      });
    }

    if (req.method === "POST" && pathname === "/dry-run") {
      try {
        const body = await readJsonBody(req);
        const result = pm.dryRunDownload(body);
        return replyJson(res, 200, result);
      } catch (err) {
        return replyJson(res, err?.status || 400, {
          ok: false,
          code: err?.code || "INVALID_REQUEST",
          message: err?.message,
        });
      }
    }

    if (req.method === "POST" && (pathname === "/cancel" || pathname === "/download/cancel")) {
      try {
        const body = await readJsonBody(req);
        const result = pm.cancel(body.taskId || body.id);
        return replyJson(res, 200, result);
      } catch (err) {
        return replyJson(res, 400, { ok: false, message: err?.message });
      }
    }

    if (req.method === "POST" && pathname === "/download") {
      try {
        const body = await readJsonBody(req);
        const wantsSse = String(req.headers.accept || "").includes("text/event-stream");
        if (wantsSse) {
          res.writeHead(200, {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          pm.spawnDownload(body, (ev) => {
            if (!res.writableEnded) {
              res.write(`data: ${JSON.stringify(ev)}\n\n`);
            }
            if (ev.type === MSG_TYPES.DONE || ev.type === MSG_TYPES.ERROR || ev.type === MSG_TYPES.BINARY_NOT_FOUND) {
              if (!res.writableEnded) res.end();
            }
          });
          return;
        }

        let firstErr = null;
        const dispatch = pm.spawnDownload(body, (ev) => {
          if (!firstErr && (ev.type === MSG_TYPES.ERROR || ev.type === MSG_TYPES.BINARY_NOT_FOUND)) {
            firstErr = ev;
          }
        });
        if (!dispatch.accepted) {
          const status = dispatch.code === MSG_TYPES.BINARY_NOT_FOUND ? 422 : 400;
          return replyJson(res, status, {
            ok: false,
            accepted: false,
            taskId: dispatch.taskId,
            code: dispatch.code,
            error: firstErr?.message || "Download rejected.",
          });
        }
        return replyJson(res, 200, {
          ok: true,
          status: dispatch.queued ? "queued" : "started",
          ...dispatch,
        });
      } catch (err) {
        return replyJson(res, err?.status || 400, {
          ok: false,
          code: err?.code || "INVALID_REQUEST",
          message: err?.message,
        });
      }
    }

    return replyJson(res, 404, { ok: false, code: "NOT_FOUND" });
  });

  return { server, token, port };
}

function runHttpServer(args) {
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 && args[portIdx + 1] ? parseInt(args[portIdx + 1], 10) : DEFAULT_HTTP_PORT;
  const pm = createProcessManager();
  const { server, token } = createHttpServer(pm, { port });

  server.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      process.stderr.write(`[mega-grab-bridge] Port ${port} is already in use.\n`);
      process.exit(1);
    }
    process.stderr.write(`[mega-grab-bridge] Server error: ${err.message}\n`);
  });

  server.listen(port, "127.0.0.1", () => {
    const caps = pm.getCapabilities();
    process.stderr.write(`[mega-grab-bridge] HTTP companion server listening on http://127.0.0.1:${port}\n`);
    process.stderr.write(`[mega-grab-bridge] Dev CLI header: X-MegaGrab-Token: ${token}\n`);
    if (!caps.binaryFound) {
      process.stderr.write(`[mega-grab-bridge] WARNING: N_m3u8DL-RE not found in bridge/bin/ or PATH\n`);
    }
    if (!caps.ffmpegFound) {
      process.stderr.write(`[mega-grab-bridge] WARNING: ffmpeg not found in bridge/bin/ or PATH\n`);
    }
  });

  const shutdown = () => {
    pm.killAll();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref?.();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

function runNativeMessagingHost() {
  const pm = createProcessManager();
  const send = (obj) => {
    try {
      writeNativeMessage(process.stdout, obj);
    } catch {}
  };
  const handleMessage = createHostHandler(pm, send);
  const pushChunk = createFrameDecoder(handleMessage, (errObj) => {
    send(errObj);
  });

  process.stdin.on("data", pushChunk);
  process.stdin.on("end", () => {
    pm.killAll();
  });
  process.stdin.on("close", () => {
    pm.killAll();
  });
  process.on("SIGINT", () => {
    pm.killAll();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    pm.killAll();
    process.exit(0);
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cliArgs = process.argv.slice(2);
  if (cliArgs.includes("--dry-run")) {
    runDryRunCli(cliArgs);
  } else if (cliArgs.includes("--http")) {
    runHttpServer(cliArgs);
  } else {
    runNativeMessagingHost();
  }
}
