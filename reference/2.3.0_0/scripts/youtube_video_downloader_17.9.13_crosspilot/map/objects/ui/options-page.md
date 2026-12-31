---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/options.js
---

# Options Page

Extension settings UI (`options.html` + `js/options.js` + `css/options.css`) for configuring download preferences, Flixmate integration, and diagnostics.

## Why this shape

Separating configuration, Flixmate companion status (`background.flixmate.get-info`), and diagnostics links (`background.open-diagnostics-page`) keeps `popup.html` and the YouTube overlay lightweight.

## Shape

- HTML entrypoint loads `runtime.js`, `all.js`, `page.js`, `options.js` (note: does not load `download.js`).
- Communicates with background via `background.flixmate.get-info`, `background.open-diagnostics-page`, `background.create-tab`, `background.diagnostics.record`.

Citations: `options.html:1-16`, `js/options.js` (`background.flixmate.get-info`, `background.open-diagnostics-page`)

## Connected to

- **owns:** none
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`options_ui`)
- **joins:** [Vendor Runtimes](../runtime/vendor-runtimes.md), [Background Worker](../runtime/background-worker.md), [Flixmate Companion](../downloads/flixmate-companion.md)
- **looks-like-but-is-not:** [Toolbar Popup](toolbar-popup.md) (`popup.html` loads `download.js` and handles per-video downloads)

## If you change this

- **Hits:** [Background Worker](../runtime/background-worker.md) (`background.flixmate.get-info`, `background.open-diagnostics-page`).
- **Does not hit:** [YouTube Page Overlay](youtube-overlay.md) extraction/deciphering.

## Surfaces

| Surface | Role |
|---|---|
| Extension options tab | user edits preferences & checks Flixmate status |

## See

- Source: [js/options.js](../../../js/options.js), [options.html](../../../options.html)
