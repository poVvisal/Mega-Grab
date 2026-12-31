---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/popup.html
anchor: "<title>Mega Grab</title>"
public: true
depends_on:
  - src/shared/tokens.css
  - src/shared/ui-core.js
  - src/popup.js
indirect_hits:
  - "Registered as action.default_popup in manifests/base.json (and browser_action in manifests/firefox.json)"
  - "DOM element IDs and data-lgh-theme hook bound by src/popup.js"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/telegram/styles.css
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Toolbar Popup Markup & Layout

Dual-view Neutral Utility popup document (Main downloads/media view + Gear-toggled Settings view) linking `src/shared/tokens.css`, `src/shared/ui-core.js`, and `src/popup.js` (`src/popup.html`).

## Why this shape

Co-locating the popup's semantic layout markup and scoped layout CSS in one standalone HTML document avoids a CSS bundler while consuming canonical `--lgh-*` tokens from `src/shared/tokens.css` and keeping script load order explicit (`ui-core.js` before `popup.js`).

## Shape & constraints

- Script load order is load-bearing: `shared/ui-core.js` must execute before `popup.js`.
- DOM IDs and view containers (`Main` view vs `Settings` view, `.card { flex-shrink: 0 }`) are directly queried by `src/popup.js` — never rename IDs without updating `src/popup.js`.
- Over 900 lines (mostly popup-specific CSS) — grep for the section or element ID before editing.

## Connected to

- **owns:** Popup DOM structure and popup-scoped layout CSS.
- **owned-by:** Declared in `manifests/base.json` (`action.default_popup`) and `manifests/firefox.json` (`browser_action.default_popup`).
- **joins:** `src/shared/tokens.css`, `src/shared/ui-core.js`, `src/popup.js`.
- **looks-like-but-is-not:** `vendor/crosspilot/html/popup.html` (CrossPilot's internal popup, not Mega Grab's toolbar popup).

## Surfaces

| Surface | Role |
|---|---|
| Browser extension toolbar | Rendered when the user clicks the Mega Grab toolbar icon |
| `src/popup.js` | Queries and updates DOM nodes inside this document |

## See

- Source: `src/popup.html`
