---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/side-panel.js
---

# Side Panel UI

The Chrome side panel entrypoint (`html/side-panel.html`, `css/side-panel.css`, `js/side-panel.js`), enabled by the `sidePanel` permission in `manifest.json`.

## Why this shape

Allows installed Opera extensions or CrossPilot UI to render in Chrome's persistent side panel alongside web pages, even though `side_panel.default_path` is not statically set in `manifest.json`.

## Shape

- HTML shell: `html/side-panel.html` loads `js/theme-preload.js`, `css/side-panel.css`, and `js/side-panel.js`.
- Runtime layer: `js/side-panel.js` (132 KB) uses `chrome.runtime.onMessage.addListener`, `chrome.runtime.getManifest`, and the shared `__API_SCHEMA__` / `__APP_DATA__` layer.
- Referenced by `background.js`, `options.js`, `popup.js`, `page.js`, and `bridge.js`.

Citations: `html/side-panel.html:1-15`, `manifest.json:37`, `js/side-panel.js` (`chrome.runtime.onMessage.addListener`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`sidePanel` permission)
- **joins:** [Background Service Worker](../runtime/background-worker.md), [Storage State](../runtime/storage-state.md), [Theme Preload](theme-preload.md)
- **looks-like-but-is-not:** [Popup UI](popup.md) (toolbar popup vs. persistent side panel)

## If you change this

- **Hits:** `html/side-panel.html` / `css/side-panel.css` / `js/side-panel.js` rendering and side-panel runtime messages.
- **Does not hit:** [Popup UI](popup.md) or [Opera Store Content Script](../content/opera-store-script.md).

## Surfaces

| Surface | Role |
|---|---|
| User (Chrome Side Panel) | reads & interacts |
| [Background Service Worker](../runtime/background-worker.md) | exchanges `chrome.runtime` messages |

## See

- Source: [js/side-panel.js](../../../js/side-panel.js), [html/side-panel.html](../../../html/side-panel.html)
