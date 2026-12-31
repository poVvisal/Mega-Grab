---
type: object
cluster: telegram
universe: live
status: verified
path: src/telegram/theme-bridge.js
anchor: "const THEME_KEY = \"lgh_theme\""
public: true
depends_on:
  - src/background.js
indirect_hits:
  - "Reads/writes storage.local lgh_theme (with one-way legacy tmd_theme migration) and lgh_settings"
  - "Sets html[data-lgh-theme], html[data-lgh-organize-folders], and html[data-lgh-auto-save]"
  - "Relays CustomEvents tmd:theme-changed / tmd:set-theme and download folder routing to src/background.js"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/ui.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Telegram Theme & Settings Bridge

`ISOLATED` world content script on `web.telegram.org/*` syncing unified `lgh_theme` and `lgh_settings.organizeFolders` between `storage.local` / `src/background.js` and the `MAIN` world Telegram scripts (`src/telegram/theme-bridge.js`).

## Why this shape

Telegram content scripts (`content.js`, `webk-batch.js`, `weba-batch.js`) run in `MAIN` world to read Telegram's page state and therefore cannot access `chrome.storage.local` or `chrome.runtime`. A lightweight 104-line `ISOLATED` bridge synchronizes theme attributes, folder-routing state, and legacy `tmd_theme` migration without exposing extension privileges to the page.

## Shape & constraints

- Canonical storage key is `lgh_theme`; performs one-way fallback migration from legacy `tmd_theme` if `lgh_theme` is unset.
- Sets `document.documentElement.dataset.lghTheme` and `document.documentElement.dataset.lghOrganizeFolders`, and dispatches `tmd:theme-changed`.
- Small file (~104 lines) — safe to read directly.

## Connected to

- **owns:** Telegram `ISOLATED`↔`MAIN` theme and `organizeFolders` synchronization.
- **owned-by:** Declaratively registered in `manifests/base.json`.
- **joins:** `src/background.js` (`storage.local` & download routing), `src/telegram/content.js`, `src/popup.js` (shared `lgh_theme`).
- **looks-like-but-is-not:** `src/bridge.js` (HLS/MP4 `ISOLATED` bridge for dynamically allowlisted tabs).

## Surfaces

| Surface | Role |
|---|---|
| `web.telegram.org/*` (`ISOLATED` world) | Syncs `lgh_theme` & `lgh_settings` onto `<html>` dataset and bridges `tmd:*` events |

## See

- Source: `src/telegram/theme-bridge.js`
