---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/shared/ui-core.js
anchor: "window.__LGH_UI__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_UI__ consumed by src/popup.js, src/ui.js, and src/telegram/content.js"
  - "Loaded before popup.js (popup.html), before ui.js (background.js), and before telegram/content.js (manifests/base.json)"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/stream-utils.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Shared UI Core

Shared vendored Lucide SVG icon registry, byte/ETA/clock/task formatting helpers, and WAI-ARIA UI primitives (`src/shared/ui-core.js`, exported as `window.__LGH_UI__`).

## Why this shape

Zero-dependency browser extensions cannot pull an icon font or component library at runtime without CSP/offline failures. Centralizing `lucideIcon`, `createSwitch`, `createSegmentedTabs`, `createToastController`, and `bindDismissablePopover` here prevents drift across the popup, Shadow DOM player bar, and Telegram overlays.

## Shape & constraints

- Guarded by `if (window.__LGH_UI__) return;`.
- Zero external dependencies and zero DOM assumptions on load (safe in popup, `MAIN` world, and Telegram).
- Renaming or removing any exported helper (`lucideIcon`, `createSwitch`, `createSegmentedTabs`, `createToastController`, etc.) affects all three UI surfaces simultaneously.

## Connected to

- **owns:** `window.__LGH_UI__` icon set, formatting helpers, and accessible widget builders.
- **owned-by:** Loaded by `src/popup.html`, `src/background.js` (dynamic `MAIN` scripts), and `manifests/base.json` (Telegram `content_scripts`).
- **joins:** `src/popup.js`, `src/ui.js`, `src/telegram/content.js`.
- **looks-like-but-is-not:** `src/stream-utils.js` (media/network utilities, not UI widgets).

## Surfaces

| Surface | Role |
|---|---|
| `src/popup.js` | Renders icons, switches, tabs, and toasts |
| `src/ui.js` | Renders Shadow DOM player bar controls and compact task cards |
| `src/telegram/content.js` | Renders Telegram floating Downloads panel icons and status |

## See

- Source: `src/shared/ui-core.js`
