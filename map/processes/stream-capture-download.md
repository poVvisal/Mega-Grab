---
type: process
status: verified
consumes: [../objects/capture-download/stream-engine.md, ../objects/capture-download/stream-utils.md, ../objects/capture-download/embed-extractors.md, ../objects/capture-download/course-adapters.md]
produces: [../objects/capture-download/muxer.md, ../objects/extension-core/bridge.md, ../objects/extension-core/background.md, ../objects/ui-surfaces/player-bar.md, ../objects/ui-surfaces/popup.md]
indirect_hits:
  - "runtime.Port lgh-proxy-stream with declarativeNetRequest CORS/Referer session rules"
  - "Zero-copy ArrayBuffer transfer across ISOLATED -> MAIN postMessage"
  - "downloads.onDeterminingFilename sorting into Downloads/mega-grab/{video,audio,docs}/"
does_not_hit:
  - src/telegram/content.js
  - src/firefox-chrome-shim.js
---

# Stream Capture, Proxy Fetch & Remux Download

End-to-end flow from detecting media/embeds/course lessons in `MAIN` world to CORS-bypassed segment downloading, in-browser remuxing, and organized folder saving.

## Input → Movement → Output

`src/engine.js` intercepts manifests, `<video>` sources, third-party player embeds (`__LGH_EMBEDS__`), and LMS lessons/attachments (`__LGH_COURSES__`), then classifies, pairs, and groups them with `__LGH_UTILS__` and publishes streams through `src/bridge.js` to `src/background.js`, `src/ui.js`, and `src/popup.js`. When the user triggers a download, `src/engine.js` fetches segments (falling back to HTTP 206 Range chunks or the `lgh-proxy-stream` DNR proxy), validates magic bytes / strips image wrappers, optionally merges HLS VTT subtitles, and remuxes TS/fMP4 tracks via `window.__LGH_MUXER__`. Before saving, `src/engine.js` registers a short-lived download route so `src/background.js`'s `downloads.onDeterminingFilename` places the output into `Downloads/mega-grab/{video,audio,docs}/`.

## Why this shape

Page-origin `fetch` fails on cross-origin CDNs that enforce `Referer` or CORS headers, while background service workers cannot see MSE/HLS playback or hold page-context tokens. Splitting interception & muxing (`MAIN`) from DNR header rewriting & download routing (`background.js`) over a zero-copy transferable `ArrayBuffer` Port solves both constraints without native binaries.

## Steps

1. Intercept manifests/media and scan embeds/courses — `src/engine.js` -> `function handleCapturedManifestText(text, sourceUrl)`, `src/embed-extractors.js` -> `function scanDocumentForEmbeds(doc)`, `src/courses/adapters.js` -> `async function scanCoursePage(doc, fetchImpl)`.
2. Classify, pair 200 ms video+audio tracks, group HLS variants, and filter headers — `src/stream-utils.js` -> `function pairTracks(media, windowMs = DEFAULT_PAIR_WINDOW_MS)`.
3. Relay stream/task registry updates to top-frame UI and popup — `src/bridge.js` -> `const CH_TO_ISOLATED = "lgh:main->iso"`.
4. Stream CORS/Referer-bypassed segment fetches via `lgh-proxy-stream` Port with zero-copy `ArrayBuffer` transfer — `src/engine.js` -> `function proxyRequest(url, responseType, signal, onProgress, headers = {}, customReferer = null)` and `src/bridge.js` -> `const port = api.runtime.connect({ name: "lgh-proxy-stream" });`.
5. Remux MPEG-TS or merge dual-track fMP4 in memory — `src/muxer.js` -> `function remuxTsToMp4(videoSegments, separateAudioSegments = null)` and `function muxFmp4Tracks(videoInitBuf, videoSegBufs, audioInitBuf, audioSegBufs)`.
6. Register download route and sort saved file into `mega-grab/{video,audio,docs}/` — `src/engine.js` -> `function registerDownloadRoute(url, fileName, folder)` and `src/background.js` -> `api.downloads.onDeterminingFilename.addListener((item, suggest) => {`.

## Surfaces

| Surface | Role |
|---|---|
| `src/ui.js` & `src/popup.js` | Display detected streams/attachments and compact task progress cards |
| `src/engine.js` & `src/muxer.js` | Prefetch, download, validate, and remux media |
| `src/background.js` | Enforces DNR proxy rules and `Downloads/mega-grab/` folder placement |

## See

- Objects: [stream-engine.md](../objects/capture-download/stream-engine.md), [stream-utils.md](../objects/capture-download/stream-utils.md), [embed-extractors.md](../objects/capture-download/embed-extractors.md), [course-adapters.md](../objects/capture-download/course-adapters.md), [muxer.md](../objects/capture-download/muxer.md), [bridge.md](../objects/extension-core/bridge.md), [background.md](../objects/extension-core/background.md)
- Source: `src/engine.js`
