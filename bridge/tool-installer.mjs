/**
 * Mega Grab Bridge — One-Click Tool Auto-Installer
 *
 * Downloads and extracts `N_m3u8DL-RE` ("downloader") or `mkvmerge` into `bridge/bin/`
 * with live progress tracking and zero npm dependencies.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";

import { DEFAULT_BIN_DIR } from "./process-manager.mjs";

export const INSTALLABLE_TOOLS = new Set(["downloader", "mkvmerge"]);

function httpGetFollow(url, headers = {}, onProgress = null, maxRedirects = 5) {
  return new Promise((resolve, reject) => {
    if (maxRedirects < 0) {
      reject(new Error("Too many redirects"));
      return;
    }
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": "MegaGrab-Bridge/1.1",
          ...headers,
        },
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          const nextUrl = new URL(res.headers.location, url).toString();
          res.resume();
          httpGetFollow(nextUrl, headers, onProgress, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode} from ${url}`));
          return;
        }
        const total = parseInt(res.headers["content-length"] || "0", 10);
        let received = 0;
        const chunks = [];
        res.on("data", (chunk) => {
          chunks.push(chunk);
          received += chunk.length;
          if (onProgress && total > 0) {
            onProgress(Math.min(100, Math.round((received / total) * 100)), received, total);
          }
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
        res.on("error", reject);
      }
    );
    req.on("error", reject);
    req.setTimeout(60000, () => req.destroy(new Error("Request timed out")));
  });
}

function findFileRecursive(dir, targetFileName) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFileRecursive(full, targetFileName);
      if (hit) return hit;
    } else if (entry.name.toLowerCase() === targetFileName.toLowerCase()) {
      return full;
    }
  }
  return null;
}

function extractArchive(archivePath, destDir) {
  return new Promise((resolve, reject) => {
    const tarCmd = process.platform === "win32" ? "tar.exe" : "tar";
    execFile(tarCmd, ["-xf", archivePath, "-C", destDir], { timeout: 60000, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve();
      if (process.platform === "win32" && path.extname(archivePath).toLowerCase() === ".zip") {
        execFile(
          "powershell.exe",
          [
            "-NoProfile",
            "-Command",
            `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destDir.replace(/'/g, "''")}' -Force`,
          ],
          { timeout: 60000, windowsHide: true },
          (psErr, _psOut, psStderr) => (psErr ? reject(new Error(psStderr || psErr.message)) : resolve())
        );
      } else {
        reject(new Error(stderr || err.message));
      }
    });
  });
}

async function resolveToolDownload(tool, fetchBuf = httpGetFollow) {
  const isWin = process.platform === "win32";

  if (tool === "downloader") {
    const raw = await fetchBuf("https://api.github.com/repos/nilaoda/N_m3u8DL-RE/releases/latest", {
      Accept: "application/vnd.github+json",
    });
    const release = JSON.parse(raw.toString("utf8"));
    const assets = release.assets || [];
    const asset = isWin
      ? (assets.find((a) => /win[-_]?x64.*\.zip$/i.test(a.name)) || assets.find((a) => /win.*\.zip$/i.test(a.name)))
      : process.platform === "darwin"
        ? assets.find((a) => /osx|macos/i.test(a.name))
        : assets.find((a) => /linux[-_]?x64/i.test(a.name));
    if (!asset) throw new Error(`No release asset found for N_m3u8DL-RE on ${process.platform}`);
    return {
      url: asset.browser_download_url,
      filename: asset.name,
      binary: isWin ? "N_m3u8DL-RE.exe" : "N_m3u8DL-RE",
    };
  }

  if (tool === "mkvmerge") {
    if (!isWin) {
      throw new Error("Automatic mkvmerge install is currently Windows-only. Install mkvtoolnix via your system package manager.");
    }
    const html = (await fetchBuf("https://mkvtoolnix.download/windows/releases/")).toString("utf8");
    const versions = [...html.matchAll(/href="(?:\.\/)?(\d+\.\d+(?:\.\d+)?)\/"/g)].map((m) => m[1]);
    if (!versions.length) throw new Error("Could not find MKVToolNix release version");
    const latestVer = versions[versions.length - 1];
    const dirHtml = (await fetchBuf(`https://mkvtoolnix.download/windows/releases/${latestVer}/`)).toString("utf8");
    const assetMatch = dirHtml.match(/href="(?:\.\/)?(mkvtoolnix-64-bit-[^"]+\.(?:7z|zip))"/i);
    if (!assetMatch) throw new Error(`No 64-bit portable archive found for MKVToolNix ${latestVer}`);
    const filename = assetMatch[1];
    return {
      url: `https://mkvtoolnix.download/windows/releases/${latestVer}/${filename}`,
      filename,
      binary: "mkvmerge.exe",
    };
  }

  throw new Error(`Unsupported tool: ${tool}`);
}

export function createToolInstaller({
  binDir = DEFAULT_BIN_DIR,
  fetchBuf = httpGetFollow,
  extractFn = extractArchive,
  resolveFn = null,
} = {}) {
  const states = new Map();

  function getStatus(tool) {
    const st = states.get(tool);
    return st
      ? { ...st }
      : { state: "idle", progress: 0, message: "", path: "", error: "" };
  }

  function startInstall(tool) {
    if (!INSTALLABLE_TOOLS.has(tool)) {
      throw new Error(`Invalid tool "${tool}". Expected downloader or mkvmerge.`);
    }
    const existing = states.get(tool);
    if (existing && (existing.state === "downloading" || existing.state === "extracting")) {
      return { ...existing };
    }

    const state = {
      state: "downloading",
      progress: 0,
      message: "Resolving latest release...",
      path: "",
      error: "",
    };
    states.set(tool, state);

    (async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `mg-${tool}-`));
      try {
        fs.mkdirSync(binDir, { recursive: true });
        const info = resolveFn ? await resolveFn(tool) : await resolveToolDownload(tool, fetchBuf);
        state.message = `Downloading ${info.filename}...`;

        const buf = await fetchBuf(info.url, {}, (pct) => {
          state.progress = Math.min(85, Math.round(pct * 0.85));
        });

        const archivePath = path.join(tmpDir, info.filename);
        fs.writeFileSync(archivePath, buf);

        state.state = "extracting";
        state.progress = 90;
        state.message = `Extracting ${info.binary}...`;
        const extractDir = path.join(tmpDir, "out");
        fs.mkdirSync(extractDir, { recursive: true });
        await extractFn(archivePath, extractDir);

        const foundBin = findFileRecursive(extractDir, info.binary);
        if (!foundBin) throw new Error(`${info.binary} not found inside downloaded archive`);

        const destPath = path.join(binDir, info.binary);
        fs.copyFileSync(foundBin, destPath);
        if (process.platform !== "win32") {
          try { fs.chmodSync(destPath, 0o755); } catch {}
        }

        state.state = "done";
        state.progress = 100;
        state.path = destPath;
        state.message = `Installed to ${destPath}`;
      } catch (err) {
        state.state = "error";
        state.error = err?.message || String(err);
        state.message = state.error;
      } finally {
        fs.rm(tmpDir, { recursive: true, force: true }, () => {});
      }
    })();

    return { ...state };
  }

  return {
    startInstall,
    getStatus,
  };
}
