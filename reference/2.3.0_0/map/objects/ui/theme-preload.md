---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/theme-preload.js
---

# Theme Preload

The synchronous 231-byte `<head>` script (`js/theme-preload.js`) that applies the `dark` class to `<html>` before first paint.

## Why this shape

Prevents light-mode flash (FOUC) on Tailwind-styled extension pages (`dark:` class strategy) by reading `localStorage` synchronously before the main bundle loads.

## Shape

- Reads `localStorage.getItem("__crosspilot_theme__") ?? "system"`.
- Adds `"dark"` to `document.documentElement.classList` when `"dark"` or when not `"light"` and `prefers-color-scheme: dark` matches.

Citations: `js/theme-preload.js:1`

## Connected to

- **owns:** none
- **owned-by:** [Options App](options-app.md), [Popup UI](popup.md), [Side Panel UI](side-panel.md), [Standalone Page View](page-view.md)
- **joins:** [Storage State](../runtime/storage-state.md) (`__crosspilot_theme__` key)
- **looks-like-but-is-not:** Async `chrome.storage` theme settings

## If you change this

- **Hits:** Initial theme class on all 4 HTML UI pages (`options.html`, `popup.html`, `side-panel.html`, `page.html`).
- **Does not hit:** [Offscreen Host](../runtime/offscreen-host.md), [Sandbox VM](../runtime/sandbox-vm.md), or content scripts.

## Surfaces

| Surface | Role |
|---|---|
| `html/options.html`, `html/popup.html`, `html/side-panel.html`, `html/page.html` | executes in `<head>` |
| [Options App](options-app.md) | writes `localStorage.__crosspilot_theme__` |

## See

- Source: [js/theme-preload.js](../../../js/theme-preload.js)
