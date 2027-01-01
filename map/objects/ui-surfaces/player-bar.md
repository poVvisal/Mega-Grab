---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/ui.js
anchor: "const INIT_GUARD = Symbol.for(\"lgh:ui-initialized\")"
public: true
depends_on:
  - src/shared/ui-core.js
  - src/shared/tokens.css
  - src/shared/bridge-protocol.js
  - src/bridge.js
indirect_hits:
  - "Open Shadow DOM host #lgh-universal-bar-host on top frame only"
  - "postMessage channels lgh:main->iso and lgh:iso->main relayed by src/bridge.js"
  - "lgh_theme synced via html[data-lgh-theme] and lgh_settings.downloadSubtitles [CC] toggle"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
  - src/firefox-chrome-shim.js
test_path: "scripts/check.mjs"
last_verified: 2027-01-01
---

# Universal Player Bar

Top-frame-only Shadow DOM floating player bar (`#lgh-universal-bar-host`) with Downloads dropdown, compact task cards, `Pause All`/`Clear Finished`, `[CC]` subtitle quick-toggle, Screenshot, Cinema mode, PiP, and A-B Looper (`src/ui.js`).

## Why this shape

Host websites ship aggressive global CSS resets and z-index stacks that break unencapsulated overlays. Mounting the bar inside an open Shadow DOM (`#lgh-universal-bar-host`) using build-injected `:host` tokens from `src/shared/tokens.css` isolates styling while keeping full keyboard/ARIA accessibility and zero-overlap with embedded iframes.

## Shape & constraints

- Top-frame only: exits immediately if `window.self !== window.top`.
- Guarded by `Symbol.for("lgh:ui-initialized")`.
- Never calls `chrome.*` directly — all state, settings, downloads, and player commands flow through `src/bridge.js` (`CH_TO_ISOLATED` / `CH_TO_MAIN`).
- Over 2,000 lines — grep for specific sections (`lgh-universal-bar-host`, task card renderers, A-B looper) before reading.

## Connected to

- **owns:** In-page floating pill/bar, Downloads popover, A-B Looper UI, Cinema/PiP/Screenshot triggers.
- **owned-by:** Injected into allowlisted top frames by `src/background.js`.
- **joins:** `src/shared/ui-core.js`, `src/shared/tokens.css` (compiled by `scripts/build.mjs`), `src/bridge.js`, `src/engine.js` (indirectly via `src/background.js`).
- **looks-like-but-is-not:** `src/popup.js` (toolbar popup; mirrors media/task cards but runs in the extension process).

## Surfaces

| Surface | Role |
|---|---|
| End users on allowlisted sites | Interacts with floating bar, downloads card, and player tools |
| `src/bridge.js` | Relays stream/task updates and user commands |

## See

- Source: `src/ui.js`
