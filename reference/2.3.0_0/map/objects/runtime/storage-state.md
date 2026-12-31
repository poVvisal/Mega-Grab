---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: js/options.js
---

# Storage State

The persistent state schema shared across CrossPilot (`chrome.storage` + `localStorage`) storing installed Opera extension payloads, compiled pages, metadata, and theme preference.

## Why this shape

Installed Opera extensions are unpacked and stored locally (`unlimitedStorage` permission) rather than loaded from disk, so their files, compiled data, and install metadata live in extension storage keys.

## Shape

- Extension payload keys (referenced in `background.js`, `options.js`, `popup.js`, `side-panel.js`, `bridge.js`): `__APP_DATA__`, `__APP_FILES__`, `__APP_COMPILED_DATA__`, `__APP_COMPILED_PAGES__`, `__APP_INSTALLATION_PARAMS__`, `__APP_LOCAL_STORAGE_DATA`, `__APP_TEMP_INSTALL_DATA__`.
- CrossPilot telemetry/lifecycle keys: `__CROSSPILOT_UUID__`, `__CROSSPILOT_SESSION_ID__`, `__CROSSPILOT_INSTALLED_AT__`, `__CROSSPILOT_UPDATED_AT__`, `__CROSSPILOT_LAST_UPDATE_CHECK__`, `__CROSSPILOT_USER_TYPE__`, `__CROSSPILOT_LAST_NO_EXTENSION_WARNING__`.
- UI theme key (`localStorage`): `__crosspilot_theme__` (`"dark"`, `"light"`, or `"system"`).

Citations: `js/theme-preload.js:1`, `js/background.js` (`__APP_DATA__`, `__CROSSPILOT_UUID__`), `js/options.js` (`localStorage.getItem`, `chrome.storage`)

## Connected to

- **owns:** none
- **owned-by:** [Options App](../ui/options-app.md), [Background Service Worker](background-worker.md)
- **joins:** [Bridge Content Script](../content/bridge-script.md), [Popup UI](../ui/popup.md), [Side Panel UI](../ui/side-panel.md), [Theme Preload](../ui/theme-preload.md)
- **looks-like-but-is-not:** `localStorage.__crosspilot_theme__` (synchronous UI theme cache) vs. `chrome.storage` (async extension & installed-app state)

## If you change this

- **Hits:** Every reader of the renamed key across `background.js`, `options.js`, `popup.js`, `side-panel.js`, `bridge.js`, and `theme-preload.js`.
- **Does not hit:** [Vendor Content Script](../content/vendor-runtime.md) or [Manifest](manifest.md).

## Surfaces

| Surface | Role |
|---|---|
| [Background Service Worker](background-worker.md), [Options App](../ui/options-app.md) | reads & writes |
| [Popup UI](../ui/popup.md), [Side Panel UI](../ui/side-panel.md), [Bridge Content Script](../content/bridge-script.md) | reads |
| [Theme Preload](../ui/theme-preload.md) | reads `localStorage.__crosspilot_theme__` |

## See

- Source: [js/theme-preload.js](../../../js/theme-preload.js), [js/background.js](../../../js/background.js), [js/options.js](../../../js/options.js)
