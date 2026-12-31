---
type: object
cluster: runtime
universe: live
status: verified
verified_at: 2026-12-30
entity: manifest.json
---

# Extension Manifest

Manifest V2 declaration (`17.9.13`) defining background scripts, content script injection, permissions, and relaxed CSP (`'unsafe-eval'`).

## Why this shape

`youtubei.js` executes extracted `base.js` cipher/nsig functions dynamically, requiring `script-src 'self' 'unsafe-eval'` in MV2 (emulated in Chrome MV3 via CrossPilot's sandboxed runtime).

## Shape

- `background.scripts`: `js/vendor/runtime.js`, `js/vendor/all.js`, `js/vendor/background.js`, `js/background.js`.
- `content_scripts` on `*://*.youtube.com/*` (excluding `/embed/*` and `accounts.youtube.com`): `runtime.js`, `all.js`, `page.js`, `download.js`, `youtube.js`, plus `css/content/youtube.css` at `document_end`.
- `permissions`: `alarms`, `http://*/*`, `https://*/*`, `storage`, `tabs`, `downloads`, `downloads.open`, `webRequest`.

Citations: `manifest.json:1-107`

## Connected to

- **owns:** none
- **owned-by:** none
- **joins:** [Background Worker](background-worker.md), [Vendor Runtimes](vendor-runtimes.md), [YouTube Page Overlay](../ui/youtube-overlay.md)
- **looks-like-but-is-not:** CrossPilot's own MV3 `manifest.json` in `../../../manifest.json`

## If you change this

- **Hits:** [Background Worker](background-worker.md) (permissions/CSP), [YouTube Page Overlay](../ui/youtube-overlay.md) (content script load order), [Direct Browser Download](../downloads/direct-browser-download.md) (`downloads` permission).
- **Does not hit:** [Flixmate Companion](../downloads/flixmate-companion.md) WebSocket protocol details.

## Surfaces

| Surface | Role |
|---|---|
| CrossPilot host | reads & emulates MV2 manifest |
| Chrome / browser | loads declared scripts & permissions |

## See

- Source: [manifest.json](../../../manifest.json)
