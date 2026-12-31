---
type: object
cluster: telegram
universe: live
status: verified
path: src/telegram/content.js
anchor: "const INIT_GUARD = Symbol.for(\"tel-downloader:initialized\")"
public: true
depends_on:
  - src/shared/ui-core.js
  - src/telegram/styles.css
  - src/telegram/theme-bridge.js
indirect_hits:
  - "window[Symbol.for('tel-downloader:bridge')] shared API consumed by webk-batch.js and weba-batch.js"
  - "CustomEvents tmd:theme-changed and tmd:set-theme bridged by src/telegram/theme-bridge.js"
  - "html[data-lgh-organize-folders] flag + saveBlobQueue (batch auto-save bypassing showSaveFilePicker activation failures)"
  - "Declaratively injected on web.telegram.org/*, webk.telegram.org/*, webz.telegram.org/* via manifests/base.json"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/bridge.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Telegram Content Downloader

`MAIN` world Telegram WebK/WebA media viewer, story, audio, and bubble downloader plus shared draggable Downloads queue panel (`src/telegram/content.js`).

## Why this shape

Telegram WebK (`/k/`) and WebA (`/a/`) stream restricted channel media via progressive Range fetches and internal blob URLs inside the page `MAIN` world. Centralizing the download queue, progress UI (`#tel-downloader-progress-bar-container`), and `saveBlobQueue` here lets `webk-batch.js` and `weba-batch.js` share one unified queue via `window[Symbol.for("tel-downloader:bridge")]`.

## Shape & constraints

- Guarded by `Symbol.for("tel-downloader:initialized")`.
- Publishes `window[Symbol.for("tel-downloader:bridge")]` with `isWebK`, `isWebA`, and shared enqueue/download helpers consumed by the batch modules.
- Batch downloads bypass `showSaveFilePicker` user-activation limits via `saveBlobQueue` auto-save with graceful fallback and respect `html[data-lgh-organize-folders]` for `Downloads/mega-grab/` folder sorting.
- Over 1,400 lines — grep for `getDownloadFileName`, `flushSaveBlobQueue`, or `tel-downloader:bridge` before editing.

## Connected to

- **owns:** Telegram media capture queue, draggable floating Downloads card, `tel-downloader:bridge` global API.
- **owned-by:** Declaratively registered in `manifests/base.json` (`content_scripts`).
- **joins:** `src/telegram/webk-batch.js`, `src/telegram/weba-batch.js`, `src/telegram/theme-bridge.js`, `src/telegram/styles.css`, `src/shared/ui-core.js`.
- **looks-like-but-is-not:** `src/engine.js` (generic allowlisted HLS/MP4 engine; never runs on Telegram unless explicitly allowlisted).

## Surfaces

| Surface | Role |
|---|---|
| `web.telegram.org/*` (WebK & WebA) | Injects media download buttons and draggable queue panel |
| `src/telegram/webk-batch.js` & `weba-batch.js` | Enqueues batch-selected messages into this module's queue |

## See

- Source: `src/telegram/content.js`
