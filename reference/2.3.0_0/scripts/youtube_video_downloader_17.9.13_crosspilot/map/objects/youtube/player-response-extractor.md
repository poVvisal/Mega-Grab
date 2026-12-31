---
type: object
cluster: youtube
universe: live
status: verified
verified_at: 2026-12-30
entity: js/vendor/background.js
---

# Player Response Extractor

Three-tier extractor that obtains YouTube `playerResponse` (`streamingData`, `videoDetails`, `playerConfig`) from the active page, Innertube, or watch-page endpoints.

## Why this shape

YouTube frequently blocks or degrades a single extraction path (missing `streamingData`, stale client tokens, or BotGuard checks), so the extension cascades from live page state to Innertube to watch-page JSON/HTML scraping.

## Shape

- **In-page:** `getPlayerResponseFromPage` in `js/content/youtube.js` reads `ytInitialPlayerResponse` from the live DOM/page context; also responds to `content.get-player-response` messages.
- **Innertube:** `Di.getPlayerResponse` in `js/content/youtube.js` calls `watchEndpoint` with `signatureTimestamp`, `poToken`, and `reloadPlaybackContext`.
- **Background fallback:** `F` (`?v=<id>&pbj=1` JSON with `x-youtube-client-name: 1`, `x-youtube-client-version`, `x-youtube-identity-token`) and `$` (`?v=<id>&hl=en&bpctr=...` HTML regex `/ytInitialPlayerResponse\s*=\s*({.+?})\s*;/`) in `js/vendor/background.js`.

Citations: `js/content/youtube.js` (`getPlayerResponseFromPage`, `content.get-player-response`, `Di.getPlayerResponse`), `js/vendor/background.js` (`F`, `$`, `O`, `D`)

## Connected to

- **owns:** none
- **owned-by:** [Background Worker](../runtime/background-worker.md), [Innertube & PoToken](innertube-and-potoken.md)
- **joins:** [Signature Decipherer](signature-decipherer.md), [SABR Client](sabr-client.md), [Toolbar Popup](../ui/toolbar-popup.md)
- **looks-like-but-is-not:** [Signature Decipherer](signature-decipherer.md) (deciphering transforms URLs *after* `playerResponse` is obtained)

## If you change this

- **Hits:** [Signature Decipherer](signature-decipherer.md), [SABR Client](sabr-client.md), [Background Transcode Tasks](../downloads/background-transcode-tasks.md) (which receives `playerResponse` in request payloads).
- **Does not hit:** [Direct Browser Download](../downloads/direct-browser-download.md) file-saving mechanics.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | extracts in-page & Innertube `playerResponse` |
| `popup.js` | requests `content.get-player-response` |
| `vendor/background.js` | runs watch-page JSON/HTML fallback |

## See

- Source: [js/content/youtube.js](../../../js/content/youtube.js), [js/vendor/background.js](../../../js/vendor/background.js)
