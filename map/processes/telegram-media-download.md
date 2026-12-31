---
type: process
status: verified
consumes: [../objects/telegram/telegram-webk-batch.md, ../objects/telegram/telegram-weba-batch.md, ../objects/telegram/telegram-theme-bridge.md]
produces: [../objects/telegram/telegram-content.md, ../objects/extension-core/background.md]
indirect_hits:
  - "Declaratively active on web.telegram.org/*, webk.telegram.org/*, webz.telegram.org/* via manifests/base.json"
  - "window[Symbol.for('tel-downloader:bridge')] shared between content.js and WebK/WebA batch modules"
  - "saveBlobQueue auto-save avoids showSaveFilePicker user-activation failures during multi-select batches"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/ui.js
---

# Telegram WebK & WebA Media Download

Declarative single-item and multi-select batch media downloading across Telegram WebK (`/k/`) and WebA (`/a/`), including restricted groups/channels.

## Input → Movement → Output

Declarative `content_scripts` from `manifests/base.json` load `tokens.css`, `styles.css`, `theme-bridge.js` (`ISOLATED`), `ui-core.js`, `content.js`, `webk-batch.js`, and `weba-batch.js` (`MAIN`) on Telegram Web. Users trigger single downloads from the MediaViewer/story/context menu or batch downloads from WebK's `D/L` toolbar / WebA's inline bottom selection bar & floating `"Download Selected (N)"` bar (with automatic MediaViewer fallback for restricted channels). All items funnel through `tel-downloader:bridge` into `src/telegram/content.js`'s shared draggable Downloads card and serialized `saveBlobQueue`, with optional `Downloads/mega-grab/{video,audio,docs}/` routing via `src/background.js`.

## Why this shape

Telegram WebK and WebA have incompatible DOM trees and restrict copy/save actions on protected channels, while browsers revoke `showSaveFilePicker` user activation after the first async fetch in a batch. Separating client-specific selectors (`webk-batch.js`, `weba-batch.js`) from one shared queue + auto-save pipeline (`content.js`) keeps both clients reliable without duplicating transport or progress UI.

## Steps

1. Sync `lgh_theme` and `lgh_settings.organizeFolders` onto `<html>` dataset — `src/telegram/theme-bridge.js` -> `const THEME_KEY = "lgh_theme"`.
2. Initialize shared queue, draggable panel, and `tel-downloader:bridge` — `src/telegram/content.js` -> `const INIT_GUARD = Symbol.for("tel-downloader:initialized")`.
3. Capture selected or right-clicked media in WebK or WebA (direct DOM URL or MediaViewer fallback) — `src/telegram/webk-batch.js` -> `const INIT_GUARD = Symbol.for("tel-downloader:webk-batch-initialized")` and `src/telegram/weba-batch.js` -> `const INIT_GUARD = Symbol.for("tel-downloader:weba-batch-initialized")`.
4. Stream download progress in `#tel-downloader-progress-bar-container` and flush saves without user-activation failures — `src/telegram/content.js` -> `const flushSaveBlobQueue = () => {`.
5. Route saved files into `mega-grab/{video,audio,docs}/` when `organizeFolders` is enabled — `src/background.js` -> `api.downloads.onDeterminingFilename.addListener((item, suggest) => {`.

## Surfaces

| Surface | Role |
|---|---|
| `web.telegram.org/*` | Single-item & multi-select batch download controls + floating Downloads card |
| `src/popup.js` | Shows Telegram WebK/WebA context card when active tab is Telegram |

## See

- Objects: [telegram-content.md](../objects/telegram/telegram-content.md), [telegram-webk-batch.md](../objects/telegram/telegram-webk-batch.md), [telegram-weba-batch.md](../objects/telegram/telegram-weba-batch.md), [telegram-theme-bridge.md](../objects/telegram/telegram-theme-bridge.md), [background.md](../objects/extension-core/background.md)
- Source: `src/telegram/content.js`
