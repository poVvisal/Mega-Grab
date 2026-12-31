---
type: object
cluster: extension-core
universe: live
status: verified
path: src/shared/fs-handle.js
anchor: "const DB_NAME = \"lgh_direct_folder_db\""
public: true
depends_on: []
indirect_hits:
  - "Publishes globalThis.__LGH_FS__ (IndexedDB FileSystemDirectoryHandle store + unique file resolver)"
  - "Loaded by src/popup.html, src/folder-picker.html, and dist/chrome/html/offscreen.html"
does_not_hit:
  - src/engine.js
  - src/muxer.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Direct Folder Handle Store

Shared IndexedDB helper persisting a single user-picked `FileSystemDirectoryHandle` (`lgh_direct_folder_db` / `handles` / `saveDir`) and resolving collision-free filenames (`stem (1).ext`) across extension pages (`src/shared/fs-handle.js`).

## Why this shape

Chrome's global *"Ask where to save each file before downloading"* setting overrides `chrome.downloads.download({ saveAs: false })`. Storing a single extension-origin `FileSystemDirectoryHandle` in IndexedDB lets the offscreen document write directly to disk with zero prompts while the popup and folder picker inspect or re-grant permission.

## Shape & constraints

- Exposes `globalThis.__LGH_FS__` (`isSupported`, `getSavedDirHandle`, `setSavedDirHandle`, `clearSavedDirHandle`, `getDirHandleStatus`, `sanitizeLeafName`, `resolveUniqueFileHandle`).
- Gracefully reports `supported: false` on browsers without File System Access API (e.g., Firefox).

## Connected to

- **owns:** `lgh_direct_folder_db` IndexedDB schema and `globalThis.__LGH_FS__`.
- **owned-by:** Loaded by `src/popup.html`, `src/folder-picker.html`, and injected into `dist/chrome/html/offscreen.html` by `scripts/build.mjs`.
- **joins:** `src/offscreen-blobs.js`, `src/popup.js`, `src/folder-picker.js`.
- **looks-like-but-is-not:** `src/shared/ui-core.js` (UI primitives, not filesystem handles).

## Surfaces

| Surface | Role |
|---|---|
| `src/offscreen-blobs.js` | Streams download chunks directly into `<pickedFolder>/{video,audio,docs}/` |
| `src/popup.js` & `src/folder-picker.js` | Reads status, picks folder, reconnects permission, or clears handle |

## See

- Source: `src/shared/fs-handle.js`
