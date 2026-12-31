---
type: object
cluster: content
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/vendor.js
---

# Vendor Content Script

The dynamically registered `MAIN`-world vendor library bundle (`js/content/vendor.js`, 11 KB) loaded before `sandbox-content.js` at `document_start`.

## Why this shape

Separates shared third-party utilities (such as `EventEmitter3`) into a small `MAIN`-world script registered ahead of `sandbox-content.js`.

## Shape

- Registered dynamically by `js/background.js` via `chrome.scripting.registerContentScripts`: `id: "vendor"`, `world: "MAIN"`, `matches: ["http://*/*", "https://*/*"]`, `runAt: "document_start"`, `persistAcrossSessions: false`, `allFrames: true`.
- Uses no `chrome.*` APIs directly.

Citations: `js/background.js` (`registerContentScripts` `"vendor"`), `js/content/vendor.js` (`EventEmitter` module `3138`)

## Connected to

- **owns:** none
- **owned-by:** [Background Service Worker](../runtime/background-worker.md) (dynamic registration)
- **joins:** [Sandbox Content Runtime](sandbox-content.md)
- **looks-like-but-is-not:** [Bridge Content Script](bridge-script.md) (no `chrome.runtime` access)

## If you change this

- **Hits:** Shared globals/utilities expected by [Sandbox Content Runtime](sandbox-content.md) in `MAIN` world.
- **Does not hit:** [Bridge Content Script](bridge-script.md) (`ISOLATED` world) or [Options App](../ui/options-app.md).

## Surfaces

| Surface | Role |
|---|---|
| Web pages (`http://*/*`, `https://*/*`, `MAIN` world) | runs at `document_start` |

## See

- Source: [js/content/vendor.js](../../../js/content/vendor.js)
