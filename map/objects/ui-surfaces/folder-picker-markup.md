---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/folder-picker.html
anchor: "<title>Mega Grab — Direct Save Folder</title>"
public: true
depends_on:
  - src/shared/tokens.css
  - src/shared/fs-handle.js
  - src/folder-picker.js
indirect_hits:
  - "Opened in a dedicated extension tab by src/popup.js (Direct Save Folder card)"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Direct Save Folder Picker Markup

Lightweight extension tab document for picking or 1-click reconnecting a Direct Save Folder without OS folder dialogs dismissing the toolbar popup (`src/folder-picker.html`).

## Why this shape

On Windows Chrome/Edge, opening `window.showDirectoryPicker()` or `handle.requestPermission()` directly from the toolbar popup causes the OS dialog to steal focus and close the popup before the promise resolves. Hosting the picker in a dedicated extension tab keeps the prompt reliable and auto-closes once connected.

## Shape & constraints

- Loads `shared/tokens.css`, `shared/fs-handle.js`, and `folder-picker.js`.
- Uses the canonical Neutral Utility `--lgh-*` light/dark theme tokens.

## Connected to

- **owns:** Folder-picker tab DOM structure and scoped layout styles.
- **owned-by:** Opened via `api.tabs.create` from `src/popup.js`.
- **joins:** `src/folder-picker.js`, `src/shared/fs-handle.js`, `src/shared/tokens.css`.
- **looks-like-but-is-not:** `src/popup.html` (toolbar popup, not the folder picker helper tab).

## Surfaces

| Surface | Role |
|---|---|
| `chrome-extension://<id>/folder-picker.html` | User-facing 1-click folder chooser & post-restart reconnect page |

## See

- Source: `src/folder-picker.html`
