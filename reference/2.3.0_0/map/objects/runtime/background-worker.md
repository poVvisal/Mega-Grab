---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/background.js
---

# Background Service Worker

The MV3 service worker (`js/background.js`) that manages the offscreen document lifecycle, dynamic content script registration, and cross-context runtime messaging.

## Why this shape

MV3 service workers are ephemeral and cannot host DOM or `eval`-capable sandboxes directly, so `background.js` spins up `html/offscreen.html` with `IFRAME_SCRIPTING` and registers the `vendor` / `bridge` / `content` scripts dynamically via `chrome.scripting`.

## Shape

- Offscreen lifecycle: checks `chrome.runtime.getContexts` (`OFFSCREEN_DOCUMENT`) and calls `chrome.offscreen.createDocument` for `offscreen.html` with `Reason.IFRAME_SCRIPTING`.
- Dynamic content scripts: calls `chrome.scripting.registerContentScripts` (`persistAcrossSessions: false`, `allFrames: true`, `runAt: "document_start"`) for `vendor` (`MAIN`), `bridge` (`ISOLATED`), and `content` (`MAIN`).
- Messaging & Opera Store: listens on `chrome.runtime.onMessage.addListener`; builds Opera Addons download URLs (`addons.opera.com/extensions/download/...`).

Citations: `js/background.js` (`chrome.offscreen.createDocument`, `chrome.scripting.registerContentScripts`, `chrome.runtime.onMessage.addListener`)

## Connected to

- **owns:** [Offscreen Host](offscreen-host.md), dynamic registration of [Vendor Content Script](../content/vendor-runtime.md), [Bridge Content Script](../content/bridge-script.md), [Sandbox Content Runtime](../content/sandbox-content.md)
- **owned-by:** [Extension Manifest](manifest.md)
- **joins:** [Options App](../ui/options-app.md), [Storage State](storage-state.md)
- **looks-like-but-is-not:** [Options App](../ui/options-app.md) (`options.js` holds the `tabs`/`windows`/`downloads`/`permissions`/`alarms` APIs, not `background.js`)

## If you change this

- **Hits:** [Offscreen Host](offscreen-host.md) startup, dynamic content script injection (`vendor`, `bridge`, `content`), [Opera Store Content Script](../content/opera-store-script.md) install messages.
- **Does not hit:** [Theme Preload](../ui/theme-preload.md) or UI CSS styling.

## Surfaces

| Surface | Role |
|---|---|
| Chrome Service Worker | runs |
| [Offscreen Host](offscreen-host.md) | creates & messages |
| [Bridge Content Script](../content/bridge-script.md), [Options App](../ui/options-app.md), [Popup UI](../ui/popup.md) | messages via `chrome.runtime` |

## See

- Source: [js/background.js](../../../js/background.js)
