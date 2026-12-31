---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/popup.js
---

# Popup UI

The toolbar action popup (`html/popup.html`, `css/popup.css`, `js/popup.js`) opened from `manifest.json` (`action.default_popup`).

## Why this shape

Provides quick access to CrossPilot status and installed Opera extensions from the browser toolbar without opening the full `options.html` tab.

## Shape

- HTML shell: `html/popup.html` loads `js/theme-preload.js`, `css/popup.css`, and `js/popup.js`.
- Runtime layer: `js/popup.js` (132 KB) shares the `__API_SCHEMA__` / `__APP_DATA__` runtime and communicates via `chrome.runtime.onMessage.addListener`.
- References `options.html`, `side-panel.html`, `sandbox.html`, `read_zip.html`.

Citations: `html/popup.html:1-15`, `manifest.json:2-5`, `js/popup.js` (`chrome.runtime.onMessage.addListener`, `chrome.runtime.getManifest`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`action.default_popup`)
- **joins:** [Background Service Worker](../runtime/background-worker.md), [Storage State](../runtime/storage-state.md), [Theme Preload](theme-preload.md)
- **looks-like-but-is-not:** [Side Panel UI](side-panel.md) (nearly identical 132 KB bundle size, but mounted in `side_panel` rather than `action.default_popup`)

## If you change this

- **Hits:** `html/popup.html` / `css/popup.css` / `js/popup.js` toolbar popup rendering and `chrome.runtime` message requests.
- **Does not hit:** [Side Panel UI](side-panel.md) or [Options App](options-app.md) unless shared message schemas change.

## Surfaces

| Surface | Role |
|---|---|
| User (toolbar action) | reads & interacts |
| [Background Service Worker](../runtime/background-worker.md) | exchanges `chrome.runtime` messages |

## See

- Source: [js/popup.js](../../../js/popup.js), [html/popup.html](../../../html/popup.html)
