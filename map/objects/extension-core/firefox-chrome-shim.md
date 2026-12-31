---
type: object
cluster: extension-core
universe: live
status: verified
path: src/firefox-chrome-shim.js
anchor: "RuleActionType: {"
public: true
depends_on:
  - manifests/base.json
indirect_hits:
  - "Loaded first in manifests/firefox.json background.scripts and YouTube content_scripts"
  - "Wraps callback-less chrome.* calls onto Promise-returning browser.* for Addoncrop YouTube Downloader"
does_not_hit:
  - manifests/chrome.json
  - src/muxer.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Firefox Chrome API Shim

Firefox 128+ MV2 compatibility shim polyfilling Promise-returning `chrome.*` APIs and Chrome `declarativeNetRequest` enum constants (`src/firefox-chrome-shim.js`).

## Why this shape

Firefox runs the bundled Addoncrop YouTube Downloader (`vendor/youtube-downloader/`) natively as MV2 scripts rather than inside CrossPilot's Chrome offscreen/sandbox bridge. Firefox's `chrome.*` namespace omits Promises on several APIs and lacks Chrome's `declarativeNetRequest` enum objects (`RuleActionType`, `HeaderOperation`, `ResourceType`, `DomainType`, `RequestMethod`), so loading this small shim first avoids forking vendor code.

## Shape & constraints

- No-ops cleanly outside Firefox (`if (!b || !c) return`).
- Must load **before** `src/background.js` and before `vendor/youtube-downloader/` scripts in `manifests/firefox.json`.
- Only included in Firefox builds (`scripts/build.mjs`).

## Connected to

- **owns:** `chrome.*` Promise wrapper and `declarativeNetRequest` enum polyfills on Firefox.
- **owned-by:** Declared in `manifests/firefox.json` and validated by `scripts/build.mjs`.
- **joins:** `src/background.js`, `vendor/youtube-downloader/` (native Firefox MV2 execution).
- **looks-like-but-is-not:** `vendor/crosspilot/html/offscreen.html` (Chrome-only MV2 emulator; Firefox uses this shim instead).

## Surfaces

| Surface | Role |
|---|---|
| Firefox MV2 background & YouTube scripts | Patches `globalThis.chrome` before guest scripts run |

## See

- Source: `src/firefox-chrome-shim.js`
