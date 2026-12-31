---
type: object
cluster: telegram
universe: live
status: verified
path: src/telegram/styles.css
anchor: "#tel-downloader-progress-bar-container {"
public: false
depends_on:
  - src/shared/tokens.css
indirect_hits:
  - "Injected alongside src/shared/tokens.css on web.telegram.org/* via manifests/base.json"
  - "Styled for both light and dark modes via --lgh-* variables and html[data-lgh-theme]"
does_not_hit:
  - src/popup.html
  - src/ui.js
  - src/engine.js
test_path: ""
last_verified: 2026-12-31
---

# Telegram Overlay Styles

Component CSS for the Telegram WebK/WebA draggable Downloads card, live progress bar fill, icon-only theme button, and WebA floating batch bar (`src/telegram/styles.css`).

## Why this shape

Telegram overlays render directly inside Telegram's light DOM (unlike `src/ui.js`'s Shadow DOM) and must resist Telegram's own typography/button resets (such as `text-transform` overrides) while staying visually identical to Mega Grab's Neutral Utility popup and player bar.

## Shape & constraints

- Consumes `--lgh-*` custom properties loaded ahead of it from `src/shared/tokens.css`.
- Must keep progress bar fill width (`width: <pct>%`) and explicit text-transform / icon button sizing intact so Telegram's CSS does not collapse them.
- Over 630 lines — grep by selector (`#tel-downloader-progress-bar-container`, batch bar selectors) before editing.

## Connected to

- **owns:** Visual layout of `#tel-downloader-progress-bar-container` and Telegram batch controls.
- **owned-by:** Declared in `manifests/base.json` (`content_scripts[].css`).
- **joins:** `src/shared/tokens.css`, `src/telegram/content.js`, `src/telegram/weba-batch.js`, `src/telegram/webk-batch.js`.
- **looks-like-but-is-not:** `src/shared/tokens.css` (palette definitions, not Telegram layout rules).

## Surfaces

| Surface | Role |
|---|---|
| `web.telegram.org/*` | Styles Telegram downloader card and batch bars |

## See

- Source: `src/telegram/styles.css`
