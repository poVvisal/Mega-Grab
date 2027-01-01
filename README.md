<div align="center">

<img src="src/icons/icon128.png" alt="Mega Grab icon" width="72" height="72">

# Mega Grab

Browser extension for capturing HLS, MPEG-DASH, and direct video streams, Telegram WebK and WebA media, and YouTube videos in Chrome, Edge, and Firefox, with an optional local Native Messaging bridge to `N_m3u8DL-RE`.

[![Release](https://img.shields.io/github/v/release/poVvisal/Mega-Grab?style=flat-square&color=2563eb)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20%2F%20Edge-MV3%20(120%2B)-1e293b?style=flat-square)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![Firefox MV2](https://img.shields.io/badge/Firefox-MV2%20(128%2B)-1e293b?style=flat-square)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-15803d?style=flat-square)](LICENSE)

[Architecture](#architecture) · [Capabilities](#capabilities) · [Prerequisites](#prerequisites) · [Installation](#installation) · [Usage](#usage) · [Troubleshooting](#troubleshooting) · [Build and test](#build-and-test)

</div>

## Architecture

Mega Grab runs with zero npm runtime dependencies. Web stream capture is opt-in per base domain (`*.site.com`) and splits work across three layers:

```text
Browser tab (MAIN world)            ISOLATED world         Extension background          Optional local bridge
┌────────────────────────────┐      ┌────────────┐         ┌──────────────────────┐      ┌────────────────────────┐
│ stream / DASH / social     │      │ bridge.js  │ runtime │ background.js        │      │ bridge/host.mjs        │
│ muxer.js + mp4-merge.js    │◄────►│ theme +    │◄───────►│ allowlist, DNR proxy │◄────►│ Native Messaging stdio │
│ engine.js (cache & save)   │ post │ relay +    │  Port   │ folders, CrossPilot  │      │ process-manager.mjs    │
│ ui.js (Shadow DOM bar)     │ Msg  │ proxy port │         │ bridge-client.js     │      │ -> N_m3u8DL-RE / ffmpeg│
└────────────────────────────┘      └────────────┘         └──────────────────────┘      └────────────────────────┘
```

- **In-browser engine.** Prefetches and remuxes HLS (MPEG-TS and split fMP4), MPEG-DASH (`mpd` + `sidx`), and direct `.mp4` / `.webm` streams inside the browser with no external binaries required.
- **Local bridge (optional).** Connects to a local Node.js 18+ companion (`http://127.0.0.1:17890` via `bridge/host.mjs --http`, with automatic fallback to Native Messaging `com.megagrab.bridge`) that runs `N_m3u8DL-RE` directly without a shell, capped at 2 concurrent jobs (`maxConcurrent = 2`) with live progress cards (`[RE]`).
- **Detect-only DRM boundary.** `src/shared/eme-hook.js` observes EME license events to mark protected streams in the UI. Mega Grab does not bundle a CDM or extract keys. If you supply your own `--key` to the local bridge, it stays in memory only, is redacted to `<REDACTED>` in logs and `--dry-run` output, and is never stored in `storage.local` or IndexedDB. The extension does not request the `cookies` permission.

## Capabilities

### Web video and adaptive streams

| Surface | Support | Behavior |
| --- | --- | --- |
| HLS (`.m3u8`) | Opt-in per `*.domain.com` | Prefetches segments in memory, remuxes MPEG-TS and split fMP4 audio into `.mp4`, handles AES-128 streams, and records live HLS streams. |
| MPEG-DASH (`.mpd`) | Opt-in per `*.domain.com` | Parses MPD manifests and `sidx` index boxes, then combines split audio and video through a progressive MP4 header-splice merger with `co64` promotion. |
| Direct video & embeds | Opt-in per `*.domain.com` | Captures `.mp4` and `.webm` files, common iframe embed players, and course pages via network hooks and passive `PerformanceObserver` discovery. |
| Social platforms | Facebook, Reddit, X, TikTok, Instagram | Platform adapters resolve post titles, authors, and video/audio renditions. |
| Subtitles (`[CC]`) | HLS subtitle playlists, `.vtt`, `.srt`, `<track>`, TTML/DFXP | Converts TTML/DFXP to VTT or SRT, strips SDH cues when enabled, and ranks tracks by BCP-47 language (English default). |
| Telegram WebK & WebA | `web.telegram.org/k/`, `web.telegram.org/a/`, `webk.telegram.org`, `webz.telegram.org` | Adds download buttons in the media viewer, right-click context menu, and multi-select batch toolbar, including restricted groups and channels. |
| YouTube | `youtube.com` | Bundles Addoncrop YouTube Downloader on first run (CrossPilot MV2 sandbox on Chrome/Edge, native MV2 on Firefox) with pause, resume, and cancel controls. |

### Player bar, queue, and storage

- **In-page player bar.** Docks a Shadow DOM control bar below active videos with Downloads, `[CC]` subtitle toggle, quality track selector, Screenshot, Cinema mode, Picture-in-Picture, and an A-B Looper. Toggle visibility or trigger quick capture with `Alt+G` and `Alt+Shift+G`.
- **Queue and download ledger.** Run jobs sequentially with `Queue`, control active transfers with `Pause All` / `Resume All`, and clear completed cards with `Clear Finished`. Transfer history and checkpoints persist in IndexedDB.
- **Direct Save Folder and auto-save.** `Auto-save without prompt` is on by default. On Chrome and Edge, you can also bind a **Direct Save Folder** (File System Access API) to bypass the browser's "Ask where to save" dialog and stream files directly into `video/`, `audio/`, and `docs/`.
- **Filename templates and metadata.** Format output paths using `{platform}`, `{author}`, `{title}`, `{quality}`, `{date}`, `{index}`, and `{ext}` with OS-safe path sanitization. Image captures embed provenance metadata into JPEG (EXIF/XMP) and PNG (`tEXt`).

### Optional 3-tier local bridge (`N_m3u8DL-RE`)

- **Hybrid HTTP companion + Native Messaging.** Prefers the persistent local HTTP server (`http://127.0.0.1:17890`) so MV3 service worker suspension never interrupts active downloads and unpacked extension reloads never break pairing; falls back automatically to Native Messaging (`com.megagrab.bridge`).
- **Send to RE and Copy CLI.** Send any captured manifest directly to the local bridge from the player bar or popup, or copy the generated `N_m3u8DL-RE` command.
- **Queued process manager & output verification.** Spawns `N_m3u8DL-RE` via `child_process.spawn` (no shell interpolation) with `cwd: saveDir` and `bridge/bin/` prepended to `PATH`, enforces `maxConcurrent = 2`, validates save names with `sanitizeSaveName()`, verifies non-empty media output on exit, and cleans up intermediate/temp files.
- **MP4 (`ffmpeg`) & MKV (`mkvmerge`) muxing + auto-organization.** Supports MP4 (`ffmpeg`) and MKV (`mkvmerge`) multi-audio/subtitle muxing (`--sub-format SRT|VTT`), preroll URL detection, service/title/episode helpers (`{Service}/{Title}`), and one-click `/tools/install` for `N_m3u8DL-RE` and `mkvmerge`.
- **Automatic binary discovery.** Checks `N_M3U8DL_RE_PATH` / `FFMPEG_PATH` / `MKVMERGE_PATH`, then `bridge/bin/` (and subdirectories), then your system `PATH`, probing binaries with `--version` / `-version`.

## Prerequisites

### Browser extension

- Chrome or Edge 120+ (Manifest V3), or Firefox 128+ (Manifest V2).
- Node.js 18+ if you want to build from source. No `npm install` step is needed.

### Local bridge (optional)

Required only if you want one-click `Send to RE` handoff from the extension:

- [Node.js 18+](https://nodejs.org/) (runs `bridge/host.mjs`)
- [N_m3u8DL-RE](https://github.com/nilaoda/N_m3u8DL-RE)
- [ffmpeg](https://ffmpeg.org/) (muxing and stream merging)

On Windows with [Scoop](https://scoop.sh/):

```powershell
scoop install n-m3u8dl-re-beta ffmpeg
```

You can also drop the `N_m3u8DL-RE` and `ffmpeg` binaries into `bridge/bin/` or point `N_M3U8DL_RE_PATH` at the executable.

## Installation

### Chrome and Edge (v120+)

1. Download and extract the Chrome `.zip` from [Releases](https://github.com/poVvisal/Mega-Grab/releases/latest), or run `npm run build` locally.
2. Open `chrome://extensions` or `edge://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select `dist/chrome/` (or the extracted folder).
4. Copy the 32-character Extension ID if you plan to register the optional local bridge.

### Firefox (v128+)

- **Persistent installation**
  1. Download the `.xpi` package from [Releases](https://github.com/poVvisal/Mega-Grab/releases/latest) or run `npm run pack`.
  2. Open `about:addons`, click the gear icon, and choose **Install Add-on From File...**.
  3. Select the `.xpi` file.
- **Temporary installation (development)**
  1. Run `npm run build`.
  2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox/manifest.json`.

### Local bridge setup (optional)

#### Option 1: Persistent HTTP companion server (recommended on Windows)

No Chrome Extension ID or registry keys required, and downloads survive MV3 service worker sleep:

```powershell
# Install and start as a headless Windows Scheduled Task (auto-starts at logon on 127.0.0.1:17890)
.\bridge\install.ps1

# Uninstall
.\bridge\install.ps1 -Uninstall

# Or run manually in a terminal
node bridge/host.mjs --http
```

#### Option 2: Native Messaging host (Chrome, Edge, Firefox)

The installer registers the Native Messaging host (`com.megagrab.bridge`) in user scope. Admin privileges are not required.

```powershell
# Preview the files and registry keys that will be written
node bridge/install-host.mjs --chrome-id=<32-char-extension-id> --browser=all --dry-run

# Install for Chrome, Edge, and Firefox
node bridge/install-host.mjs --chrome-id=<32-char-extension-id> --browser=all

# Install for Firefox only (no --chrome-id required)
node bridge/install-host.mjs --browser=firefox

# Uninstall
node bridge/install-host.mjs --browser=all --uninstall
```

Reload the extension after starting the HTTP companion or registering the native host so the popup picks up the connected bridge status.

## Usage

### Web streams

1. Open a page with video, click the Mega Grab toolbar icon, and enable `*.domain.com`.
2. The tab reloads and begins listening for HLS, DASH, and direct video requests as the video plays.
3. Use the docked player bar below the video or open the popup to pick a quality track, toggle `[CC]` captions, download in-browser, or click **Send to RE** / **Copy CLI**.

### Telegram WebK and WebA

1. Open `web.telegram.org/k/` or `web.telegram.org/a/`.
2. Download single items from the media viewer button or right-click menu.
3. For batch downloads (including restricted channels), select multiple messages and click `Download (N)` or `D/L` in the selection bar.

### Folder sorting

When **Sort into mega-grab/ folders** is enabled in Settings (on by default), Chrome and Edge route files into subfolders under your Downloads directory (or your chosen Direct Save Folder):

```text
Downloads/
└── mega-grab/
    ├── video/   # videos and matching .vtt / .srt subtitles
    ├── audio/   # audio files and voice messages
    └── docs/    # PDFs, archives, documents, and images
```

Firefox does not implement `downloads.onDeterminingFilename`, so Firefox saves directly to your default Downloads folder via native browser save.

## Troubleshooting

### Stream detection and browser downloads

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| No streams appear on a site | Domain is not allowlisted, or playback has not started | Click the toolbar icon, enable `*.domain.com`, reload, and press play. |
| Stream shows a DRM badge and will not download | Page uses EME/DRM protection | Mega Grab is detect-only for DRM and does not decrypt protected streams in-browser. |
| Chrome prompts "Save As" on every file | Chrome's "Ask where to save each file" setting is enabled | Bind a **Direct Save Folder** in the Mega Grab popup to write straight to disk without prompts. |
| Files do not sort into `mega-grab/` on Firefox | Firefox lacks `downloads.onDeterminingFilename` | Expected on Firefox; files go to your default Downloads directory. |
| Video downloads without sound | Site serves split video and audio streams | Select a muxed quality option in the track selector, or hand the manifest to the local `N_m3u8DL-RE` bridge. |

### Local bridge (`N_m3u8DL-RE`)

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| **Send to RE** is disabled (`BINARY_NOT_FOUND`) | `N_m3u8DL-RE` is not on `PATH` or in `bridge/bin/` | Install `N_m3u8DL-RE` (e.g. `scoop install n-m3u8dl-re-beta`), place it in `bridge/bin/`, or set `N_M3U8DL_RE_PATH`. |
| Bridge status shows disconnected | HTTP companion not running and Native host not registered (or wrong Chrome ID) | Run `.\bridge\install.ps1` (or `node bridge/host.mjs --http`), or re-run `node bridge/install-host.mjs --chrome-id=<id> --browser=<target>`, then reload the extension. |
| Output stays split or muxing fails | `ffmpeg` is missing from `PATH` and `bridge/bin/` | Install `ffmpeg` and restart the browser. |
| Third job stays queued | Concurrency limit reached (`maxConcurrent = 2`) | Wait for a running `[RE]` task to finish, or cancel a running job from its card. |

## Build and test

Requires Node.js 18+ (and Python 3 for ICM system-map verification inside `npm run check`). No `npm install` is required.

```powershell
# Syntax, manifest parity, contract symbols, and markdown/map link checks
npm run check

# Build unpacked dist/chrome/ (MV3) and dist/firefox/ (MV2)
npm run build
npm run build:chrome
npm run build:firefox

# Build unpacked outputs plus .zip and .xpi release archives
npm run pack

# Remove dist/
npm run clean

# Run unit tests (phases 1-5, including Native Messaging bridge tests)
node --test tests/*.test.mjs
```

For contributor architecture notes, cross-world contracts, and impact lookups, see [CONTEXT.md](CONTEXT.md).

## Disclaimer

- Mega Grab is intended for personal archiving, offline viewing, and educational use on media you own or have permission to download.
- Do not use this software to bypass access controls, circumvent DRM, or infringe copyright.
- The maintainers and contributors are not responsible for how third parties use this tool.

## Credits and license

- [N_m3u8DL-RE](https://github.com/nilaoda/N_m3u8DL-RE) for optional external HLS/DASH downloading
- [ffmpeg](https://ffmpeg.org/) for external stream muxing
- [Addoncrop YouTube Downloader](https://addoncrop.com/) and CrossPilot for bundled YouTube support

Licensed under the MIT License. See [LICENSE](LICENSE).
