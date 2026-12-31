---
type: object
cluster: downloads
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# Direct Browser Download

Browser-native file download path for progressive/single-stream URLs and completed task URLs via `background.download` and `background.download-url`.

## Why this shape

When YouTube provides a combined audio+video progressive stream (or a single audio/video track, or a completed transcode URL), delegating to the background worker's `downloads` permission avoids external dependencies.

## Shape

- Triggered from `js/content/youtube.js` and `js/popup.js` via `page.A.message.send("background.download", ...)` or `page.A.message.send("background.download-url", { url })`.
- Requires `"downloads"` and `"downloads.open"` in `manifest.json`; counter updates arrive via `background.downloads-counter:updated`.

Citations: `js/content/youtube.js` (`background.download`, `background.download-url`), `js/popup.js` (`background.download`, `background.download-url`), `manifest.json:84-86`

## Connected to

- **owns:** none
- **owned-by:** [Background Worker](../runtime/background-worker.md)
- **joins:** [Signature Decipherer](../youtube/signature-decipherer.md), [Background Transcode Tasks](background-transcode-tasks.md), [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md)
- **looks-like-but-is-not:** [Flixmate Companion](flixmate-companion.md) (external desktop downloader/muxer)

## If you change this

- **Hits:** [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md), [Background Worker](../runtime/background-worker.md) (`background.download*` handlers).
- **Does not hit:** [SABR Client](../youtube/sabr-client.md) in-browser streaming.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` / `popup.js` | sends download requests |
| `background.js` | executes browser download & updates `downloadsCount` |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js), [js/popup.js](../../../js/popup.js)
