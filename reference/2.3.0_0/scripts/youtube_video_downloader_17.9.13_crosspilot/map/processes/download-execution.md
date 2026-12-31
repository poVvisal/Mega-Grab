---
type: process
status: verified
verified_at: 2026-12-30
consumes:
  - ../objects/youtube/player-response-extractor.md
  - ../objects/youtube/signature-decipherer.md
  - ../objects/youtube/sabr-client.md
produces:
  - ../objects/downloads/direct-browser-download.md
  - ../objects/downloads/flixmate-companion.md
  - ../objects/downloads/background-transcode-tasks.md
---

# download-execution

Routes a selected YouTube format to one of three download backends: direct browser download, in-browser SABR streaming, or external/background muxing.

## Input → Movement → Output

Takes a user's format/quality selection and `playerResponse` from the UI (`youtube.js` or `popup.js`). Dispatches to direct `background.download`, in-browser `sabrDownload`, `background.flixmate.add-download`, or async `generate-mp3/mp4-download` tasks. Outputs a saved media file on disk and updates `downloadsCount`.

## Why this shape

Progressive streams can download directly via `chrome.downloads`, whereas high-res adaptive tracks require either SABR segment streaming or `ffmpeg` muxing (via Flixmate or background task).

## Steps

1. **Direct path:** For progressive or single-track URLs, UI sends `background.download` or `background.download-url` (`js/content/youtube.js`, `js/popup.js`).
2. **SABR path:** `youtubeDownloader.sabrDownload` streams adaptive audio/video via `serverAbrStreamingUrl` + `videoPlaybackUstreamerConfig` + `poToken`, refreshing tokens on `streamProtectionStatusUpdate` and `reloadPlayerResponse`.
3. **Flixmate path:** UI sends `background.flixmate.add-download`; `js/vendor/background.js` forwards the job over WebSocket (`127.0.0.1`) to the Flixmate desktop app for `ffmpeg` muxing.
4. **Background MP3/MP4 task path:** UI sends `background.youtube-downloader.generate-mp3-download` or `generate-mp4-download` with `playerResponse`, polls `download-status` by `taskId`, and triggers `background.download-url` on `state === "complete"`.

## If you change this

- **Hits:** [YouTube Page Overlay](../objects/ui/youtube-overlay.md), [Toolbar Popup](../objects/ui/toolbar-popup.md), [Background Worker](../objects/runtime/background-worker.md).
- **Does not hit:** [Options Page](../objects/ui/options-page.md) (except Flixmate status display).

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` / `popup.js` | initiates download path & polls task status |
| `background.js` / `vendor/background.js` | executes browser download, task polling, or Flixmate WS |

## See

- Objects: [Direct Browser Download](../objects/downloads/direct-browser-download.md), [SABR Client](../objects/youtube/sabr-client.md), [Flixmate Companion](../objects/downloads/flixmate-companion.md), [Background Transcode Tasks](../objects/downloads/background-transcode-tasks.md)
- Source: [js/content/youtube.js](../../js/content/youtube.js), [js/popup.js](../../js/popup.js), [js/vendor/background.js](../../js/vendor/background.js)
