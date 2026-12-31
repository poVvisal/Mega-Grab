---
type: object
cluster: ui
universe: live
status: verified
verified_at: 2026-12-30
entity: js/options.js
---

# Options App

The main CrossPilot management UI (`html/options.html`, `css/options.css`, `js/options.js`) and privileged Chrome API hub (`tabs`, `windows`, `downloads`, `permissions`, `alarms`, `storage`).

## Why this shape

`options.js` (252 KB, largest bundle) is the primary control plane where users manage installed Opera extensions, grant optional permissions, and trigger downloads/updates, while sharing the extension's `__API_SCHEMA__` RPC layer.

## Shape

- HTML shell: `html/options.html` loads `js/theme-preload.js`, `css/options.css` (Tailwind-compiled, 202 KB), `#app`, and `js/options.js`.
- Chrome APIs: `chrome.action`, `chrome.alarms`, `chrome.downloads`, `chrome.i18n`, `chrome.permissions`, `chrome.storage`, `chrome.tabs`, `chrome.windows`, `chrome.runtime`.
- References `sandbox.html`, `side-panel.html`, `options.html`, and virtual `read_zip.html`.

Citations: `html/options.html:1-20`, `js/options.js` (`chrome.permissions`, `chrome.downloads`, `chrome.tabs`, `chrome.alarms`, `chrome.storage`)

## Connected to

- **owns:** [Storage State](../runtime/storage-state.md) (primary manager)
- **owned-by:** [Extension Manifest](../runtime/manifest.md) (`options_ui.page`, `web_accessible_resources`)
- **joins:** [Background Service Worker](../runtime/background-worker.md), [Sandbox VM](../runtime/sandbox-vm.md), [Theme Preload](theme-preload.md)
- **looks-like-but-is-not:** [Popup UI](popup.md) and [Side Panel UI](side-panel.md) (lighter UI surfaces without `tabs`/`downloads`/`permissions` calls)

## If you change this

- **Hits:** [Storage State](../runtime/storage-state.md) writes, permission/download flows, `options.html` / `options.css` layout.
- **Does not hit:** [Opera Store Content Script](../content/opera-store-script.md) DOM injection on `addons.opera.com`.

## Surfaces

| Surface | Role |
|---|---|
| User (extension options tab) | reads & interacts |
| Chrome APIs (`tabs`, `downloads`, `permissions`, `alarms`) | calls directly |
| [Background Service Worker](../runtime/background-worker.md) | exchanges `chrome.runtime` messages |

## See

- Source: [js/options.js](../../../js/options.js), [html/options.html](../../../html/options.html)
