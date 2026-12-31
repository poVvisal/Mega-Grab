---
type: process
status: verified
verified_at: 2026-12-30
consumes:
  - ../objects/ui/youtube-overlay.md
  - ../objects/youtube/innertube-and-potoken.md
  - ../objects/runtime/background-worker.md
produces:
  - ../objects/youtube/player-response-extractor.md
---

# player-response-extraction

Resolves a YouTube video's `playerResponse` (`streamingData`, `videoDetails`, `playerConfig`) across three fallback tiers.

## Input → Movement → Output

Takes a `videoId` (and optional `reloadPlaybackContext`). Cascades from live page state to Innertube (`youtubei.js` + `poToken`) to background watch-page JSON/HTML scraping. Outputs a normalized `playerResponse` object for format selection, deciphering, or SABR streaming.

## Why this shape

YouTube intermittently omits `streamingData` or rejects unauthenticated requests on any single endpoint; cascading across page DOM, Innertube, and `pbj=1`/HTML scraping maximizes reliability.

## Steps

1. In-page check: `getPlayerResponseFromPage` in `js/content/youtube.js` reads `ytInitialPlayerResponse` from the active YouTube tab (also exposed via `content.get-player-response`).
2. Innertube call: `Di.getPlayerResponse` in `js/content/youtube.js` queries `watchEndpoint` with `signatureTimestamp`, `visitorData`, and `poToken` (minted via `getChallengeFromApi` / `webPoMinter`).
3. Background JSON fallback: `F` in `js/vendor/background.js` fetches `?v=<id>&pbj=1` with `x-youtube-client-name: 1`, `x-youtube-client-version`, and `x-youtube-identity-token` (refreshing via `D` on `reload === "now"`).
4. Background HTML fallback: `$` in `js/vendor/background.js` fetches `?v=<id>&hl=en&bpctr=...` and extracts `ytInitialPlayerResponse = ({.+?});`.

## If you change this

- **Hits:** [signature-and-n-deciphering](signature-and-n-deciphering.md), [download-execution](download-execution.md), [Toolbar Popup](../objects/ui/toolbar-popup.md).
- **Does not hit:** [Flixmate Companion](../objects/downloads/flixmate-companion.md) WebSocket transport.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js` | runs tiers 1–2 and serves `content.get-player-response` |
| `vendor/background.js` | runs tiers 3–4 (`O`, `F`, `$`, `D`) |

## See

- Objects: [Player Response Extractor](../objects/youtube/player-response-extractor.md), [Innertube & PoToken](../objects/youtube/innertube-and-potoken.md)
- Source: [js/content/youtube.js](../../js/content/youtube.js), [js/vendor/background.js](../../js/vendor/background.js)
