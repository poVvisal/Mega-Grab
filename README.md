<div align="center">

<img src="src/icons/icon128.png" alt="Mega Grab icon" width="72" height="72">

# Mega Grab

Browser extension for downloading HLS and direct video streams, Telegram WebK and WebA media, and YouTube videos in Chrome, Edge, and Firefox.

[![Release](https://img.shields.io/github/v/release/poVvisal/Mega-Grab?style=flat-square&color=2563eb)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![Chrome MV3](https://img.shields.io/badge/Chrome%20%2F%20Edge-MV3%20(120%2B)-1e293b?style=flat-square)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![Firefox MV2](https://img.shields.io/badge/Firefox-MV2%20(128%2B)-1e293b?style=flat-square)](https://github.com/poVvisal/Mega-Grab/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-15803d?style=flat-square)](LICENSE)

[Install](#install) · [Quick usage](#quick-usage) · [Folder sorting](#folder-sorting) · [Build from source](#build-from-source)

</div>

## What it handles

| Surface | Support | Notes |
| --- | --- | --- |
| Web video & HLS | Opt-in per base domain (`*.site.com`) | Prefetches HLS segments in memory, merges MPEG-TS and split fMP4 audio into `.mp4`, handles AES-128 streams, and supports direct `.mp4` / `.webm` files plus common embed players and course pages. |
| Subtitles (`[CC]`) | HLS subtitle playlists, `.vtt`, `.srt`, and `<track>` | Shows a `[CC]` toggle on the in-page player bar and per-video language selector (English default) so you can download with or without captions. |
| Telegram WebK & WebA | `web.telegram.org/k/` and `web.telegram.org/a/` | Adds download buttons in the media viewer, right-click context menu, and multi-select batch toolbar, including restricted groups and channels. |
| YouTube | `youtube.com` | Bundles Addoncrop YouTube Downloader on first run (CrossPilot MV2 sandbox on Chrome/Edge, native MV2 on Firefox) with pause, resume, and cancel controls. |

## Install

### Chrome and Edge (v120+)

1. Download and extract the Chrome `.zip` from [Releases](https://github.com/poVvisal/Mega-Grab/releases/latest), or run `npm run build` locally.
2. Open `chrome://extensions` or `edge://extensions` and turn on Developer mode.
3. Click **Load unpacked** and select `dist/chrome/` (or the extracted folder).

### Firefox (v128+)

1. Download the `.xpi` package from [Releases](https://github.com/poVvisal/Mega-Grab/releases/latest), or run `npm run build` locally.
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and select `dist/firefox/manifest.json` (or install the `.xpi` directly).

## Quick usage

- **Web streams are opt-in.** Click the Mega Grab toolbar icon on a site and enable `*.domain.com`. The tab reloads, detects streams as you play them, and docks a player bar below the video with Downloads, `[CC]` toggle, Screenshot, Cinema mode, Picture-in-Picture, and an A-B Looper.
- **Queue and bulk controls.** Use `Queue` to run downloads sequentially, `Pause All` / `Resume All` for active jobs, and `Clear Finished` to clean up completed cards.
- **Telegram batch downloads.** Select multiple messages on WebK (`/k/`) or WebA (`/a/`), including restricted channels, then click the inline `Download (N)` or `D/L` button in the selection bar. Batch saves go straight to your Downloads folder without save dialogs.

## Folder sorting

When **Sort into mega-grab/ folders** is enabled in Settings (on by default), Chrome and Edge route saves automatically into subfolders under your browser's Downloads directory:

```text
Downloads/
└── mega-grab/
    ├── video/   # videos and matching .vtt / .srt subtitles
    ├── audio/   # audio files and voice messages
    └── docs/    # PDFs, archives, documents, and images
```

Firefox does not implement `downloads.onDeterminingFilename`, so Firefox saves files directly to your default Downloads folder.

## Build from source

Requires Node.js 18+ with no `npm install` step (zero runtime dependencies).

```bash
npm run check   # JS syntax, manifest parity, and markdown link checks
npm run build   # builds unpacked dist/chrome/ and dist/firefox/
npm run pack    # builds unpacked outputs plus .zip and .xpi archives
npm run clean   # removes dist/
```

## License

MIT. See [LICENSE](LICENSE).
