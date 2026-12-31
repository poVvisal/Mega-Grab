---
type: process
status: verified
verified_at: 2026-12-30
consumes: [../objects/runtime/manifest.md, ../objects/runtime/background-worker.md]
produces: [../objects/runtime/offscreen-host.md, ../objects/runtime/sandbox-vm.md]
---

# boot-and-offscreen

Starts the MV3 offscreen host document and mounts the sandboxed iframe VM when the background service worker initializes or receives a sandboxed execution request.

## Input → Movement → Output

Receives a service worker startup or runtime call requiring sandboxed execution. `background.js` checks for an existing `OFFSCREEN_DOCUMENT` context, creates `html/offscreen.html` if absent, and `offscreen.js` mounts `html/sandbox.html?page=...` in an iframe. Produces a live `postMessage`-connected Sandbox VM ready to run installed Opera extension code.

## Why this shape

MV3 service workers have no DOM and cannot run `eval`/relaxed-CSP code directly, while `sandbox.pages` cannot call `chrome.*` APIs directly.

## Steps

1. `js/background.js` queries `chrome.runtime.getContexts` for `chrome.runtime.ContextType.OFFSCREEN_DOCUMENT`.
2. If none exists, `js/background.js` calls `chrome.offscreen.createDocument({ justification: "offscreen document for sandboxed iframe.", reasons: [chrome.offscreen.Reason.IFRAME_SCRIPTING], url: "html/offscreen.html" })`.
3. `html/offscreen.html` loads `js/offscreen.js`, which builds a `sandbox.html?page=<name>` iframe URL and mounts `html/sandbox.html`.
4. `js/sandbox.js` boots inside the iframe and exchanges messages with `js/offscreen.js` via `window.postMessage`.

## If you change this

- **Hits:** [Background Service Worker](../objects/runtime/background-worker.md), [Offscreen Host](../objects/runtime/offscreen-host.md), [Sandbox VM](../objects/runtime/sandbox-vm.md).
- **Does not hit:** [Opera Store Content Script](../objects/content/opera-store-script.md) or [Theme Preload](../objects/ui/theme-preload.md).

## Surfaces

| Surface | Role |
|---|---|
| [Background Service Worker](../objects/runtime/background-worker.md) | creates offscreen document |
| [Offscreen Host](../objects/runtime/offscreen-host.md) | hosts `sandbox.html` iframe |
| [Sandbox VM](../objects/runtime/sandbox-vm.md) | executes sandboxed code |

## See

- Objects: [manifest.md](../objects/runtime/manifest.md), [background-worker.md](../objects/runtime/background-worker.md), [offscreen-host.md](../objects/runtime/offscreen-host.md), [sandbox-vm.md](../objects/runtime/sandbox-vm.md)
- Source: [js/background.js](../../js/background.js), [js/offscreen.js](../../js/offscreen.js), [js/sandbox.js](../../js/sandbox.js)
