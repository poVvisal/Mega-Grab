---
type: object
cluster: extension-core
universe: live
status: verified
path: src/bridge.js
anchor: "const INIT_GUARD = Symbol.for(\"lgh:bridge-initialized\")"
public: true
depends_on:
  - src/background.js
indirect_hits:
  - "window.postMessage channels CH_TO_ISOLATED ('lgh:main->iso') and CH_TO_MAIN ('lgh:iso->main')"
  - "runtime.Port 'lgh-proxy-stream' with zero-copy ArrayBuffer transfer to MAIN world"
  - "html[data-lgh-theme] DOM attribute sync from lgh_theme"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
  - src/popup.html
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Cross-World Bridge

`ISOLATED` world content script bridging `MAIN` world (`src/engine.js`, `src/ui.js`) to `src/background.js` over `window.postMessage`, `runtime.sendMessage`, and the `lgh-proxy-stream` Port (`src/bridge.js`).

## Why this shape

`MAIN` world scripts can hook page network APIs and render inside the page DOM, but they cannot call `chrome.runtime` or `chrome.storage`. Keeping the `ISOLATED` relay tiny and message-schema-driven minimizes attack surface while supporting streaming binary transfers with zero-copy `ArrayBuffer` transferables.

## Shape & constraints

- Guarded by `Symbol.for("lgh:bridge-initialized")`.
- Exact channel constants: `CH_TO_ISOLATED = "lgh:main->iso"` and `CH_TO_MAIN = "lgh:iso->main"` — changing either breaks `src/engine.js` and `src/ui.js`.
- Decodes base64 proxy chunks received over `lgh-proxy-stream` into `ArrayBuffer` and transfers them to `MAIN` world (`postMessage(..., [buf])`) to avoid double-copy memory spikes on large video segments.
- Syncs `lgh_theme` onto `document.documentElement.dataset.lghTheme` and forwards `settings-changed` / `theme-changed` live.

## Connected to

- **owns:** `lgh:main->iso` ↔ `lgh:iso->main` protocol adapter and `lgh-proxy-stream` Port client.
- **owned-by:** Injected as `lgh-isolated` by `src/background.js`.
- **joins:** `src/background.js`, `src/engine.js`, `src/ui.js`.
- **looks-like-but-is-not:** `src/telegram/theme-bridge.js` (Telegram's declarative `ISOLATED` bridge; does not proxy HLS streams).

## Surfaces

| Surface | Role |
|---|---|
| `src/engine.js` & `src/ui.js` | Exchanges `postMessage` frames on `lgh:main->iso` / `lgh:iso->main` |
| `src/background.js` | Relays `lgh:*` runtime messages and `lgh-proxy-stream` Port traffic |

## See

- Source: `src/bridge.js`
