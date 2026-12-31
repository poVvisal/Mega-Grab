---
type: object
cluster: build-release
universe: live
status: verified
path: scripts/build.mjs
anchor: "const REQUIRED_RUNTIME_FILES = ["
public: true
depends_on:
  - manifests/base.json
  - src/shared/tokens.css
  - src/ui.js
  - src/firefox-chrome-shim.js
  - vendor/crosspilot/html/offscreen.html
indirect_hits:
  - "Reads manifests/chrome.json, manifests/firefox.json, package.json, src/, vendor/crosspilot/, vendor/youtube-downloader/"
  - "Compiles light/dark token blocks from src/shared/tokens.css into Shadow DOM :host tokens in dist/*/ui.js"
  - "Packs vendor/youtube-downloader/ into bundled/youtube-downloader-files.json (Chrome) or copies directly (Firefox)"
  - "Outputs dist/chrome/, dist/firefox/, and deterministic .zip / .xpi release archives"
does_not_hit:
  - src/muxer.js
  - src/telegram/webk-batch.js
  - src/telegram/weba-batch.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Zero-Dep Build & Pack Pipeline

Node.js 18+ build and deterministic ZIP/XPI packager producing `dist/chrome/` (MV3) and `dist/firefox/` (MV2) with zero npm dependencies (`scripts/build.mjs`).

## Why this shape

Zero-dependency builds eliminate supply-chain churn and bundler opacity. A single ~375-line script handles manifest merging, Shadow DOM `:host` token injection from `src/shared/tokens.css`, target-specific YouTube Downloader packaging, asset validation (`REQUIRED_RUNTIME_FILES`), and deterministic archive creation.

## Shape & constraints

- `REQUIRED_RUNTIME_FILES` MUST stay in sync with every file added, renamed, or removed under `src/` (alongside `syncDynamicContentScripts` and `injectFrameScripts` in `src/background.js`).
- `MANIFEST_KEY_ORDER` controls deterministic key ordering in emitted `manifest.json`.
- Fails hard if `src/shared/tokens.css` light/dark blocks fail to parse or if any manifest-referenced asset is missing.
- `dist/` is generated output (gitignored); never edit files inside `dist/`.

## Connected to

- **owns:** `npm run build`, `npm run build:chrome`, `npm run build:firefox`, `npm run pack`, `npm run clean`.
- **owned-by:** Repository build & release toolchain.
- **joins:** `manifests/base.json`, `src/shared/tokens.css`, `src/ui.js`, `vendor/crosspilot/`, `vendor/youtube-downloader/`, `.github/workflows/release.yml`.
- **looks-like-but-is-not:** `scripts/check.mjs` (validates repo health; does not emit `dist/`).

## Surfaces

| Surface | Role |
|---|---|
| Local developer (`npm run build` / `npm run pack`) | Builds unpacked folders for browser loading and packages archives |
| `.github/workflows/release.yml` | Runs `npm run pack` to build release `.zip` and `.xpi` artifacts |

## See

- Source: `scripts/build.mjs`
