---
type: process
status: verified
verified_at: 2026-12-30
consumes: [../objects/content/sandbox-content.md, ../objects/content/bridge-script.md, ../objects/runtime/offscreen-host.md]
produces: [../objects/runtime/background-worker.md, ../objects/runtime/sandbox-vm.md, ../objects/ui/options-app.md]
---

# message-routing

Routes RPC and state messages across isolated web-page worlds, extension UI pages, the service worker, and the offscreen sandbox iframe.

## Input → Movement → Output

Receives an API/RPC call from `MAIN`-world page scripts (`sandbox-content.js`), `opera-store.js`, or UI surfaces (`popup.js`, `side-panel.js`, `options.js`). Relays across `ISOLATED` world (`bridge.js`), `chrome.runtime.onMessage`, and `window.postMessage` (`offscreen.js` <-> `sandbox.js`). Delivers the response or side-effect back to the caller.

## Why this shape

Chrome MV3 separates `MAIN` page JS, `ISOLATED` content scripts, service worker, UI pages, and `sandbox` iframes into distinct security boundaries with no shared memory.

## Steps

1. In web pages, `js/content/sandbox-content.js` (`MAIN`) passes calls to `js/content/bridge.js` (`ISOLATED`).
2. `bridge.js`, `opera-store.js`, `popup.js`, `side-panel.js`, and `options.js` communicate over `chrome.runtime.onMessage.addListener`.
3. `js/background.js` and `js/offscreen.js` relay sandbox-bound payloads into `html/sandbox.html` via `window.postMessage(e, "*", t)`.
4. Privileged Chrome API calls (`tabs`, `windows`, `downloads`, `permissions`, `alarms`, `storage`) execute in `js/options.js` or `js/background.js`.

## If you change this

- **Hits:** Shared `__API_SCHEMA__` callers across [Bridge Content Script](../objects/content/bridge-script.md), [Background Service Worker](../objects/runtime/background-worker.md), [Offscreen Host](../objects/runtime/offscreen-host.md), [Options App](../objects/ui/options-app.md), [Popup UI](../objects/ui/popup.md), [Side Panel UI](../objects/ui/side-panel.md).
- **Does not hit:** [Vendor Content Script](../objects/content/vendor-runtime.md) or [Theme Preload](../objects/ui/theme-preload.md).

## Surfaces

| Surface | Role |
|---|---|
| [Bridge Content Script](../objects/content/bridge-script.md) | `MAIN` <-> `chrome.runtime` proxy |
| [Background Service Worker](../objects/runtime/background-worker.md) | central `chrome.runtime` listener |
| [Offscreen Host](../objects/runtime/offscreen-host.md) | `chrome.runtime` <-> `postMessage` relay |

## See

- Objects: [bridge-script.md](../objects/content/bridge-script.md), [background-worker.md](../objects/runtime/background-worker.md), [offscreen-host.md](../objects/runtime/offscreen-host.md), [options-app.md](../objects/ui/options-app.md)
- Source: [js/background.js](../../js/background.js), [js/offscreen.js](../../js/offscreen.js), [js/content/bridge.js](../../js/content/bridge.js)
