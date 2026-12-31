---
type: object
cluster: ui-surfaces
universe: live
status: verified
path: src/folder-picker.js
anchor: "async function pickNewFolder()"
public: true
depends_on:
  - src/folder-picker.html
  - src/shared/fs-handle.js
indirect_hits:
  - "Reads lgh_theme from storage.local and writes FileSystemDirectoryHandle to lgh_direct_folder_db"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Direct Save Folder Picker Controller

Controller for `src/folder-picker.html` that invokes `window.showDirectoryPicker({ mode: "readwrite" })` or `handle.requestPermission({ mode: "readwrite" })`, saves the handle to IndexedDB via `globalThis.__LGH_FS__`, and auto-closes the tab once connected (`src/folder-picker.js`).

## Why this shape

Separating the File System Access API gesture into a dedicated tab controller guarantees user activation and prevents toolbar popup dismissal from aborting folder selection or post-restart permission re-grants.

## Shape & constraints

- Supports `?mode=pick` and `?mode=reconnect` query parameters.
- Syncs `lgh_theme` from `storage.local` and closes the helper tab automatically (~850 ms) after permission is granted.

## Connected to

- **owns:** Folder picker / reconnect button handlers and status UI updates.
- **owned-by:** Loaded by `src/folder-picker.html`.
- **joins:** `src/shared/fs-handle.js`, `src/popup.js`.
- **looks-like-but-is-not:** `src/popup.js` (main toolbar popup controller).

## Surfaces

| Surface | Role |
|---|---|
| `src/folder-picker.html` | Drives folder selection, reconnect, and clear actions |

## See

- Source: `src/folder-picker.js`
