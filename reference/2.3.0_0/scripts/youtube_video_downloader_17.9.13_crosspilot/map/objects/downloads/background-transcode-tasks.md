---
type: object
cluster: downloads
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# Background Transcode Tasks

Async MP3/MP4 generation tasks (`generate-mp3-download`, `generate-mp4-download`) polled via `download-status` and handed off to `background.download-url`.

## Why this shape

Converting or muxing streams into MP3/MP4 takes longer than a single request-response cycle, so the UI submits a `playerResponse`-backed job, receives a `taskId`, and polls until `status.state === "complete"`.

## Shape

- Start jobs: `page.A.message.send("background.youtube-downloader.generate-mp3-download", { ...request, playerResponse })` and `generate-mp4-download`, returning `response.data?.taskId`.
- Poll status: `page.A.message.send("background.youtube-downloader.download-status", { taskId })`.
- Complete: when `response.data.status.state === "complete"`, triggers `page.A.message.send("background.download-url", { url: response.data.status.downloadUrl })`.

Citations: `js/content/youtube.js` (`generateMP3Download`, `generateMP4Download`, `getDownloadStatus`), `js/popup.js` (`background.youtube-downloader.*`)

## Connected to

- **owns:** none
- **owned-by:** [Background Worker](../runtime/background-worker.md)
- **joins:** [Player Response Extractor](../youtube/player-response-extractor.md), [Direct Browser Download](direct-browser-download.md), [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md)
- **looks-like-but-is-not:** [Flixmate Companion](flixmate-companion.md) (WebSocket-controlled local desktop app)

## If you change this

- **Hits:** [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md), [Background Worker](../runtime/background-worker.md).
- **Does not hit:** [Extension Manifest](../runtime/manifest.md) content-script matches.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` / `popup.js` | submits jobs and polls `taskId` |
| `background.js` | manages task lifecycle and returns `downloadUrl` |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js), [js/popup.js](../../../js/popup.js)
