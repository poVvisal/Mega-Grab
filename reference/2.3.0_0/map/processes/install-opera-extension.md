---
type: process
status: verified
verified_at: 2026-12-30
consumes: [../objects/content/opera-store-script.md, ../objects/runtime/background-worker.md]
produces: [../objects/runtime/storage-state.md, ../objects/ui/options-app.md]
---

# install-opera-extension

Detects an Opera Addons extension page, downloads the Opera extension package, and unpacks/stores its compiled data in CrossPilot storage.

## Input → Movement → Output

Starts on a matching `https://addons.opera.com/*/extensions/details/*` page where `opera-store.js` is injected. Triggers download/unpack via `background.js` / `options.js` (`addons.opera.com/extensions/download/...`) and compiles extension files/pages. Writes the installed extension's `__APP_DATA__`, `__APP_FILES__`, `__APP_COMPILED_DATA__`, and `__APP_COMPILED_PAGES__` into [Storage State](../objects/runtime/storage-state.md).

## Why this shape

Chrome cannot natively install `.nex`/`.crx` Opera packages from `addons.opera.com`, so CrossPilot fetches, unpacks, and stores the extension payload in `unlimitedStorage`.

## Steps

1. `manifest.json` injects `js/content/opera-store.js` and `css/content/opera-store.css` on `addons.opera.com/*/extensions/details/*` at `document_end`.
2. User triggers install from the injected store UI; `opera-store.js` notifies `js/background.js` via `chrome.runtime`.
3. `js/background.js` resolves `addons.opera.com/extensions/download/...` and coordinates unpacking (`__APP_TEMP_INSTALL_DATA__`, `read_zip.html` flow).
4. Compiled extension payload and metadata are persisted in [Storage State](../objects/runtime/storage-state.md) and surfaced in [Options App](../objects/ui/options-app.md).

## If you change this

- **Hits:** [Opera Store Content Script](../objects/content/opera-store-script.md), [Background Service Worker](../objects/runtime/background-worker.md), [Storage State](../objects/runtime/storage-state.md), [Options App](../objects/ui/options-app.md).
- **Does not hit:** [Side Panel UI](../objects/ui/side-panel.md) or [Theme Preload](../objects/ui/theme-preload.md).

## Surfaces

| Surface | Role |
|---|---|
| `addons.opera.com` | source page & download origin |
| [Opera Store Content Script](../objects/content/opera-store-script.md) | UI trigger |
| [Background Service Worker](../objects/runtime/background-worker.md), [Options App](../objects/ui/options-app.md) | download, unpack, store |

## See

- Objects: [opera-store-script.md](../objects/content/opera-store-script.md), [background-worker.md](../objects/runtime/background-worker.md), [storage-state.md](../objects/runtime/storage-state.md), [options-app.md](../objects/ui/options-app.md)
- Source: [manifest.json](../../manifest.json), [js/content/opera-store.js](../../js/content/opera-store.js), [js/background.js](../../js/background.js)
