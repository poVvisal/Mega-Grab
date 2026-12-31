---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/vendor/page.js
---

# Vendor Runtimes

Shared webpack runtime (`runtime.js`), i18n helper (`all.js`), Vue 3 + `page.A.message` client (`page.js`), and QR code helper (`download.js`).

## Why this shape

Multiple entrypoints (`youtube.js`, `popup.js`, `options.js`) share one webpack chunk graph (`webpackChunk_addoncrop_youtube_downloader`) so Vue 3 reactivity, `chrome.i18n` (`window.__t`), and cross-context messaging (`page.A.message`) are loaded once per context.

## Shape

- `js/vendor/runtime.js`: webpack module loader (`__webpack_require__`).
- `js/vendor/all.js`: `window.__t` and `localePlugin` wrapping `chrome.i18n.getMessage`.
- `js/vendor/page.js`: Vue 3 reactivity exports (`Kh`, `KR`, etc.) and `page.A.message` (`send`, `on`).
- `js/vendor/download.js`: QR code generator (`qrcode`, chunk `604`) used for mobile/QR download UI.

Citations: `js/vendor/runtime.js` (`__webpack_require__`), `js/vendor/all.js` (`window.__t`), `js/vendor/page.js` (`webpackChunk_addoncrop_youtube_downloader`), `js/vendor/download.js` (`qrcode`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](manifest.md)
- **joins:** [YouTube Page Overlay](../ui/youtube-overlay.md), [Toolbar Popup](../ui/toolbar-popup.md), [Options Page](../ui/options-page.md), [Background Worker](background-worker.md)
- **looks-like-but-is-not:** `js/vendor/background.js` (background-only chunk, not loaded in content/UI pages)

## If you change this

- **Hits:** Every entrypoint that loads `page.js` (`youtube.js`, `popup.js`, `options.js`).
- **Does not hit:** [Extension Manifest](manifest.md) permissions.

## Surfaces

| Surface | Role |
|---|---|
| `youtube.js`, `popup.js`, `options.js` | imports Vue 3, `__t`, `page.A.message` |

## See

- Source: [js/vendor/page.js](../../../js/vendor/page.js), [js/vendor/runtime.js](../../../js/vendor/runtime.js), [js/vendor/all.js](../../../js/vendor/all.js), [js/vendor/download.js](../../../js/vendor/download.js)
