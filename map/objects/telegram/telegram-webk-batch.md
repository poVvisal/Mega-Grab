---
type: object
cluster: telegram
universe: live
status: verified
path: src/telegram/webk-batch.js
anchor: "const INIT_GUARD = Symbol.for(\"tel-downloader:webk-batch-initialized\")"
public: false
depends_on:
  - src/telegram/content.js
indirect_hits:
  - "Reads window[Symbol.for('tel-downloader:bridge')] (exits immediately unless bridge.isWebK)"
  - "Hooks Telegram WebK (/k/) bubble context menu and multi-select selection toolbar (incl. restricted channels)"
does_not_hit:
  - src/telegram/weba-batch.js
  - src/engine.js
  - src/popup.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Telegram WebK Batch Module

Telegram WebK (`/k/`) bubble context-menu `"Download"` injector and multi-select batch `"D/L"` toolbar downloader (`src/telegram/webk-batch.js`).

## Why this shape

Telegram WebK uses its own DOM structure, selection state, and restricted-group context menus distinct from WebA (`/a/`). Isolating WebK DOM scraping and batch orchestration here keeps `src/telegram/content.js` focused on transport/queueing while allowing WebK DOM regressions to be fixed independently of WebA.

## Shape & constraints

- Guarded by `Symbol.for("tel-downloader:webk-batch-initialized")` and exits early unless `window[Symbol.for("tel-downloader:bridge")]?.isWebK` is true.
- Must load **after** `src/telegram/content.js` in `manifests/base.json`.
- Over 1,200 lines — grep for target menu/selection handlers before editing.

## Connected to

- **owns:** WebK bubble context menu injection, multi-select `"D/L"` toolbar control, WebK restricted-channel media extraction fallback.
- **owned-by:** Declaratively registered in `manifests/base.json`.
- **joins:** `src/telegram/content.js` (`tel-downloader:bridge`).
- **looks-like-but-is-not:** `src/telegram/weba-batch.js` (WebA `/a/` equivalent).

## Surfaces

| Surface | Role |
|---|---|
| Telegram WebK (`web.telegram.org/k/*`, `webk.telegram.org/*`) | Adds single-bubble Download and batch selection `D/L` controls |

## See

- Source: `src/telegram/webk-batch.js`
