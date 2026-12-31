---
type: process
status: verified
verified_at: 2026-12-30
consumes:
  - ../objects/runtime/vendor-runtimes.md
produces:
  - ../objects/runtime/background-worker.md
  - ../objects/ui/youtube-overlay.md
  - ../objects/ui/toolbar-popup.md
  - ../objects/ui/options-page.md
---

# cross-context-messaging

Routes `page.A.message` RPCs and pub/sub notifications across content scripts, popup, options, and the background worker (emulated inside CrossPilot).

## Input → Movement → Output

Takes a named action (`background.*` or `content.*`) and JSON payload from any UI or content bundle. Sends it over `page.A.message` (`js/vendor/page.js`) to the target context's `.on(...)` listener and returns `{ error, data }`. Outputs synchronized state (`downloadsCount`, `playerResponse`, `taskId` status) across contexts.

## Why this shape

`youtube.js`, `popup.js`, `options.js`, and `background.js` run in separate MV2 execution contexts (and inside CrossPilot's sandboxed bridge), so all state and extraction calls must cross explicit message boundaries.

## Steps

1. Content/UI contexts load `js/vendor/page.js` and invoke `page.A.message.send("<target>.<action>", payload)`.
2. Popup queries the active YouTube tab via `content.get-player-response` and `content.youtube-downloader.decipher` (`js/content/youtube.js`).
3. UI contexts send `background.*` commands (`background.download`, `background.youtube-downloader.*`, `background.flixmate.*`, `background.downloads-counter.get-count`) to `js/background.js`.
4. Background broadcasts updates via `background.downloads-counter:updated` (`background.subscriptions.*`).

## If you change this

- **Hits:** Every context sharing that message name (`youtube.js`, `popup.js`, `options.js`, `background.js`).
- **Does not hit:** [Extension Manifest](../objects/runtime/manifest.md) permissions.

## Surfaces

| Surface | Role |
|---|---|
| `vendor/page.js` | provides `page.A.message` transport |
| `youtube.js`, `popup.js`, `options.js`, `background.js` | send & handle named messages |

## See

- Objects: [Vendor Runtimes](../objects/runtime/vendor-runtimes.md), [Background Worker](../objects/runtime/background-worker.md), [YouTube Page Overlay](../objects/ui/youtube-overlay.md), [Toolbar Popup](../objects/ui/toolbar-popup.md)
- Source: [js/vendor/page.js](../../js/vendor/page.js), [js/content/youtube.js](../../js/content/youtube.js), [js/popup.js](../../js/popup.js)
