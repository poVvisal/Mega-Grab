---
type: object
cluster: content
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/bridge.js
---

# Bridge Content Script

The dynamically registered `ISOLATED`-world content script (`js/content/bridge.js`) that relays messages between `MAIN`-world sandboxed Opera content scripts and the CrossPilot `background.js` service worker.

## Why this shape

Installed Opera content scripts run in the `MAIN` world (`sandbox-content.js`) where `chrome.runtime` extension APIs are unavailable, so `bridge.js` runs in `ISOLATED` world to proxy `chrome.runtime` and storage access.

## Shape

- Registered dynamically by `js/background.js` via `chrome.scripting.registerContentScripts`: `id: "bridge"`, `world: "ISOLATED"`, `matches: ["http://*/*", "https://*/*"]`, `runAt: "document_start"`, `persistAcrossSessions: false`, `allFrames: true`.
- Uses `chrome.runtime.onMessage.addListener` and the shared `__API_SCHEMA__` / `__APP_DATA__` layer.

Citations: `js/background.js` (`registerContentScripts` `"bridge"`), `js/content/bridge.js` (`chrome.runtime.onMessage.addListener`)

## Connected to

- **owns:** none
- **owned-by:** [Background Service Worker](../runtime/background-worker.md) (dynamic registration)
- **joins:** [Sandbox Content Runtime](sandbox-content.md), [Storage State](../runtime/storage-state.md)
- **looks-like-but-is-not:** [Sandbox Content Runtime](sandbox-content.md) (`bridge.js` is `ISOLATED` world; `sandbox-content.js` is `MAIN` world)

## If you change this

- **Hits:** Cross-world messaging between [Sandbox Content Runtime](sandbox-content.md) and [Background Service Worker](../runtime/background-worker.md).
- **Does not hit:** [Opera Store Content Script](opera-store-script.md) or [Popup UI](../ui/popup.md).

## Surfaces

| Surface | Role |
|---|---|
| Web pages (`http://*/*`, `https://*/*`, `ISOLATED` world) | runs at `document_start` |
| [Background Service Worker](../runtime/background-worker.md) | exchanges `chrome.runtime` messages |
| [Sandbox Content Runtime](sandbox-content.md) | relays `MAIN` <-> `ISOLATED` calls |

## See

- Source: [js/content/bridge.js](../../../js/content/bridge.js)
