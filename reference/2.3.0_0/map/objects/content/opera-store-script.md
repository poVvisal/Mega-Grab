---
type: object
cluster: content
universe: live
status: verified
verified_at: 2026-12-30
entity: js/content/opera-store.js
---

# Opera Store Content Script

The static content script (`js/content/opera-store.js` + `css/content/opera-store.css`) injected on `https://addons.opera.com/*/extensions/details/*` to enable one-click Opera extension installation in CrossPilot.

## Why this shape

Declared statically in `manifest.json` so it runs on Opera Addons detail pages without requiring broad `<all_urls>` host permissions first.

## Shape

- Match pattern: `https://addons.opera.com/*/extensions/details/*` (`run_at: "document_end"`).
- Uses `webextension-polyfill` (`browser-polyfill`) and `chrome.runtime.onMessage.addListener`.
- Styles install UI via `css/content/opera-store.css` (694 B).

Citations: `manifest.json:9-15`, `js/content/opera-store.js` (`chrome.runtime.onMessage.addListener`, `browser-polyfill`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`content_scripts`)
- **joins:** [Background Service Worker](../runtime/background-worker.md)
- **looks-like-but-is-not:** [Bridge Content Script](bridge-script.md) (dynamic `<all_urls>` bridge vs. static Opera Addons store script)

## If you change this

- **Hits:** Opera Addons store page install button/UI and install trigger messages to [Background Service Worker](../runtime/background-worker.md).
- **Does not hit:** `<all_urls>` dynamic content scripts (`vendor.js`, `bridge.js`, `sandbox-content.js`).

## Surfaces

| Surface | Role |
|---|---|
| `addons.opera.com/*/extensions/details/*` | injects UI & reads page metadata |
| [Background Service Worker](../runtime/background-worker.md) | sends install/status messages |

## See

- Source: [js/content/opera-store.js](../../../js/content/opera-store.js), [css/content/opera-store.css](../../../css/content/opera-store.css)
