#!/usr/bin/env node
/**
 * Mega Grab Bridge — Cross-Platform Native Messaging Host Installer
 *
 * Registers `com.megagrab.bridge` for Chrome, Edge, and/or Firefox (no admin rights needed).
 *
 * Usage:
 *   node bridge/install-host.mjs --chrome-id=<32-char-id> [--browser=all|chrome|edge|firefox] [--dry-run] [--uninstall]
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BRIDGE_HOST_NAME } from "./protocol.mjs";

const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOST_ENTRY = path.join(BRIDGE_DIR, "host.mjs");
const FIREFOX_EXTENSION_ID = "mega-grab@mega-grab.local";
const CHROME_ID_RE = /^[a-p]{32}$/;

function parseArgs(argv) {
  const opts = {
    chromeId: "",
    browser: "all",
    nodePath: process.execPath,
    dryRun: false,
    uninstall: false,
  };
  for (const arg of argv) {
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--uninstall") opts.uninstall = true;
    else if (arg.startsWith("--chrome-id=")) opts.chromeId = arg.slice("--chrome-id=".length).trim().toLowerCase();
    else if (arg.startsWith("--browser=")) opts.browser = arg.slice("--browser=".length).trim().toLowerCase();
    else if (arg.startsWith("--node-path=")) opts.nodePath = arg.slice("--node-path=".length).trim();
  }
  return opts;
}

function getLauncherPath(platform = process.platform) {
  return platform === "win32"
    ? path.join(BRIDGE_DIR, "megagrab-host.cmd")
    : path.join(BRIDGE_DIR, "megagrab-host.sh");
}

function buildLauncherContent(platform = process.platform, nodeExec = process.execPath) {
  if (platform === "win32") {
    return `@echo off\r\n"${nodeExec}" "${HOST_ENTRY}" %*\r\n`;
  }
  return `#!/usr/bin/env sh\nexec "${nodeExec}" "${HOST_ENTRY}" "$@"\n`;
}

function buildManifest({ browserKind, launcherPath, chromeId }) {
  const base = {
    name: BRIDGE_HOST_NAME,
    description: "Mega Grab Local Bridge for N_m3u8DL-RE",
    path: launcherPath,
    type: "stdio",
  };
  if (browserKind === "firefox") {
    return { ...base, allowed_extensions: [FIREFOX_EXTENSION_ID] };
  }
  return { ...base, allowed_origins: [`chrome-extension://${chromeId}/`] };
}

export function computeInstallPlan(opts, { platform = process.platform, homedir = os.homedir(), localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local") } = {}) {
  const targets = opts.browser === "all"
    ? ["chrome", "edge", "firefox"]
    : [opts.browser];

  const validTargets = new Set(["chrome", "edge", "firefox"]);
  for (const t of targets) {
    if (!validTargets.has(t)) {
      throw new Error(`Unsupported --browser value "${t}". Expected chrome, edge, firefox, or all.`);
    }
  }

  const needsChromeId = targets.some((t) => t === "chrome" || t === "edge");
  if (!opts.uninstall && needsChromeId && !CHROME_ID_RE.test(opts.chromeId)) {
    throw new Error("Chrome/Edge installation requires --chrome-id=<32-character-extension-id> (lowercase a-p). Load dist/chrome/ first and copy its ID.");
  }

  const launcherPath = getLauncherPath(platform);
  const manifests = [];
  const registryKeys = [];

  if (platform === "win32") {
    const manifestDir = path.join(localAppData, "MegaGrab");
    const chromiumManifestPath = path.join(manifestDir, `${BRIDGE_HOST_NAME}.chromium.json`);
    const firefoxManifestPath = path.join(manifestDir, `${BRIDGE_HOST_NAME}.firefox.json`);

    if (targets.includes("chrome") || targets.includes("edge")) {
      manifests.push({
        browserKind: "chromium",
        filePath: chromiumManifestPath,
        content: buildManifest({ browserKind: "chromium", launcherPath, chromeId: opts.chromeId }),
      });
    }
    if (targets.includes("chrome")) {
      registryKeys.push({
        key: `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${BRIDGE_HOST_NAME}`,
        value: chromiumManifestPath,
      });
    }
    if (targets.includes("edge")) {
      registryKeys.push({
        key: `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${BRIDGE_HOST_NAME}`,
        value: chromiumManifestPath,
      });
    }
    if (targets.includes("firefox")) {
      manifests.push({
        browserKind: "firefox",
        filePath: firefoxManifestPath,
        content: buildManifest({ browserKind: "firefox", launcherPath, chromeId: "" }),
      });
      registryKeys.push({
        key: `HKCU\\Software\\Mozilla\\NativeMessagingHosts\\${BRIDGE_HOST_NAME}`,
        value: firefoxManifestPath,
      });
    }
  } else if (platform === "darwin") {
    const map = {
      chrome: path.join(homedir, "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts", `${BRIDGE_HOST_NAME}.json`),
      edge: path.join(homedir, "Library", "Application Support", "Microsoft Edge", "NativeMessagingHosts", `${BRIDGE_HOST_NAME}.json`),
      firefox: path.join(homedir, "Library", "Application Support", "Mozilla", "NativeMessagingHosts", `${BRIDGE_HOST_NAME}.json`),
    };
    for (const t of targets) {
      manifests.push({
        browserKind: t === "firefox" ? "firefox" : "chromium",
        filePath: map[t],
        content: buildManifest({ browserKind: t === "firefox" ? "firefox" : "chromium", launcherPath, chromeId: opts.chromeId }),
      });
    }
  } else {
    const map = {
      chrome: path.join(homedir, ".config", "google-chrome", "NativeMessagingHosts", `${BRIDGE_HOST_NAME}.json`),
      edge: path.join(homedir, ".config", "microsoft-edge", "NativeMessagingHosts", `${BRIDGE_HOST_NAME}.json`),
      firefox: path.join(homedir, ".mozilla", "native-messaging-hosts", `${BRIDGE_HOST_NAME}.json`),
    };
    for (const t of targets) {
      manifests.push({
        browserKind: t === "firefox" ? "firefox" : "chromium",
        filePath: map[t],
        content: buildManifest({ browserKind: t === "firefox" ? "firefox" : "chromium", launcherPath, chromeId: opts.chromeId }),
      });
    }
  }

  return {
    platform,
    targets,
    launcherPath,
    launcherContent: buildLauncherContent(platform, opts.nodePath || process.execPath),
    manifests,
    registryKeys,
  };
}

function applyPlan(plan, opts) {
  if (opts.dryRun) {
    console.log(JSON.stringify({ dryRun: true, uninstall: opts.uninstall, ...plan }, null, 2));
    return;
  }

  if (opts.uninstall) {
    for (const m of plan.manifests) {
      try { fs.rmSync(m.filePath, { force: true }); } catch {}
    }
    try { fs.rmSync(plan.launcherPath, { force: true }); } catch {}
    if (plan.platform === "win32") {
      for (const reg of plan.registryKeys) {
        try {
          execFileSync("reg.exe", ["delete", reg.key, "/f"], { stdio: "pipe" });
        } catch {}
      }
    }
    console.log(`Uninstalled ${BRIDGE_HOST_NAME} for: ${plan.targets.join(", ")}`);
    return;
  }

  fs.mkdirSync(path.dirname(plan.launcherPath), { recursive: true });
  fs.writeFileSync(plan.launcherPath, plan.launcherContent, "utf8");
  if (plan.platform !== "win32") {
    fs.chmodSync(plan.launcherPath, 0o755);
  }

  for (const m of plan.manifests) {
    fs.mkdirSync(path.dirname(m.filePath), { recursive: true });
    fs.writeFileSync(m.filePath, `${JSON.stringify(m.content, null, 2)}\n`, "utf8");
  }

  if (plan.platform === "win32") {
    for (const reg of plan.registryKeys) {
      execFileSync("reg.exe", ["add", reg.key, "/ve", "/t", "REG_SZ", "/d", reg.value, "/f"], { stdio: "pipe" });
    }
  }

  console.log(`Installed ${BRIDGE_HOST_NAME} for: ${plan.targets.join(", ")}`);
  console.log(`Launcher: ${plan.launcherPath}`);
  for (const m of plan.manifests) {
    console.log(`Manifest (${m.browserKind}): ${m.filePath}`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const plan = computeInstallPlan(opts);
    applyPlan(plan, opts);
  } catch (err) {
    console.error(`[install-host] ${err?.message || err}`);
    process.exit(1);
  }
}
