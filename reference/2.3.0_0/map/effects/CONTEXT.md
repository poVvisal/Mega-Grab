# Change-Impact Index

"If you are changing X, open these cards." Open the listed cards for their **Hits** / **Does not hit** waterfalls; this catalog never copies them.

## Change routing

| If you are changing | Open these cards |
|---|---|
| `manifest.json` (permissions, entrypoints, `sandbox.pages`, `content_scripts`) | [Extension Manifest](../objects/runtime/manifest.md), [Background Service Worker](../objects/runtime/background-worker.md) |
| `js/background.js` (offscreen lifecycle, dynamic `registerContentScripts`, message hub) | [Background Service Worker](../objects/runtime/background-worker.md), [boot-and-offscreen](../processes/boot-and-offscreen.md), [dynamic-script-injection](../processes/dynamic-script-injection.md) |
| `html/offscreen.html`, `js/offscreen.js`, `html/sandbox.html`, `js/sandbox.js` | [Offscreen Host](../objects/runtime/offscreen-host.md), [Sandbox VM](../objects/runtime/sandbox-vm.md), [boot-and-offscreen](../processes/boot-and-offscreen.md) |
| Storage keys (`__APP_DATA__`, `__APP_FILES__`, `__CROSSPILOT_*`, `__crosspilot_theme__`) | [Storage State](../objects/runtime/storage-state.md), [Options App](../objects/ui/options-app.md) |
| `html/options.html`, `css/options.css`, `js/options.js` | [Options App](../objects/ui/options-app.md), [install-opera-extension](../processes/install-opera-extension.md) |
| `html/popup.html` / `js/popup.js` or `html/side-panel.html` / `js/side-panel.js` | [Popup UI](../objects/ui/popup.md), [Side Panel UI](../objects/ui/side-panel.md) |
| `js/theme-preload.js` | [Theme Preload](../objects/ui/theme-preload.md) |
| `html/page.html` / `js/page.js` (`leftover`) | [Standalone Page View](../objects/ui/page-view.md) |
| `js/content/opera-store.js` or `css/content/opera-store.css` | [Opera Store Content Script](../objects/content/opera-store-script.md), [install-opera-extension](../processes/install-opera-extension.md) |
| `js/content/bridge.js`, `js/content/sandbox-content.js`, `js/content/vendor.js` | [Bridge Content Script](../objects/content/bridge-script.md), [Sandbox Content Runtime](../objects/content/sandbox-content.md), [Vendor Content Script](../objects/content/vendor-runtime.md), [message-routing](../processes/message-routing.md) |

## External consumers (backwards walk)

- **Outside `2.3.0_0/`:** None confirmed by owner (no external scripts, repos, or scheduled jobs point into this folder).
- **Packaging note:** Chrome Web Store verification hashes live in `_metadata/computed_hashes.json` and `_metadata/verified_contents.json`; modifying extension source files invalidates those hashes for store-signed verification.
