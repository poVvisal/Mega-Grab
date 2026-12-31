---
type: object
cluster: capture-download
universe: live
status: verified
path: src/engine.js
anchor: "const INIT_GUARD = Symbol.for(\"lgh:engine-initialized\")"
public: true
depends_on:
  - src/stream-utils.js
  - src/embed-extractors.js
  - src/courses/adapters.js
  - src/muxer.js
  - src/bridge.js
indirect_hits:
  - "postMessage channels lgh:main->iso and lgh:iso->main relayed by src/bridge.js"
  - "lgh_settings (prefetchEnabled, remuxMp4, downloadSubtitles, organizeFolders, autoSave)"
  - "Downloads/mega-grab/{video,audio,docs}/ folder routing via register-download-route"
does_not_hit:
  - src/telegram/content.js
  - src/popup.html
  - src/shared/tokens.css
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Stream Engine

`MAIN` world media interceptor, RAM segment prefetcher, and HLS/fMP4/direct downloader (`src/engine.js`, injected into allowlisted top frames and cross-origin player iframes).

## Why this shape

Page-level network traffic (`fetch`, `XHR`, `JSON.parse`, `TextDecoder`, `Worker`, `<video>` elements) is only observable inside the page `MAIN` world at `document_start`. Keeping capture, RAM prefetching, and segment assembly here lets the engine intercept playback zero-copy while delegating CORS/Referer fetches and download folder routing out to `src/background.js` over `src/bridge.js`.

## Shape & constraints

- Guarded by `Symbol.for("lgh:engine-initialized")` so double-injection (`registerContentScripts` + `webNavigation.onCommitted`) is a safe no-op.
- Calls `window.__LGH_UTILS__`, `window.__LGH_EMBEDS__`, `window.__LGH_COURSES__`, and `window.__LGH_MUXER__` opportunistically (must tolerate missing globals in partial contexts).
- Over 4,000 lines — always grep by function anchor (`handleCapturedManifestText`, `proxyRequest`, `prefetchNext`, `downloadPlaylistSegments`, `handlePlayerCommand`) before reading.
- Supports adaptive whole-segment → HTTP 206 Range chunked fallback, AES-128 decryption, HLS VTT subtitle merging, and magic-byte validation / PNG-JPEG wrapper stripping.

## Connected to

- **owns:** In-page `fetch`/`XHR`/`JSON.parse`/`TextDecoder`/`Worker` hooks, RAM segment LRU cache, active download task execution.
- **owned-by:** Dynamically injected by `src/background.js` (`syncDynamicContentScripts`, `injectFrameScripts`).
- **joins:** `src/bridge.js` (`CH_TO_ISOLATED` / `CH_TO_MAIN`), `src/muxer.js` (`__LGH_MUXER__`), `src/stream-utils.js` (`__LGH_UTILS__`), `src/embed-extractors.js` (`__LGH_EMBEDS__`), `src/courses/adapters.js` (`__LGH_COURSES__`).
- **looks-like-but-is-not:** `src/telegram/content.js` (Telegram WebK/WebA uses its own declarative queue and never runs `engine.js`).

## Surfaces

| Surface | Role |
|---|---|
| Allowlisted web pages & player iframes | Runs at `document_start` in `MAIN` world |
| `src/ui.js` & `src/popup.js` | Receives streams/tasks & sends download/pause/resume/cancel/player commands via `src/background.js` |

## See

- Source: `src/engine.js`
