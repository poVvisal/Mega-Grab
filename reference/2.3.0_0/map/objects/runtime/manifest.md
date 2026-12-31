---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: manifest.json
---

# Extension Manifest

The Chrome MV3 configuration (`manifest.json`) defining CrossPilot's permissions, entrypoints, sandboxed page, and Opera store content script.

## Why this shape

MV3 forbids `eval` and remote code execution in normal extension pages, so `manifest.json` declares `offscreen` + `sandbox.pages` (`html/sandbox.html`) and `scripting` + `optional_host_permissions` (`http://*/*`, `https://*/*`) to load and run Opera extensions dynamically.

## Shape

- Entrypoints: `background.service_worker` -> `js/background.js`; `action.default_popup` -> `html/popup.html`; `options_ui.page` -> `html/options.html`.
- Sandbox & web accessible: `sandbox.pages` -> `html/sandbox.html`; `web_accessible_resources` exposes `html/options.html` and `html/sandbox.html` to `<all_urls>`.
- Permissions: `alarms`, `storage`, `unlimitedStorage`, `offscreen`, `scripting`, `sidePanel`, `declarativeNetRequestWithHostAccess`; optional: `tabs`, `downloads`, `downloads.open`, `webRequest`, `<all_urls>` host permissions.
- Static content script: `js/content/opera-store.js` + `css/content/opera-store.css` on `https://addons.opera.com/*/extensions/details/*`.
- External messaging: `externally_connectable.matches` -> `https://crosspilot.io/*`.

Citations: `manifest.json:1-46`, `_locales/en/messages.json:1-8`

## Connected to

- **owns:** [Background Service Worker](background-worker.md), [Options App](../ui/options-app.md), [Popup UI](../ui/popup.md), [Sandbox VM](sandbox-vm.md), [Opera Store Content Script](../content/opera-store-script.md)
- **owned-by:** none (root extension contract)
- **joins:** `_metadata/verified_contents.json`
- **looks-like-but-is-not:** [Standalone Page View](../ui/page-view.md) and [Side Panel UI](../ui/side-panel.md) (neither is declared in `manifest.json`)

## If you change this

- **Hits:** Chrome extension reload/permissions prompt, [Background Service Worker](background-worker.md) (if `permissions` or `sandbox.pages` change), `_metadata/` verification hashes.
- **Does not hit:** Dynamic content script registration list inside `js/background.js` (controlled at runtime via `chrome.scripting`).

## Surfaces

| Surface | Role |
|---|---|
| Chrome Browser | reads at install/load |
| [Background Service Worker](background-worker.md) | reads via `chrome.runtime.getManifest()` |
| [Options App](../ui/options-app.md), [Popup UI](../ui/popup.md), [Side Panel UI](../ui/side-panel.md) | reads via `chrome.runtime.getManifest()` |

## See

- Source: [manifest.json](../../../manifest.json)
