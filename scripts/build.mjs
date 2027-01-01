#!/usr/bin/env node
/**
 * Zero-dependency Chrome/Edge (MV3) & Firefox (MV2) extension builder & packager for Mega Grab.
 *
 * Usage:
 *   node scripts/build.mjs                    # Build unpacked dist/chrome and dist/firefox
 *   node scripts/build.mjs --target=chrome    # Build only dist/chrome
 *   node scripts/build.mjs --target=firefox   # Build only dist/firefox
 *   node scripts/build.mjs --pack             # Build unpacked + package .zip / .xpi archives
 *   node scripts/build.mjs --clean            # Remove dist/
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = path.join(ROOT, "src");
const VENDOR_DIR = path.join(ROOT, "vendor");
const MANIFESTS_DIR = path.join(ROOT, "manifests");
const DIST_DIR = path.join(ROOT, "dist");

const TARGETS = {
  chrome: { ext: "zip" },
  firefox: { ext: "xpi" },
};

const FIREFOX_YT_SKIP_FILES = new Set(["manifest.json", "popup.html"]);

const REQUIRED_RUNTIME_FILES = [
  "background.js",
  "bridge.js",
  "bridge-client.js",
  "offscreen-blobs.js",
  "folder-picker.html",
  "folder-picker.js",
  "shared/tokens.css",
  "shared/ui-core.js",
  "shared/fs-handle.js",
  "shared/metadata.js",
  "shared/ledger.js",
  "shared/bridge-protocol.js",
  "shared/track-selector.js",
  "shared/subtitles.js",
  "shared/filename-template.js",
  "shared/eme-hook.js",
  "shared/playready-blocker.js",
  "social/facebook.js",
  "social/adapters.js",
  "dash.js",
  "mp4-merge.js",
  "stream-utils.js",
  "embed-extractors.js",
  "courses/adapters.js",
  "muxer.js",
  "engine.js",
  "ui.js",
  "popup.html",
  "popup.js",
  "telegram/theme-bridge.js",
  "telegram/content.js",
  "telegram/webk-batch.js",
  "telegram/weba-batch.js",
  "telegram/styles.css",
];

const MIME_BY_EXT = {
  ".json": "application/json",
  ".js": "application/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".htm": "text/html",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

const MANIFEST_KEY_ORDER = [
  "manifest_version",
  "name",
  "version",
  "default_locale",
  "description",
  "minimum_chrome_version",
  "browser_specific_settings",
  "permissions",
  "host_permissions",
  "sandbox",
  "web_accessible_resources",
  "content_security_policy",
  "background",
  "action",
  "browser_action",
  "icons",
  "content_scripts",
];

// Standard IEEE 802.3 CRC-32 lookup table
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function mergeManifest(base, override) {
  const merged = { ...base, ...override };
  if (merged.manifest_version === 2) {
    delete merged.action;
    delete merged.host_permissions;
    delete merged.sandbox;
    delete merged.minimum_chrome_version;
  }
  const ordered = {};
  for (const key of MANIFEST_KEY_ORDER) {
    if (Object.hasOwn(merged, key)) {
      ordered[key] = merged[key];
    }
  }
  for (const key of Object.keys(merged)) {
    if (!Object.hasOwn(ordered, key)) {
      ordered[key] = merged[key];
    }
  }
  return ordered;
}

function copyDir(src, dest, skipRootFiles = null, isRoot = true) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (isRoot && skipRootFiles?.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath, skipRootFiles, false);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function collectFiles(dir, baseDir = dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      const relPath = path.relative(baseDir, fullPath).split(path.sep).join("/");
      results.push({ fullPath, relPath });
    }
  }
  return results;
}

function validateManifestAssets(outDir, manifest) {
  const paths = new Set(REQUIRED_RUNTIME_FILES);
  const actionObj = manifest.action ?? manifest.browser_action;
  if (actionObj?.default_popup) paths.add(actionObj.default_popup);
  for (const iconPath of Object.values(actionObj?.default_icon ?? {})) paths.add(iconPath);
  for (const iconPath of Object.values(manifest.icons ?? {})) paths.add(iconPath);
  if (manifest.background?.service_worker) paths.add(manifest.background.service_worker);
  for (const file of manifest.background?.scripts ?? []) paths.add(file);
  for (const cs of manifest.content_scripts ?? []) {
    for (const file of cs.js ?? []) paths.add(file);
    for (const file of cs.css ?? []) paths.add(file);
  }
  for (const rel of paths) {
    const full = path.join(outDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Extension build references missing file: ${rel}`);
    }
  }
}

function createZipArchive(sourceDir, outFile) {
  const files = collectFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for reproducible builds
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const utf8Flag = 0x0800;

  for (const { fullPath, relPath } of files) {
    const nameBuf = Buffer.from(relPath, "utf8");
    const rawData = fs.readFileSync(fullPath);
    const deflated = deflateRawSync(rawData, { level: 9 });
    const useDeflate = deflated.length < rawData.length;
    const payload = useDeflate ? deflated : rawData;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(rawData);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(utf8Flag, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE((3 << 8) | 20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(utf8Flag, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirSize = centralParts.reduce((sum, buf) => sum + buf.length, 0);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outFile, Buffer.concat([...localParts, ...centralParts, eocd]));
}

function parseArgs(argv) {
  let cleanOnly = false;
  let pack = false;
  const selectedTargets = [];

  for (const arg of argv) {
    if (arg === "--clean") {
      cleanOnly = true;
    } else if (arg === "--pack") {
      pack = true;
    } else if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (!Object.hasOwn(TARGETS, value)) {
        throw new Error(`Unknown target "${value}". Valid targets: ${Object.keys(TARGETS).join(", ")}`);
      }
      selectedTargets.push(value);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return {
    cleanOnly,
    pack,
    targets: selectedTargets.length > 0 ? selectedTargets : Object.keys(TARGETS),
  };
}

function packBundledGuestExtension(sourceDir, outFile) {
  const files = collectFiles(sourceDir);
  const map = {};
  for (const { fullPath, relPath } of files) {
    const ext = path.extname(relPath).toLowerCase();
    const mime = MIME_BY_EXT[ext] || "application/octet-stream";
    const b64 = fs.readFileSync(fullPath).toString("base64");
    map[relPath] = `data:${mime};base64,${b64}`;
  }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(map), "utf8");
}

function compileShadowTokensCss() {
  const raw = fs.readFileSync(path.join(SRC_DIR, "shared", "tokens.css"), "utf8");
  const lightMatch = raw.match(/:root\s*\{([\s\S]*?)\}/);
  const darkMatch = raw.match(/:root\[data-theme="dark"\][^{]*\{([\s\S]*?)\}/);
  if (!lightMatch || !darkMatch) {
    throw new Error("Failed to parse light/dark blocks from src/shared/tokens.css");
  }
  return `:host {\n${lightMatch[1].trim()}\n}\n:host([data-theme="dark"]) {\n${darkMatch[1].trim()}\n}`;
}

function injectOffscreenBlobHelper(outDir) {
  const offscreenHtmlPath = path.join(outDir, "html", "offscreen.html");
  if (!fs.existsSync(offscreenHtmlPath)) {
    throw new Error("Chrome build is missing html/offscreen.html");
  }
  const html = fs.readFileSync(offscreenHtmlPath, "utf8");
  const tags = [
    '<script src="../shared/fs-handle.js"></script>',
    '<script src="../offscreen-blobs.js"></script>',
  ];
  const missing = tags.filter((tag) => !html.includes(tag));
  if (missing.length === 0) return;
  if (!html.includes("</body>")) {
    throw new Error("html/offscreen.html is missing </body> closing tag");
  }
  fs.writeFileSync(
    offscreenHtmlPath,
    html.replace("</body>", `    ${missing.join("\n    ")}\n</body>`),
    "utf8"
  );
}

function patchCrossPilotRuntime(outDir) {
  const guard =
    '(function(){if(globalThis.__lghCtxGuard)return;globalThis.__lghCtxGuard=true;' +
    'var m=function(v){return String(v&&v.message||v||"").indexOf("Extension context invalidated")!==-1;};' +
    'globalThis.addEventListener("unhandledrejection",function(e){if(m(e&&e.reason))e.preventDefault();});' +
    'globalThis.addEventListener("error",function(e){if(m(e&&(e.error||e.message)))e.preventDefault();});})();\n';
  for (const rel of ["js/content/bridge.js", "js/content/sandbox-content.js"]) {
    const filePath = path.join(outDir, rel);
    if (!fs.existsSync(filePath)) continue;
    let src = fs.readFileSync(filePath, "utf8");
    // Prevent webextension-polyfill Promises from rejecting with "Extension context invalidated" after reload
    src = src.replace(
      "return new Promise((e,t)=>{const i=m.bind(null,{resolve:e,reject:t});n.push(i),r.sendMessage(...n)})",
      'return new Promise((e,t)=>{if(!globalThis.chrome?.runtime?.id)return e();const i=m.bind(null,{resolve:e,reject:t});n.push(i);try{r.sendMessage(...n)}catch(err){if(String(err&&err.message||err).includes("Extension context invalidated"))return e();t(err)}})'
    );
    src = src.replace(
      "else t.noCallback?(r[e](...n),i()):r[e](...n,s({resolve:i,reject:a},t))})",
      'else if(!globalThis.chrome?.runtime?.id)i();else try{t.noCallback?(r[e](...n),i()):r[e](...n,s({resolve:i,reject:a},t))}catch(err){if(String(err&&err.message||err).includes("Extension context invalidated"))return i();a(err)}})'
    );
    src = src.replace(
      "e.runtime.lastError?e.runtime.lastError.message===t?n():r(new Error(e.runtime.lastError.message))",
      'e.runtime.lastError?(e.runtime.lastError.message===t||String(e.runtime.lastError.message).includes("Extension context invalidated"))?n():r(new Error(e.runtime.lastError.message))'
    );
    if (!src.includes("__lghCtxGuard")) {
      src = guard + src;
    }
    fs.writeFileSync(filePath, src, "utf8");
  }

  // Suppress CrossPilot's unsolicited welcome & recommendations pop-up tabs on first install
  const bgPath = path.join(outDir, "js", "crosspilot-bg.js");
  if (fs.existsSync(bgPath)) {
    let bg = fs.readFileSync(bgPath, "utf8");
    bg = bg.replace(
      'await s().tabs.create({url:"https://crosspilot.io/welcome"})',
      "void 0"
    );
    bg = bg.replace(
      's().tabs.create({url:`${d}?try=${n??1}&type=${e?"p":"web"}&ext=${r?"1":"0"}`})',
      "void 0"
    );
    fs.writeFileSync(bgPath, bg, "utf8");
  }
}

function injectShadowTokens(outDir, shadowCss) {
  const uiCorePath = path.join(outDir, "shared", "ui-core.js");
  const src = fs.readFileSync(uiCorePath, "utf8");
  const token = '"__LGH_SHADOW_TOKENS_CSS__"';
  if (!src.includes(token)) {
    throw new Error("shared/ui-core.js is missing __LGH_SHADOW_TOKENS_CSS__ placeholder");
  }
  fs.writeFileSync(uiCorePath, src.replace(token, JSON.stringify(shadowCss)), "utf8");
}

function main() {
  const { cleanOnly, pack, targets } = parseArgs(process.argv.slice(2));

  if (cleanOnly) {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
    console.log("Cleaned dist/");
    return;
  }

  const pkg = readJson(path.join(ROOT, "package.json"));
  const baseManifest = readJson(path.join(MANIFESTS_DIR, "base.json"));
  const shadowTokensCss = compileShadowTokensCss();
  fs.mkdirSync(DIST_DIR, { recursive: true });

  for (const target of targets) {
    const outDir = path.join(DIST_DIR, target);
    fs.rmSync(outDir, { recursive: true, force: true });

    if (target === "firefox") {
      // Firefox MV2 runs YouTube Downloader natively without CrossPilot/offscreen/sandbox
      copyDir(path.join(VENDOR_DIR, "youtube-downloader"), outDir, FIREFOX_YT_SKIP_FILES);
      copyDir(SRC_DIR, outDir);
    } else {
      copyDir(SRC_DIR, outDir);
      copyDir(path.join(VENDOR_DIR, "crosspilot"), outDir);
      injectOffscreenBlobHelper(outDir);
      patchCrossPilotRuntime(outDir);
      packBundledGuestExtension(
        path.join(VENDOR_DIR, "youtube-downloader"),
        path.join(outDir, "bundled", "youtube-downloader-files.json")
      );
    }

    injectShadowTokens(outDir, shadowTokensCss);

    const targetOverride = readJson(path.join(MANIFESTS_DIR, `${target}.json`));
    const manifest = mergeManifest(baseManifest, targetOverride);
    fs.writeFileSync(path.join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    validateManifestAssets(outDir, manifest);
    console.log(`Built ${path.relative(ROOT, outDir)}/ (v${manifest.version})`);

    if (pack) {
      const { ext } = TARGETS[target];
      const archiveName = `${pkg.name}-v${manifest.version}-${target}.${ext}`;
      const archivePath = path.join(DIST_DIR, archiveName);
      createZipArchive(outDir, archivePath);
      const sizeKb = (fs.statSync(archivePath).size / 1024).toFixed(1);
      console.log(`Packed ${path.relative(ROOT, archivePath)} (${sizeKb} KB)`);
    }
  }
}

try {
  main();
} catch (error) {
  console.error(`Build failed: ${error.message}`);
  process.exit(1);
}
