---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/youtube.js
---

# YouTube Page Overlay

In-page Vue 3 UI (`js/content/youtube.js` + `css/content/youtube.css`) injected on `*://*.youtube.com/*` that renders format/quality pickers and drives extraction & downloads.

## Why this shape

Embedding the UI directly on YouTube watch pages lets users pick formats/qualities in context while keeping heavy `youtubei.js` / SABR / `base.js` extraction co-located with the active tab's DOM and cookies.

## Shape

- Loaded at `document_end` on `*://*.youtube.com/*` (excluding `/embed/*` and `accounts.youtube.com`) after `runtime.js`, `all.js`, `page.js`, `download.js`.
- Holds reactive `state` (`playerResponse`, `info`, `downloadsCount: { browser, flixmate, total }`).
- Handles `content.get-player-response` and `content.youtube-downloader.decipher` for other contexts (e.g. popup).

Citations: `manifest.json:25-41`, `js/content/youtube.js` (`state`, `content.get-player-response`, `content.youtube-downloader.decipher`)

## Connected to

- **owns:** [Innertube & PoToken](../youtube/innertube-and-potoken.md), [SABR Client](../youtube/sabr-client.md)
- **owned-by:** [Extension Manifest](../runtime/manifest.md)
- **joins:** [Vendor Runtimes](../runtime/vendor-runtimes.md), [Background Worker](../runtime/background-worker.md), [Direct Browser Download](../downloads/direct-browser-download.md), [Flixmate Companion](../downloads/flixmate-companion.md), [Background Transcode Tasks](../downloads/background-transcode-tasks.md)
- **looks-like-but-is-not:** [Toolbar Popup](toolbar-popup.md) (`popup.js` runs in the browser-action popup, not injected into YouTube)

## If you change this

- **Hits:** [Toolbar Popup](toolbar-popup.md) (if `content.*` handlers change), [Background Worker](../runtime/background-worker.md) (if `background.*` calls change).
- **Does not hit:** [Options Page](options-page.md) settings UI.

## Surfaces

| Surface | Role |
|---|---|
| YouTube tab | renders download controls & runs extraction |
| `popup.js` | queries `content.get-player-response` |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js), [css/content/youtube.css](../../../css/content/youtube.css)
