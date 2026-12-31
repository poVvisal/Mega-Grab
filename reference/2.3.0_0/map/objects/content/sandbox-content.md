---
type: object
cluster: content
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/sandbox-content.js
---

# Sandbox Content Runtime

The dynamically registered `MAIN`-world content script (`js/content/sandbox-content.js`) that executes installed Opera extensions' content scripts inside web pages.

## Why this shape

Runs in the `MAIN` world at `document_start` so installed Opera content scripts can run in-page without `ISOLATED` world restrictions, relying on `bridge.js` for extension-side RPCs.

## Shape

- Registered dynamically by `js/background.js` via `chrome.scripting.registerContentScripts`: `id: "content"`, `world: "MAIN"`, `matches: ["http://*/*", "https://*/*"]`, `runAt: "document_start"`, `persistAcrossSessions: false`, `allFrames: true`.
- Contains the sandboxed runtime (`chrome.runtime` shim/reference) without direct `chrome.runtime.onMessage` privileges.

Citations: `js/background.js` (`registerContentScripts` `"content"`), `js/content/sandbox-content.js` (`chrome.runtime`)

## Connected to

- **owns:** none
- **owned-by:** [Background Service Worker](../runtime/background-worker.md) (dynamic registration)
- **joins:** [Bridge Content Script](bridge-script.md), [Vendor Content Script](vendor-runtime.md)
- **looks-like-but-is-not:** [Sandbox VM](../runtime/sandbox-vm.md) (`sandbox.js` runs in `offscreen.html`/`sandbox.html`; `sandbox-content.js` runs in web pages)

## If you change this

- **Hits:** In-page execution of installed Opera content scripts and `MAIN` <-> `ISOLATED` calls to [Bridge Content Script](bridge-script.md).
- **Does not hit:** [Offscreen Host](../runtime/offscreen-host.md) or [Theme Preload](../ui/theme-preload.md).

## Surfaces

| Surface | Role |
|---|---|
| Web pages (`http://*/*`, `https://*/*`, `MAIN` world) | runs at `document_start` |
| [Bridge Content Script](bridge-script.md) | sends/receives bridged RPCs |

## See

- Source: [js/content/sandbox-content.js](../../../js/content/sandbox-content.js)
