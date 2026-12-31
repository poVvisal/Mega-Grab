---
type: process
status: verified
consumes: [../objects/ui-surfaces/popup.md, ../objects/extension-core/background.md]
produces: [../objects/extension-core/bridge.md, ../objects/capture-download/stream-engine.md, ../objects/ui-surfaces/player-bar.md]
indirect_hits:
  - "storage.local lgh_allowed_domains (*.domain.com with 2-part SLD extraction)"
  - "chrome.scripting.registerContentScripts (lgh-isolated, lgh-main) & webNavigation.onCommitted"
  - "Idempotency guards prevent double-init across dynamic registration + webNavigation injection"
does_not_hit:
  - src/telegram/content.js
  - vendor/crosspilot/html/offscreen.html
---

# Opt-In Domain Injection

Domain allowlist opt-in toggles dynamic `document_start` script registration, cross-origin iframe injection, and the `lgh:frame-init` handshake.

## Input → Movement → Output

The user toggles a site ON in the toolbar popup (`lgh:popup-set-domain`). `src/background.js` normalizes the base domain into `lgh_allowed_domains`, refreshes dynamic content script registrations (`lgh-isolated`, `lgh-main`), and injects scripts into both the active top frame and any nested cross-origin player iframes on `webNavigation.onCommitted`. Each frame initializes its `ISOLATED` bridge and `MAIN` modules once (protected by `Symbol.for` guards) and hydrates via `lgh:frame-init`.

## Why this shape

Static `<all_urls>` injection would run network hooks on every website the user visits. Combining `registerContentScripts` (for `document_start` top-level interception on future loads) with `webNavigation.onCommitted` → `injectFrameScripts` ensures cross-origin embedded player iframes inside allowlisted tabs are also hooked immediately while unallowlisted sites remain untouched.

## Steps

1. Popup toggles domain via `lgh:popup-set-domain` — `src/popup.js` -> `lgh:popup-get-state`.
2. Background normalizes `*.domain.com` and persists `lgh_allowed_domains` — `src/background.js` -> `function extractBaseDomain(rawHostname)`.
3. Background updates dynamic `lgh-isolated` and `lgh-main` scripts — `src/background.js` -> `function syncDynamicContentScripts()`.
4. Background injects scripts into top frames and cross-origin player iframes on navigation — `src/background.js` -> `async function injectFrameScripts(tabId, frameId)`.
5. Bridge completes `request-init` ↔ `lgh:frame-init` handshake and pushes `init-state` into `MAIN` world — `src/bridge.js` -> `const CH_TO_MAIN = "lgh:iso->main"`.

## Surfaces

| Surface | Role |
|---|---|
| `src/popup.js` | User toggles site opt-in |
| `src/background.js` | Registers dynamic scripts & injects iframes |
| `src/bridge.js`, `src/engine.js`, `src/ui.js` | Guarded frame initialization & state hydration |

## See

- Objects: [popup.md](../objects/ui-surfaces/popup.md), [background.md](../objects/extension-core/background.md), [bridge.md](../objects/extension-core/bridge.md), [stream-engine.md](../objects/capture-download/stream-engine.md), [player-bar.md](../objects/ui-surfaces/player-bar.md)
- Source: `src/background.js`
