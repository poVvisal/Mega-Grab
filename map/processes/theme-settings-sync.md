---
type: process
status: verified
consumes: [../objects/ui-surfaces/popup.md, ../objects/ui-surfaces/player-bar.md, ../objects/telegram/telegram-content.md]
produces: [../objects/extension-core/background.md, ../objects/extension-core/bridge.md, ../objects/telegram/telegram-theme-bridge.md, ../objects/capture-download/stream-engine.md]
indirect_hits:
  - "storage.local keys: lgh_theme ('light'|'dark') and lgh_settings ({ prefetchEnabled, remuxMp4, downloadSubtitles, organizeFolders })"
  - "localStorage lgh_popup_theme first-paint cache in popup"
  - "html[data-lgh-theme] and html[data-lgh-organize-folders] DOM hooks"
does_not_hit:
  - src/muxer.js
  - scripts/build.mjs
---

# Unified Theme & Settings Synchronization

Propagating `lgh_theme` (`light`/`dark`) and `lgh_settings` across the toolbar popup, Shadow DOM player bar, stream engine, and Telegram Web overlays.

## Input → Movement → Output

The user flips the theme toggle (in popup, player bar, or Telegram Downloads panel) or toggles a setting (`prefetchEnabled`, `remuxMp4`, `downloadSubtitles` `[CC]`, `organizeFolders`). The change persists to `storage.local` via `src/background.js`, `src/popup.js`, or `src/telegram/theme-bridge.js`. `storage.onChanged` and `lgh:iso->main` / `tmd:theme-changed` listeners update `html[data-lgh-theme]`, `localStorage.lgh_popup_theme`, and in-memory engine/UI flags live across every open tab without a reload.

## Why this shape

Three independent UI surfaces live in three different execution worlds (extension popup, allowlisted page `MAIN` Shadow DOM, and Telegram `MAIN` light DOM). Anchoring on two canonical `storage.local` keys (`lgh_theme`, `lgh_settings`) with thin `ISOLATED` bridges (`src/bridge.js`, `src/telegram/theme-bridge.js`) keeps every surface synchronized in real time while preserving one-way migration from legacy `tmd_theme`.

## Steps

1. User toggles theme or setting in popup (`lgh:popup-set-settings`), player bar (`set-theme` / `set-settings`), or Telegram (`tmd:set-theme`) — `src/popup.js` -> `const LOCAL_THEME_KEY = "lgh_popup_theme"`.
2. Background persists `lgh_settings` / `lgh_theme` and notifies open tabs — `src/background.js` -> `ALLOWED_DOMAINS: "lgh_allowed_domains"`.
3. Allowlisted tabs update `html[data-lgh-theme]` and post `theme-changed` / `settings-changed` to `src/ui.js` and `src/engine.js` — `src/bridge.js` -> `const CH_TO_MAIN = "lgh:iso->main"`.
4. Telegram tabs update `html[data-lgh-theme]` + `html[data-lgh-organize-folders]` and dispatch `tmd:theme-changed` — `src/telegram/theme-bridge.js` -> `window.dispatchEvent(new CustomEvent("tmd:theme-changed", { detail: { theme: resolved } }));`.

## Surfaces

| Surface | Role |
|---|---|
| `src/popup.js` | Reads/writes `lgh_theme` (+ `lgh_popup_theme` cache) and `lgh_settings` |
| `src/ui.js` & `src/engine.js` | Reflect theme, `[CC]` subtitle toggle, prefetch, remux, and folder routing |
| `src/telegram/*` | Reflect theme and `organizeFolders` |

## See

- Objects: [popup.md](../objects/ui-surfaces/popup.md), [player-bar.md](../objects/ui-surfaces/player-bar.md), [background.md](../objects/extension-core/background.md), [bridge.md](../objects/extension-core/bridge.md), [telegram-theme-bridge.md](../objects/telegram/telegram-theme-bridge.md)
- Source: `src/bridge.js`
