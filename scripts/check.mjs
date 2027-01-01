#!/usr/bin/env node
/**
 * Zero-dependency repository sync & integrity checker.
 *
 * Checks:
 *  1. JS syntax (`node --check`) for all `src/*.js` and `scripts/*.mjs`.
 *  2. Version parity between `manifests/base.json` and `package.json`.
 *  3. Relative markdown links and `@*.md` imports across repo `.md` files.
 *  4. `CONTEXT.md` hygiene:
 *     - No fragile `#L<n>` line-number anchors or `Lines` inventory column.
 *     - All documented contract symbols still exist in their target files.
 *     - `## Recent Changes` exists, has 1..8 bullets.
 *  5. ICM System Map checks (`map/_tools/map_check.py` and `map/_tools/links.py`) via Python 3.
 *  6. Soft (non-blocking) warning when git commits exist and `src/` or
 *     `manifests/` changed without updating `CONTEXT.md` or `map/`.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set(["node_modules", "dist", "vendor", "reference", "_archive", "_templates", "raw"]);
const MAX_RECENT_CHANGES = 8;

const CONTRACT_SYMBOLS = [
  ["src/bridge.js", "lgh:bridge-initialized"],
  ["src/engine.js", "lgh:engine-initialized"],
  ["src/ui.js", "lgh:ui-initialized"],
  ["src/ui.js", "lgh-universal-bar-host"],
  ["src/shared/ui-core.js", "__LGH_UI__"],
  ["src/shared/ui-core.js", "lucideIcon"],
  ["src/shared/tokens.css", "--lgh-accent"],
  ["src/stream-utils.js", "__LGH_UTILS__"],
  ["src/stream-utils.js", "evaluateRangeResponse"],
  ["src/stream-utils.js", "detectManifestDrm"],
  ["src/stream-utils.js", "matchLanguageTag"],
  ["src/shared/metadata.js", "__LGH_META__"],
  ["src/shared/ledger.js", "__LGH_LEDGER__"],
  ["src/shared/track-selector.js", "__LGH_TRACKS__"],
  ["src/shared/subtitles.js", "__LGH_SUBS__"],
  ["src/shared/filename-template.js", "__LGH_TEMPLATES__"],
  ["src/shared/bridge-protocol.js", "__LGH_BRIDGE_PROTO__"],
  ["src/shared/bridge-protocol.js", "BINARY_NOT_FOUND"],
  ["src/shared/bridge-protocol.js", "com.megagrab.bridge"],
  ["src/bridge-client.js", "__LGH_BRIDGE_CLIENT__"],
  ["src/background.js", "lgh:bridge-download"],
  ["bridge/native-framing.mjs", "MAX_FRAME_BYTES"],
  ["bridge/process-manager.mjs", "sanitizeSaveName"],
  ["src/social/facebook.js", "__LGH_SOCIAL_FB__"],
  ["src/social/adapters.js", "__LGH_SOCIAL__"],
  ["src/dash.js", "__LGH_DASH__"],
  ["src/mp4-merge.js", "__LGH_MP4_MERGE__"],
  ["src/embed-extractors.js", "__LGH_EMBEDS__"],
  ["src/courses/adapters.js", "__LGH_COURSES__"],
  ["src/muxer.js", "__LGH_MUXER__"],
  ["src/muxer.js", "remuxTsToMp4"],
  ["src/muxer.js", "muxFmp4Tracks"],
  ["src/background.js", "lgh_allowed_domains"],
  ["src/background.js", "lgh_settings"],
  ["src/background.js", "lgh_theme"],
  ["src/popup.js", "lgh_popup_theme"],
  ["src/background.js", "syncDynamicContentScripts"],
  ["src/background.js", "injectFrameScripts"],
  ["src/background.js", "lgh-proxy-stream"],
  ["src/bridge.js", "lgh-proxy-stream"],
  ["src/bridge.js", "lgh:main->iso"],
  ["src/bridge.js", "lgh:iso->main"],
  ["scripts/build.mjs", "REQUIRED_RUNTIME_FILES"],
  ["scripts/build.mjs", "MANIFEST_KEY_ORDER"],
];

const errors = [];
const warnings = [];

function toPosix(relPath) {
  return relPath.split(path.sep).join("/");
}

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function collectFiles(dir, predicate, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      collectFiles(path.join(dir, entry.name), predicate, out);
    } else if (predicate(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

function linesOutsideFences(text) {
  const result = [];
  let fence = null;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      const mark = trimmed.slice(0, 3);
      fence = fence === mark ? null : (fence ?? mark);
      continue;
    }
    if (fence === null) result.push({ line: lines[i], num: i + 1 });
  }
  return result;
}

// 1. JS Syntax check
const bridgeDir = path.join(ROOT, "bridge");
const jsFiles = [
  ...collectFiles(path.join(ROOT, "src"), (name) => name.endsWith(".js"))
    .map((abs) => path.relative(ROOT, abs)),
  ...fs.readdirSync(path.join(ROOT, "scripts"))
    .filter((f) => f.endsWith(".mjs"))
    .map((f) => path.join("scripts", f)),
  ...(fs.existsSync(bridgeDir)
    ? fs.readdirSync(bridgeDir)
        .filter((f) => f.endsWith(".mjs"))
        .map((f) => path.join("bridge", f))
    : []),
].sort();

for (const rel of jsFiles) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, rel)], { stdio: "pipe" });
  } catch (err) {
    const stderr = err.stderr?.toString().trim() || err.message;
    errors.push(`syntax: ${toPosix(rel)}: ${stderr}`);
  }
}

// 2. Version parity
const manifestPath = path.join(ROOT, "manifests/base.json");
const pkgPath = path.join(ROOT, "package.json");
const manifestVersion = JSON.parse(fs.readFileSync(manifestPath, "utf8")).version;
const pkgVersion = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version;
if (!manifestVersion || manifestVersion !== pkgVersion) {
  errors.push(
    `version: manifests/base.json (${manifestVersion}) !== package.json (${pkgVersion})`
  );
}

// 3. Markdown relative links & @*.md imports
const mdFiles = collectFiles(ROOT, (name) => name.endsWith(".md")).sort();
const LINK_RE = /\[[^\]]*\]\((<[^>]+>|[^)\s]+)\)/g;
const IMPORT_RE = /^@(\S+\.md)\s*$/;
let linksChecked = 0;

for (const absFile of mdFiles) {
  const relFile = toPosix(path.relative(ROOT, absFile));
  const raw = fs.readFileSync(absFile, "utf8").replace(/^\uFEFF/, "");
  for (const { line, num } of linesOutsideFences(raw)) {
    const imp = IMPORT_RE.exec(line.trim());
    if (imp && !/^(~|\/|[A-Za-z]:)/.test(imp[1])) {
      linksChecked++;
      const target = path.resolve(path.dirname(absFile), imp[1]);
      if (!fs.existsSync(target)) {
        errors.push(`link: ${relFile}:${num}: missing ${imp[1]}`);
      }
    }

    for (const match of line.matchAll(LINK_RE)) {
      const targetRaw = match[1].startsWith("<") ? match[1].slice(1, -1) : match[1];
      if (/^[a-z]+:/i.test(targetRaw) || targetRaw.startsWith("#") || targetRaw.includes("{")) {
        continue;
      }
      linksChecked++;
      const targetPathPart = decodeURIComponent(targetRaw.split("#")[0]);
      const target = path.resolve(path.dirname(absFile), targetPathPart);
      if (!fs.existsSync(target)) {
        errors.push(`link: ${relFile}:${num}: missing ${targetRaw}`);
      }
    }
  }
}

// 4. CONTEXT.md hygiene & contract symbol verification
const contextText = readText("CONTEXT.md");
const contextLines = linesOutsideFences(contextText);

for (const { line, num } of contextLines) {
  if (/#L\d+\b/.test(line)) {
    errors.push(`context: CONTEXT.md:${num}: avoid fragile #L line-number anchor (${line.trim()})`);
  }
  if (/^\|\s*File\s*\|\s*Lines\s*\|/i.test(line.trim())) {
    errors.push(`context: CONTEXT.md:${num}: remove fragile Lines column from File Inventory`);
  }
}

for (const [relFile, symbol] of CONTRACT_SYMBOLS) {
  const full = path.join(ROOT, relFile);
  if (!fs.existsSync(full)) {
    errors.push(`symbol: missing file ${relFile} (referenced for "${symbol}")`);
    continue;
  }
  const content = fs.readFileSync(full, "utf8");
  if (!content.includes(symbol)) {
    errors.push(`symbol: "${symbol}" not found in ${relFile}`);
  }
}

// Validate ## Recent Changes section
const recentHeadingMatch = /^##\s+Recent Changes\s*$/m.exec(contextText);
if (!recentHeadingMatch) {
  errors.push('context: CONTEXT.md is missing "## Recent Changes" section');
} else {
  const afterHeading = contextText.slice(recentHeadingMatch.index + recentHeadingMatch[0].length);
  const nextSectionIdx = afterHeading.search(/^##\s+/m);
  const sectionBody = nextSectionIdx === -1 ? afterHeading : afterHeading.slice(0, nextSectionIdx);
  const bullets = sectionBody.split(/\r?\n/).filter((l) => /^\s*-\s+\S/.test(l));
  if (bullets.length === 0) {
    errors.push('context: CONTEXT.md "## Recent Changes" must contain at least 1 bullet');
  } else if (bullets.length > MAX_RECENT_CHANGES) {
    errors.push(
      `context: CONTEXT.md "## Recent Changes" has ${bullets.length} bullets (max ${MAX_RECENT_CHANGES}); prune older entries`
    );
  }
}

// 5. ICM System Map verification (map/_tools/map_check.py + map/_tools/links.py)
function findPython() {
  for (const cmd of ["python3", "python"]) {
    try {
      const out = execFileSync(cmd, ["--version"], { stdio: "pipe", encoding: "utf8" });
      if (/Python 3\./.test(out)) return cmd;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

const mapCheckScript = path.join(ROOT, "map", "_tools", "map_check.py");
const mapLinksScript = path.join(ROOT, "map", "_tools", "links.py");
let icmMapSummary = "skipped";

if (fs.existsSync(mapCheckScript) && fs.existsSync(mapLinksScript)) {
  const pyCmd = findPython();
  if (!pyCmd) {
    errors.push("icm: Python 3 is required to run map/_tools/map_check.py and map/_tools/links.py");
  } else {
    try {
      const out = execFileSync(pyCmd, ["-I", mapCheckScript], {
        cwd: ROOT,
        stdio: "pipe",
        encoding: "utf8",
      }).trim();
      for (const line of out.split(/\r?\n/)) {
        if (/^WARN\b/i.test(line.trim())) warnings.push(`map_check: ${line.trim()}`);
      }
    } catch (err) {
      const msg = [err.stdout?.toString().trim(), err.stderr?.toString().trim()]
        .filter(Boolean)
        .join("\n") || err.message;
      errors.push(`map_check: ${msg}`);
    }

    try {
      execFileSync(pyCmd, ["-I", mapLinksScript, ".", "--skip", "reference", "--skip", "vendor"], {
        cwd: ROOT,
        stdio: "pipe",
        encoding: "utf8",
      });
      icmMapSummary = "map_check + links ok";
    } catch (err) {
      const msg = [err.stdout?.toString().trim(), err.stderr?.toString().trim()]
        .filter(Boolean)
        .join("\n") || err.message;
      errors.push(`map_links: ${msg}`);
    }
  }
}

// 5b. Build-time trust audit (first-party src/ and scripts/)
const TRUST_DISALLOWED_PATTERNS = [
  { name: "eval()", re: /\beval\s*\(/ },
  { name: "new Function()", re: /\bnew\s+Function\s*\(/ },
  { name: "analytics/telemetry endpoint", re: /https?:\/\/(?:www\.)?(?:google-analytics\.com|googletagmanager\.com|mixpanel\.com|segment\.io|amplitude\.com|sentry\.io)\b/i },
];

for (const rel of jsFiles) {
  const posix = toPosix(rel);
  if (!posix.startsWith("src/") && !posix.startsWith("bridge/")) continue;
  const content = readText(posix);
  for (const rule of TRUST_DISALLOWED_PATTERNS) {
    if (rule.re.test(content)) {
      errors.push(`trust-audit: ${posix}: disallowed ${rule.name}`);
    }
  }
  if (posix === "bridge/process-manager.mjs" && /\bshell\s*:\s*true\b/.test(content)) {
    errors.push(`trust-audit: ${posix}: disallowed shell: true in child_process.spawn`);
  }
  if (/\bimportScripts\s*\(/.test(content) && posix !== "src/background.js") {
    errors.push(`trust-audit: ${posix}: disallowed importScripts() outside src/background.js`);
  }
}

// Verify REQUIRED_RUNTIME_FILES in scripts/build.mjs covers all first-party src/ assets
{
  const buildText = readText("scripts/build.mjs");
  const m = /const REQUIRED_RUNTIME_FILES = \[([\s\S]*?)\];/.exec(buildText);
  if (m) {
    const listed = new Set(Array.from(m[1].matchAll(/"([^"]+)"/g)).map((x) => x[1]));
    const actualSrc = collectFiles(
      path.join(ROOT, "src"),
      (name) => /\.(?:js|css|html)$/.test(name) && name !== "firefox-chrome-shim.js"
    ).map((abs) => toPosix(path.relative(path.join(ROOT, "src"), abs)));
    for (const rel of actualSrc) {
      if (!listed.has(rel)) {
        errors.push(`trust-audit: src/${rel} missing from REQUIRED_RUNTIME_FILES in scripts/build.mjs`);
      }
    }
  }
}

// 6. Soft git-diff reminder (only when git repo has at least one commit)
function runGit(args) {
  return execFileSync("git", args, {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "ignore"],
    encoding: "utf8",
  }).trim();
}

try {
  runGit(["rev-parse", "--verify", "HEAD"]);
  const statusOut = runGit(["status", "--porcelain"]);
  let changed = [];
  if (statusOut) {
    changed = statusOut
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => l.slice(3).trim().replace(/^"|"$/g, ""));
  } else {
    try {
      const diffOut = runGit(["diff", "--name-only", "HEAD~1", "HEAD"]);
      changed = diffOut ? diffOut.split(/\r?\n/).filter(Boolean) : [];
    } catch {
      // Single-commit repo — nothing to compare against HEAD~1
    }
  }
  const touchesCode = changed.some(
    (p) => p.startsWith("src/") || p.startsWith("manifests/")
  );
  const touchesContext = changed.some(
    (p) => p === "CONTEXT.md" || p.startsWith("map/")
  );
  if (touchesCode && !touchesContext) {
    warnings.push(
      'git: src/ or manifests/ changed without updating CONTEXT.md or map/ ("## Recent Changes" / object cards)'
    );
  }
} catch {
  // No git repo or no commits yet — skip silently
}

for (const w of warnings) {
  console.warn(`[warn] ${w}`);
}

if (errors.length > 0) {
  for (const e of errors) {
    console.error(`[error] ${e}`);
  }
  console.error(`\nCheck failed: ${errors.length} error(s), ${warnings.length} warning(s).`);
  process.exit(1);
}

console.log(
  `Check passed: ${jsFiles.length} JS files, v${manifestVersion} parity, ${mdFiles.length} md files (${linksChecked} links), ${CONTRACT_SYMBOLS.length} symbols, ICM (${icmMapSummary}), ${warnings.length} warning(s).`
);
