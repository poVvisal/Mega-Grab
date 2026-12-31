---
type: object
cluster: extension-core
universe: live
status: verified
path: vendor/crosspilot/html/offscreen.html
anchor: "<script src=\"../js/offscreen.js\"></script>"
public: true
depends_on:
  - manifests/base.json
indirect_hits:
  - "Chrome MV3 only: vendor/crosspilot/js/crosspilot-bg.js imported by src/background.js + sandbox page html/sandbox.html"
  - "Bundled guest vendor/youtube-downloader/ (Addoncrop v17.9.13) packed into bundled/youtube-downloader-files.json by scripts/build.mjs"
  - "Seeded into storage.local.__APP_FILES__ by ensureBundledYouTubeInstalled in src/background.js"
  - "Firefox MV2 skips CrossPilot entirely and loads vendor/youtube-downloader/ natively via manifests/firefox.json"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/telegram/content.js
test_path: ""
last_verified: 2026-12-31
---

# YouTube & CrossPilot Vendor Boundary

Integration boundary between Mega Grab and the bundled Addoncrop YouTube Downloader (`vendor/youtube-downloader/`, MV2 v17.9.13) running via CrossPilot's `offscreen` + `sandbox` runtime on Chrome MV3 (`vendor/crosspilot/`) or natively on Firefox MV2.

## Why this shape

Addoncrop YouTube Downloader is an MV2 guest extension that depends on MV2 background/eval capabilities blocked in Chrome MV3 service workers. Keeping `vendor/crosspilot/` and `vendor/youtube-downloader/` isolated behind build-time packing (`scripts/build.mjs`) and first-run storage seeding (`src/background.js`) lets Mega Grab ship YouTube downloading without mixing third-party bundles into `src/`.

## Shape & constraints

- **Chrome MV3 path:** `scripts/build.mjs` copies `vendor/crosspilot/` into `dist/chrome/` and packs `vendor/youtube-downloader/` into `bundled/youtube-downloader-files.json`; `src/background.js` imports `js/crosspilot-bg.js` and seeds `__APP_FILES__` on first run.
- **Firefox MV2 path:** `scripts/build.mjs` omits `vendor/crosspilot/` and copies `vendor/youtube-downloader/` directly into `dist/firefox/`, configured via `manifests/firefox.json` + `src/firefox-chrome-shim.js`.
- Treat `vendor/` as third-party code: keep custom edits minimal (only documented null-safety guards in `vendor/crosspilot/js/`) and never map internal vendor chunks individually.

## Connected to

- **owns:** Chrome MV3 offscreen/sandbox MV2 emulation boundary and guest YouTube extension assets.
- **owned-by:** Packaged by `scripts/build.mjs`, bootstrapped by `src/background.js`, configured by `manifests/chrome.json` and `manifests/firefox.json`.
- **joins:** `src/popup.js` (shows YouTube context card on `youtube.com/watch`), `src/firefox-chrome-shim.js` (Firefox native path).
- **looks-like-but-is-not:** `reference/2.3.0_0/` (`leftover` unpacked CrossPilot 2.3.0 snapshot, never packaged or executed).

## Surfaces

| Surface | Role |
|---|---|
| `scripts/build.mjs` | Copies/packs `vendor/crosspilot/` and `vendor/youtube-downloader/` per target |
| `src/background.js` | Imports `js/crosspilot-bg.js` (Chrome) and seeds `__APP_FILES__` |

## See

- Source: `vendor/crosspilot/html/offscreen.html`
