---
type: object
cluster: ui
universe: leftover
status: verified
verified_at: 2026-12-30
entity: js/page.js
---

# Standalone Page View

The standalone HTML page (`html/page.html`, `css/page.css`, `js/page.js`) — present on disk but not referenced by `manifest.json` or any `js/*.js` bundle (`leftover`).

## Why this shape

Built with the same template (`theme-preload.js` + `page.css` + `page.js` sharing `__API_SCHEMA__` / `__APP_DATA__`) as `popup.html` and `side-panel.html`, but no entrypoint in `manifest.json` or `js/` opens `page.html`.

## Shape

- HTML shell: `html/page.html` loads `js/theme-preload.js`, `css/page.css` (365 B, identical size to `side-panel.css`), and `js/page.js` (129 KB).
- No references found to `page.html` in `manifest.json` or any `js/**/*.js` file.

Citations: `html/page.html:1-15`, `js/page.js` (`chrome.runtime.onMessage.addListener`)

## Connected to

- **owns:** none
- **owned-by:** none (unwired on disk)
- **joins:** [Theme Preload](theme-preload.md)
- **looks-like-but-is-not:** [Options App](options-app.md) or [Side Panel UI](side-panel.md) (both are live and referenced by `background.js`/`options.js`)

## If you change this

- **Hits:** Only `html/page.html` if opened manually via `chrome-extension://<id>/html/page.html`.
- **Does not hit:** Any live runtime flow (`background.js`, `options.js`, `popup.js`, `side-panel.js`).

## Surfaces

| Surface | Role |
|---|---|
| None (unwired) | none |

## See

- Source: [js/page.js](../../../js/page.js), [html/page.html](../../../html/page.html)
