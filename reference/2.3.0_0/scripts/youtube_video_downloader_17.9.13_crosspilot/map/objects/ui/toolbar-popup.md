---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/popup.js
---

# Toolbar Popup

Browser-action popup (`popup.html` + `js/popup.js` + `css/popup.css`) displaying detected YouTube video info, download options, Flixmate queue, and notifications.

## Why this shape

Users may trigger downloads or inspect active Flixmate/browser download counts from the toolbar icon without scrolling to the in-page YouTube button.

## Shape

- HTML entrypoint loads `runtime.js`, `all.js`, `page.js`, `download.js`, `popup.js`.
- Queries active tab via `content.get-player-response` and background via `background.youtube-downloader.get-video-info`, `background.flixmate.get-downloads`, `background.downloads-counter.get-count`.
- Subscribes to `background.downloads-counter:updated` and `background.subscriptions.*`.

Citations: `popup.html:1-17`, `js/popup.js` (`content.get-player-response`, `background.youtube-downloader.get-video-info`, `background.flixmate.get-downloads`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`browser_action`)
- **joins:** [Vendor Runtimes](../runtime/vendor-runtimes.md), [YouTube Page Overlay](youtube-overlay.md), [Background Worker](../runtime/background-worker.md), [Direct Browser Download](../downloads/direct-browser-download.md), [Flixmate Companion](../downloads/flixmate-companion.md), [Background Transcode Tasks](../downloads/background-transcode-tasks.md)
- **looks-like-but-is-not:** [YouTube Page Overlay](youtube-overlay.md) (`youtube.js` runs in-page)

## If you change this

- **Hits:** [Background Worker](../runtime/background-worker.md) (`background.*` contracts), [YouTube Page Overlay](youtube-overlay.md) (`content.get-player-response`).
- **Does not hit:** [Signature Decipherer](../youtube/signature-decipherer.md) `base.js` AST extraction.

## Surfaces

| Surface | Role |
|---|---|
| Browser toolbar | user opens popup |
| `youtube.js` / `background.js` | supplies `playerResponse` and download state |

## See

- Source: [js/popup.js](../../../js/popup.js), [popup.html](../../../popup.html)
