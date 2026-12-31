---
type: process
status: verified
consumes: [../objects/build-release/manifests.md, ../objects/ui-surfaces/design-system.md, ../objects/extension-core/youtube-crosspilot-boundary.md]
produces: [../objects/build-release/repo-checker.md, ../objects/build-release/build-pipeline.md, ../objects/build-release/release-workflow.md]
indirect_hits:
  - "Generates unpacked dist/chrome/ (MV3) and dist/firefox/ (MV2) + deterministic .zip / .xpi archives"
  - "Runs map/_tools/map_check.py (writes map/check.md) and map/_tools/links.py inside npm run check"
  - "Publishes dist/*.zip, dist/*.xpi, and dist/SHA256SUMS.txt to GitHub Releases on push to main or v* tag"
does_not_hit:
  - src/muxer.js
  - src/telegram/weba-batch.js
---

# Build, Verify & Release

Zero-dependency validation, dual-browser packaging (`dist/chrome/` MV3 + `dist/firefox/` MV2), and GitHub Release publication.

## Input → Movement → Output

Before packaging, `npm run check` (`scripts/check.mjs`) verifies JS syntax, `manifests/base.json` ↔ `package.json` version parity, contract symbols, `CONTEXT.md` hygiene, and ICM System Map checks (`map_check.py` + `links.py`). `npm run pack` (`scripts/build.mjs --pack`) merges target manifests, compiles `src/shared/tokens.css` into Shadow DOM `:host` tokens inside `dist/*/ui.js`, packs `vendor/youtube-downloader/` into `bundled/youtube-downloader-files.json` (Chrome) or copies it natively with `src/firefox-chrome-shim.js` (Firefox), validates `REQUIRED_RUNTIME_FILES`, and writes deterministic `.zip` / `.xpi` archives. On `main` or `v*` tags, `.github/workflows/release.yml` tests archive integrity, computes `SHA256SUMS.txt`, and publishes the GitHub Release.

## Why this shape

Maintaining one zero-dep Node builder and one unified `npm run check` gate guarantees that Chrome MV3 and Firefox MV2 artifacts stay byte-deterministic, token-synchronized, and verified against both code contracts and the ICM System Map before any release goes live.

## Steps

1. Run syntax, version parity, contract symbols, `CONTEXT.md` hygiene, and System Map checks — `scripts/check.mjs` -> `const CONTRACT_SYMBOLS = [`.
2. Merge `manifests/base.json` with `chrome.json` / `firefox.json` and enforce key ordering — `scripts/build.mjs` -> `const MANIFEST_KEY_ORDER = [`.
3. Compile `src/shared/tokens.css` light/dark blocks into Shadow DOM `:host` tokens and package target vendor assets — `scripts/build.mjs` -> `function packBundledGuestExtension(sourceDir, outFile)`.
4. Validate `REQUIRED_RUNTIME_FILES` and manifest-referenced assets, then pack `.zip` and `.xpi` — `scripts/build.mjs` -> `const REQUIRED_RUNTIME_FILES = [`.
5. Verify archives (`unzip -t`), generate `SHA256SUMS.txt`, and publish GitHub Release `v<version>` — `.github/workflows/release.yml` -> `name: Build & Release`.

## Surfaces

| Surface | Role |
|---|---|
| Local developer (`npm run check`, `npm run build`, `npm run pack`) | Builds unpacked extensions for local Chrome/Firefox testing |
| GitHub Actions (`.github/workflows/release.yml`) | Runs CI checks and publishes release artifacts |

## See

- Objects: [manifests.md](../objects/build-release/manifests.md), [design-system.md](../objects/ui-surfaces/design-system.md), [youtube-crosspilot-boundary.md](../objects/extension-core/youtube-crosspilot-boundary.md), [repo-checker.md](../objects/build-release/repo-checker.md), [build-pipeline.md](../objects/build-release/build-pipeline.md), [release-workflow.md](../objects/build-release/release-workflow.md)
- Source: `scripts/build.mjs`
