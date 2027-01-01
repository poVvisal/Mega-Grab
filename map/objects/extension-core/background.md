---
type: object
cluster: extension-core
universe: live
status: verified
path: src/background.js
anchor: "function syncDynamicContentScripts()"
public: true
depends_on:
  - src/bridge.js
  - src/bridge-client.js
  - src/shared/bridge-protocol.js
  - src/engine.js
  - src/ui.js
  - src/offscreen-blobs.js
  - vendor/crosspilot/html/offscreen.html
indirect_hits:
  - "Dynamic injection filename lists in syncDynamicContentScripts & injectFrameScripts (must update when adding/renaming files in src/)"
  - "storage.local keys: lgh_allowed_domains, lgh_settings, lgh_theme, __APP_FILES__, __APP_DATA__"
  - "runtime messages lgh:* and streaming proxy Port lgh-proxy-stream"
  - "declarativeNetRequest session rules for CORS/Referer bypass"
  - "downloads.onDeterminingFilename + silent downloads.download({ saveAs: false }) routing into Downloads/mega-grab/{video,audio,docs}/"
  - "Chrome-only importScripts('js/crosspilot-bg.js') vs Firefox MV2 native background.scripts"
does_not_hit:
  - src/muxer.js
  - src/shared/tokens.css
test_path: "scripts/check.mjs"
last_verified: 2027-01-01
---

# Background Controller

Extension service worker (Chrome MV3) / event page (Firefox MV2) coordinating opt-in domain allowlisting, dynamic script injection, per-tab stream/task registries, DNR CORS/Referer proxy streaming, folder routing, and first-run YouTube Downloader seeding (`src/background.js`).

## Why this shape

Chrome MV3 and Firefox MV2 only grant `scripting`, `webNavigation`, `declarativeNetRequest`, and `downloads.onDeterminingFilename` inside the privileged background context. Centralizing state, iframe injection, and the `lgh-proxy-stream` Port here keeps page scripts isolated while unifying Chrome and Firefox runtime behavior behind `globalThis.browser ?? globalThis.chrome`.

## Shape & constraints

- Loads `js/crosspilot-bg.js` via `importScripts` only on Chrome MV3 (skipped on Firefox MV2, which runs YouTube scripts natively via `manifests/firefox.json`).
- Seeds `bundled/youtube-downloader-files.json` into `storage.local.__APP_FILES__` on first run (`ensureBundledYouTubeInstalled`).
- Maintains two injection paths for allowlisted domains: `syncDynamicContentScripts()` (`lgh-isolated`, `lgh-main`) and `webNavigation.onCommitted` → `injectFrameScripts(tabId, frameId)` for embedded cross-origin player iframes. Adding/renaming any file in `src/` requires updating both lists and `scripts/build.mjs`.
- `downloads.onDeterminingFilename` consumes short-lived download routes (`registerDownloadRoute` / `consumeDownloadRoute`) to sort files zero-copy into `mega-grab/{video,audio,docs}/` when `lgh_settings.organizeFolders !== false`.

## Connected to

- **owns:** `lgh_allowed_domains`, `lgh_settings`, `lgh_theme`, per-tab stream/task maps, `lgh-proxy-stream` Port host, DNR session rules, download filename organizer.
- **owned-by:** Registered by `manifests/chrome.json` (`service_worker`) and `manifests/firefox.json` (`background.scripts`).
- **joins:** `src/bridge.js`, `src/popup.js`, `src/firefox-chrome-shim.js`, `vendor/crosspilot/html/offscreen.html`.
- **looks-like-but-is-not:** `src/bridge.js` (`ISOLATED` content script relay, not the privileged worker).

## Surfaces

| Surface | Role |
|---|---|
| `src/bridge.js` | Sends `lgh:*` frame messages and streams `lgh-proxy-stream` fetches |
| `src/popup.js` | Queries `lgh:popup-get-state`, toggles domains/settings, controls downloads |
| `src/telegram/theme-bridge.js` | Shares `lgh_theme` / `lgh_settings` via `storage.local` |

## See

- Source: `src/background.js`
