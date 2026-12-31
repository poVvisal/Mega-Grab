---
type: object
cluster: downloads
universe: live
status: verified
verified_at: 2026-12-30
entity: js/vendor/background.js
---

# Flixmate Companion

Localhost WebSocket client (`127.0.0.1`) that offloads adaptive video+audio muxing and `ffmpeg` transcoding to the external Flixmate desktop app.

## Why this shape

High-resolution YouTube streams (1080p+) are split into separate `adaptiveFormats` video and audio tracks; offloading to a local `ffmpeg`-backed companion app avoids browser-side transcoding limits.

## Shape

- Transport: `ws://${t}:${this.port}` (connecting to `127.0.0.1`) with heartbeat, `sendMessage`, `sendResponse`, and `onMessage` in `js/vendor/background.js`.
- UI/control messages: `background.flixmate.add-download`, `background.flixmate.get-info`, `background.flixmate.get-downloads`, `background.flixmate.action`, `background.flixmate.open-folder`, `background.flixmate.open-download-page`.

Citations: `js/vendor/background.js` (`ws://${t}:${this.port}`, `Sending response to flixmate service.`), `js/content/youtube.js` (`background.flixmate.*`), `js/popup.js` (`background.flixmate.*`), `js/options.js` (`background.flixmate.get-info`)

## Connected to

- **owns:** none
- **owned-by:** [Background Worker](../runtime/background-worker.md)
- **joins:** [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md), [Options Page](../ui/options-page.md)
- **looks-like-but-is-not:** [Background Transcode Tasks](background-transcode-tasks.md) (extension-managed MP3/MP4 task polling)

## If you change this

- **Hits:** [Background Worker](../runtime/background-worker.md), [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md), [Options Page](../ui/options-page.md).
- **Does not hit:** [Signature Decipherer](../youtube/signature-decipherer.md) `base.js` extraction.

## Surfaces

| Surface | Role |
|---|---|
| `vendor/background.js` | maintains WS connection to `127.0.0.1` |
| `youtube.js` / `popup.js` | dispatches `background.flixmate.add-download` |
| Flixmate desktop app | external WS peer running `ffmpeg` |

## See

- Source: [js/vendor/background.js](../../../js/vendor/background.js), [js/background.js](../../../js/background.js)
