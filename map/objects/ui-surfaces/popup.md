---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/popup.js
anchor: "const LOCAL_THEME_KEY = \"lgh_popup_theme\""
public: true
depends_on:
  - src/popup.html
  - src/shared/ui-core.js
  - src/shared/bridge-protocol.js
  - src/background.js
indirect_hits:
  - "runtime messages lgh:popup-get-state, lgh:popup-set-domain, lgh:popup-set-settings, lgh:popup-*-changed"
  - "storage.local lgh_theme + localStorage lgh_popup_theme first-paint cache"
  - "Telegram WebK/WebA and YouTube context cards"
does_not_hit:
  - src/muxer.js
  - src/engine.js
  - src/stream-utils.js
test_path: "scripts/check.mjs"
last_verified: 2027-01-01
---

# Toolbar Popup Controller

Extension toolbar popup logic managing domain allowlist opt-in, live stream & task card lists, bulk download actions, Settings view toggles, context cards (Telegram / YouTube), and unified `lgh_theme` switching (`src/popup.js`).

## Why this shape

Because Mega Grab is strictly opt-in per domain, the toolbar popup is the primary control surface for enabling capture on a site, inspecting detected streams/attachments, and managing global settings (`prefetchEnabled`, `remuxMp4`, `downloadSubtitles`, `organizeFolders`, `autoSave`). Caching the theme in `localStorage.lgh_popup_theme` eliminates white-flash on popup open before async `storage.local` resolves.

## Shape & constraints

- Hydrates from `api.runtime.sendMessage({ type: "lgh:popup-get-state" })` and subscribes to live `lgh:popup-streams-changed`, `lgh:popup-task-updated`, and `lgh:popup-tasks-changed` updates.
- Shares card sorting/filtering conventions with `src/ui.js` (`Videos` → `Audio` → `Files`, 10 MB video / 4 MB audio filter with `Show hidden` toggle, `Pause All`/`Clear Finished`).
- Uses `window.__LGH_UI__` (`src/shared/ui-core.js`) for WAI-ARIA Switches, SegmentedTabs, Lucide icons, and Toast notifications.
- Nearly 1,000 lines — grep by handler/renderer name before reading.

## Connected to

- **owns:** Popup state hydration, domain toggle, settings persistence UI, context-card routing.
- **owned-by:** Loaded by `src/popup.html`.
- **joins:** `src/background.js`, `src/popup.html`, `src/shared/ui-core.js`.
- **looks-like-but-is-not:** `src/ui.js` (in-page Shadow DOM bar; runs in page `MAIN` world, not extension popup).

## Surfaces

| Surface | Role |
|---|---|
| Toolbar popup (`chrome.action` / `browser_action`) | Primary user control surface |
| `src/background.js` | Source of tab state, allowlist, settings, and download commands |

## See

- Source: `src/popup.js`
