---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/background.js
---

# Background Worker

Extension background layer split across `js/vendor/background.js` (unobfuscated shared library chunk) and `js/background.js` (obfuscated main router and task handler).

## Why this shape

Separating vendor/shared utilities (`youtubei.js`, watch-page fallback, Flixmate WS client) into `js/vendor/background.js` keeps webpack chunking modular while `js/background.js` orchestrates `background.*` message handlers, download counters, and MP3/MP4 task state.

## Shape

- `js/vendor/background.js`: watch-page JSON (`?v=<id>&pbj=1`) and HTML (`ytInitialPlayerResponse`) extractors, `youtubei.js` player/cipher (`base.js`), and Flixmate WebSocket client (`127.0.0.1`).
- `js/background.js`: obfuscated main bundle handling `background.*` messages (`background.download`, `background.download-url`, `background.youtube-downloader.*`, `background.flixmate.*`, `background.downloads-counter.*`).

Citations: `js/vendor/background.js` (`F`, `$`, `O`, `ws://${t}:${this.port}`), `js/background.js` (`flixmate`), `js/content/youtube.js` (`page.A.message.send`)

## Connected to

- **owns:** [Player Response Extractor](../youtube/player-response-extractor.md) (fallback path), [Flixmate Companion](../downloads/flixmate-companion.md) (WS client)
- **owned-by:** [Extension Manifest](manifest.md)
- **joins:** [Vendor Runtimes](vendor-runtimes.md), [Direct Browser Download](../downloads/direct-browser-download.md), [Background Transcode Tasks](../downloads/background-transcode-tasks.md)
- **looks-like-but-is-not:** [YouTube Page Overlay](../ui/youtube-overlay.md) (`js/content/youtube.js` runs in the YouTube tab, not the background page)

## If you change this

- **Hits:** [Toolbar Popup](../ui/toolbar-popup.md), [Options Page](../ui/options-page.md), [YouTube Page Overlay](../ui/youtube-overlay.md) (any `background.*` message contract).
- **Does not hit:** [SABR Client](../youtube/sabr-client.md) in-page segment fetching.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` / `popup.js` / `options.js` | sends `background.*` messages |
| Flixmate desktop app | receives WS messages from `vendor/background.js` |

## See

- Source: [js/background.js](../../../js/background.js), [js/vendor/background.js](../../../js/vendor/background.js)
