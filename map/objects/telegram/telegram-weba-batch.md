---
type: object
cluster: telegram
universe: live
status: verified
path: src/telegram/weba-batch.js
anchor: "const INIT_GUARD = Symbol.for(\"tel-downloader:weba-batch-initialized\")"
public: false
depends_on:
  - src/telegram/content.js
indirect_hits:
  - "Reads window[Symbol.for('tel-downloader:bridge')] (exits immediately unless bridge.isWebA)"
  - "Hooks Telegram WebA (/a/) #portals context menu, bottom selection bar, and floating 'Download Selected (N)' bar"
  - "Falls back to MediaViewer capture when direct DOM media URLs are absent in restricted groups/channels"
does_not_hit:
  - src/telegram/webk-batch.js
  - src/engine.js
  - src/muxer.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Telegram WebA Batch Module

Telegram WebA (`/a/`) right-click `"Download"` / `"Download Selected (N)"` context menu, inline bottom selection bar button, and theme-synced floating batch bar (`src/telegram/weba-batch.js`).

## Why this shape

Telegram WebA renders hashed CSS classes, `#portals` context menus, and lazy MediaViewer streams that differ completely from WebK. Detecting selected messages through multi-fallback DOM inspection (class + checkbox + select controls) and falling back to MediaViewer capture guarantees reliable batch downloads even in copy-restricted channels.

## Shape & constraints

- Guarded by `Symbol.for("tel-downloader:weba-batch-initialized")` and exits early unless `window[Symbol.for("tel-downloader:bridge")]?.isWebA` is true.
- Must load **after** `src/telegram/content.js` in `manifests/base.json`.
- Routes all captured videos, photos, audio, and documents through `tel-downloader:bridge` into `src/telegram/content.js`'s shared queue.
- Over 650 lines — grep for context-menu, selection-bar, or MediaViewer fallback anchors before reading.

## Connected to

- **owns:** WebA selection detection, `#portals` menu injection, inline selection bar `"Download (N)"` button, floating batch bar, MediaViewer capture fallback.
- **owned-by:** Declaratively registered in `manifests/base.json`.
- **joins:** `src/telegram/content.js` (`tel-downloader:bridge`), `src/telegram/styles.css`.
- **looks-like-but-is-not:** `src/telegram/webk-batch.js` (WebK `/k/` equivalent).

## Surfaces

| Surface | Role |
|---|---|
| Telegram WebA (`web.telegram.org/a/*`) | Adds context menu, selection bar, and floating batch download UI |

## See

- Source: `src/telegram/weba-batch.js`
