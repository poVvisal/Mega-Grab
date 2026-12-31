---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/shared/tokens.css
anchor: "--lgh-accent: #2563eb;"
public: true
depends_on: []
indirect_hits:
  - "Read at build time by scripts/build.mjs and compiled into Shadow DOM :host tokens inside src/ui.js"
  - "Linked directly by src/popup.html and injected declaratively on Telegram via manifests/base.json"
  - "Switched by html[data-lgh-theme='light'|'dark']"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/background.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Shared Design Tokens

Single-source Neutral Utility Light/Dark CSS custom property palette, `12px` typography floor, radii, shadows, and motion tokens (`src/shared/tokens.css`).

## Why this shape

Mega Grab renders UI in three distinct CSS environments: the extension popup document, an open Shadow DOM host inside arbitrary websites (`src/ui.js`), and Telegram WebK/WebA overlays. Keeping one token stylesheet that `scripts/build.mjs` also compiles into `:host` blocks guarantees visual parity across all three surfaces without duplicating color values.

## Shape & constraints

- Light tokens live under `:root { ... }`; dark overrides live under `:root[data-theme="dark"], :root[data-lgh-theme="dark"], html:not([data-lgh-theme="light"]).night, html:not([data-lgh-theme="light"]).theme-dark { ... }`.
- `scripts/build.mjs` parses those exact light/dark blocks at build time (`Failed to parse light/dark blocks from src/shared/tokens.css` if block structure breaks).
- Minimum readable font scale is `12px`.

## Connected to

- **owns:** Canonical `--lgh-*` design tokens.
- **owned-by:** First-party UI design system.
- **joins:** `scripts/build.mjs` (Shadow DOM compiler), `src/popup.html`, `src/ui.js`, `src/telegram/styles.css`.
- **looks-like-but-is-not:** `src/telegram/styles.css` (component layout rules consuming `--lgh-*`, not token definitions).

## Surfaces

| Surface | Role |
|---|---|
| `src/popup.html` | Links `shared/tokens.css` directly |
| `src/ui.js` | Consumes build-compiled `:host` tokens in Shadow DOM |
| `src/telegram/styles.css` | Consumes `--lgh-*` variables on `web.telegram.org/*` |

## See

- Source: `src/shared/tokens.css`
