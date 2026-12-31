---
type: object
cluster: build-release
universe: live
status: verified
path: manifests/base.json
anchor: "\"manifest_version\": 3,"
public: true
depends_on:
  - src/background.js
  - src/popup.html
  - src/shared/tokens.css
  - src/shared/ui-core.js
  - src/telegram/theme-bridge.js
  - src/telegram/content.js
  - src/telegram/webk-batch.js
  - src/telegram/weba-batch.js
  - src/telegram/styles.css
indirect_hits:
  - "Merged with manifests/chrome.json (MV3, min Chrome 120, sandbox) and manifests/firefox.json (MV2, Gecko 128+, native YouTube scripts) by scripts/build.mjs"
  - "version is the single source of truth checked against package.json and used for release tag v<version> in .github/workflows/release.yml"
  - "Declares permissions, host_permissions, web_accessible_resources, icons, action popup, and Telegram content_scripts"
does_not_hit:
  - src/muxer.js
  - src/stream-utils.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Extension Manifests

Shared base manifest (`manifests/base.json`) merged by `scripts/build.mjs` with Chrome MV3 (`manifests/chrome.json`) and Firefox 128+ MV2 (`manifests/firefox.json`) overrides.

## Why this shape

Chrome MV3 requires `service_worker`, `action`, and CrossPilot's `sandbox` page, while Firefox 128+ runs Mega Grab as MV2 with `browser_action`, native `background.scripts` + YouTube `content_scripts`, and `gecko` settings. Keeping shared permissions, version, icons, and Telegram scripts in `base.json` prevents Chrome/Firefox drift.

## Shape & constraints

- `manifests/base.json` `version` MUST equal `package.json` `version` (enforced by `scripts/check.mjs` and read by `.github/workflows/release.yml` to compute tag `v<version>`).
- Adding a new top-level manifest key requires checking `MANIFEST_KEY_ORDER` in `scripts/build.mjs`.
- Any file referenced in `content_scripts`, `web_accessible_resources`, `action`, or `icons` is validated on disk by `validateManifestAssets` in `scripts/build.mjs`.

## Connected to

- **owns:** Canonical extension version, permissions, declarative Telegram `content_scripts`, action popup, icons.
- **owned-by:** Build configuration merged into `dist/chrome/manifest.json` and `dist/firefox/manifest.json`.
- **joins:** `manifests/chrome.json`, `manifests/firefox.json`, `scripts/build.mjs`, `scripts/check.mjs`, `.github/workflows/release.yml`, `package.json`.
- **looks-like-but-is-not:** `vendor/youtube-downloader/manifest.json` (guest extension manifest) or `reference/2.3.0_0/manifest.json` (`leftover`).

## Surfaces

| Surface | Role |
|---|---|
| `scripts/build.mjs` | Merges `base.json` + target override into final `manifest.json` |
| `scripts/check.mjs` | Verifies version parity with `package.json` |
| `.github/workflows/release.yml` | Extracts `version` for GitHub Release tags |

## See

- Source: `manifests/base.json`
