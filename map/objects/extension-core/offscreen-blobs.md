---
type: object
cluster: extension-core
universe: live
status: verified
path: src/offscreen-blobs.js
anchor: "const INIT_GUARD = Symbol.for(\"lgh:offscreen-blobs-initialized\")"
public: true
depends_on:
  - src/background.js
  - src/shared/fs-handle.js
  - vendor/crosspilot/html/offscreen.html
indirect_hits:
  - "Injected into dist/chrome/html/offscreen.html by scripts/build.mjs (injectOffscreenBlobHelper)"
  - "runtime.Port 'lgh-save-blob-offscreen' + runtime messages lgh:download-blob-url / lgh:revoke-offscreen-blob"
does_not_hit:
  - src/muxer.js
  - src/popup.html
  - src/shared/tokens.css
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Offscreen Blob Receiver

Chrome MV3 offscreen document helper injected into `html/offscreen.html` alongside CrossPilot to assemble extension-origin `blob:` URLs for silent `chrome.downloads.download({ saveAs: false })` saves (`src/offscreen-blobs.js`).

## Why this shape

Chrome MV3 service workers lack `URL.createObjectURL` and cannot directly download page-origin `blob:` URLs with `saveAs: false`. Reusing CrossPilot's single `html/offscreen.html` document keeps Chrome's one-offscreen-document limit intact while enabling zero-prompt folder drops via `downloads.download`.

## Shape & constraints

- Guarded by `Symbol.for("lgh:offscreen-blobs-initialized")`.
- Listens on `runtime.onConnect` for `port.name === "lgh-save-blob-offscreen"`. If a granted Direct Save Folder handle exists in `globalThis.__LGH_FS__`, streams chunks straight into `<pickedFolder>/{video,audio,docs}/` via `FileSystemWritableFileStream` (bypassing Chrome's Save As prompt completely); otherwise falls back to creating an extension-origin `blob:` URL and messaging `src/background.js` (`lgh:download-blob-url`).
- Revokes `blob:` URLs when `src/background.js` sends `lgh:revoke-offscreen-blob` after `downloads.onChanged` reports `complete` or `interrupted`.

## Connected to

- **owns:** `lgh-save-blob-offscreen` Port receiver and extension-origin `URL.createObjectURL` lifecycle on Chrome MV3.
- **owned-by:** Injected into `dist/chrome/html/offscreen.html` by `scripts/build.mjs`.
- **joins:** `src/background.js`, `src/bridge.js`, `src/telegram/theme-bridge.js`.
- **looks-like-but-is-not:** `vendor/crosspilot/js/offscreen.js` (CrossPilot's sandboxed iframe controller).

## Surfaces

| Surface | Role |
|---|---|
| `src/bridge.js` & `src/telegram/theme-bridge.js` | Stream 2 MB base64 chunks over `lgh-save-blob-offscreen` |
| `src/background.js` | Triggers `downloads.download({ saveAs: false })` and revokes finished blob URLs |

## See

- Source: `src/offscreen-blobs.js`
