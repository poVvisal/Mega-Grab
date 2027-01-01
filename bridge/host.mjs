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

export const HOST_VERSION = "1.0.0";

export function createHostHandler(pm, send) {
  return function handleMessage(msg) {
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

function runHttpDevServer(args) {
  const portIdx = args.indexOf("--port");
  const port = portIdx >= 0 && args[portIdx + 1] ? parseInt(args[portIdx + 1], 10) : 17890;
  const token = crypto.randomBytes(24).toString("hex");
  const pm = createProcessManager();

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

  const server = http.createServer(async (req, res) => {
    const provided = req.headers["x-megagrab-token"] || "";
    if (provided !== token) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: false, code: "UNAUTHORIZED", message: "Missing or invalid X-MegaGrab-Token." }));
      return;
    }

    if (req.method === "POST" && req.url === "/ping") {
      const caps = pm.getCapabilities();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ type: MSG_TYPES.PONG, hostVersion: HOST_VERSION, ...caps }));
      return;
    }

    if (req.method === "POST" && req.url === "/dry-run") {
      try {
        const body = await readJsonBody(req);
        const result = pm.dryRunDownload(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(err?.status || 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: err?.code || "INVALID_REQUEST", message: err?.message }));
      }
      return;
    }

    if (req.method === "POST" && req.url === "/cancel") {
      try {
        const body = await readJsonBody(req);
        const result = pm.cancel(body.taskId);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, message: err?.message }));
      }
      return;
    }

    if (req.method === "POST" && req.url === "/download") {
      try {
        const body = await readJsonBody(req);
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
      } catch (err) {
        res.writeHead(err?.status || 400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, code: err?.code || "INVALID_REQUEST", message: err?.message }));
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, code: "NOT_FOUND" }));
  });

  server.listen(port, "127.0.0.1", () => {
    process.stderr.write(`[mega-grab-bridge] Dev HTTP server listening on http://127.0.0.1:${port}\n`);
    process.stderr.write(`[mega-grab-bridge] Header required: X-MegaGrab-Token: ${token}\n`);
  });

  const shutdown = () => {
    pm.killAll();
    server.close(() => process.exit(0));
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
    runHttpDevServer(cliArgs);
  } else {
    runNativeMessagingHost();
  }
}
