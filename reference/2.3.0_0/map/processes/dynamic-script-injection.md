---
type: process
status: verified
verified_at: 2026-12-30
consumes: [../objects/runtime/background-worker.md, ../objects/runtime/manifest.md]
produces: [../objects/content/vendor-runtime.md, ../objects/content/bridge-script.md, ../objects/content/sandbox-content.md]
---

# dynamic-script-injection

Registers and unregisters the three `<all_urls>` content scripts (`vendor`, `bridge`, `content`) at runtime using `chrome.scripting`.

## Input → Movement → Output

Triggered by `js/background.js` when CrossPilot has `scripting` permission and active host access. Calls `chrome.scripting.registerContentScripts` with `persistAcrossSessions: false`, `allFrames: true`, and `runAt: "document_start"`. Produces live `MAIN`-world (`vendor.js`, `sandbox-content.js`) and `ISOLATED`-world (`bridge.js`) injection across `http://*/*` and `https://*/*`.

## Why this shape

`manifest.json` keeps `<all_urls>` in `optional_host_permissions` rather than static `content_scripts`, so `background.js` registers and unregisters the three scripts dynamically based on granted permissions.

## Steps

1. `js/background.js` checks existing registrations via `chrome.scripting.getRegisteredContentScripts()`.
2. Registers `id: "vendor"` (`world: "MAIN"`, `js/content/vendor.js`), `id: "bridge"` (`world: "ISOLATED"`, `js/content/bridge.js`), and `id: "content"` (`world: "MAIN"`, `js/content/sandbox-content.js`).
3. On teardown/disable, `js/background.js` filters `["bridge", ...]` and calls `chrome.scripting.unregisterContentScripts`.

## If you change this

- **Hits:** [Background Service Worker](../objects/runtime/background-worker.md), [Vendor Content Script](../objects/content/vendor-runtime.md), [Bridge Content Script](../objects/content/bridge-script.md), [Sandbox Content Runtime](../objects/content/sandbox-content.md).
- **Does not hit:** [Opera Store Content Script](../objects/content/opera-store-script.md) (statically declared in `manifest.json`).

## Surfaces

| Surface | Role |
|---|---|
| [Background Service Worker](../objects/runtime/background-worker.md) | registers & unregisters scripts |
| Web pages (`http://*/*`, `https://*/*`) | execution target (`document_start`) |

## See

- Objects: [background-worker.md](../objects/runtime/background-worker.md), [vendor-runtime.md](../objects/content/vendor-runtime.md), [bridge-script.md](../objects/content/bridge-script.md), [sandbox-content.md](../objects/content/sandbox-content.md)
- Source: [js/background.js](../../js/background.js), [manifest.json](../../manifest.json)
