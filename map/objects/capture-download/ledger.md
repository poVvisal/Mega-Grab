---
type: object
cluster: capture-download
universe: live
status: verified
path: src/shared/ledger.js
anchor: "globalThis.__LGH_LEDGER__ ="
public: true
depends_on: []
indirect_hits:
  - "IndexedDB receipts, checkpoints, and TTL cache consumed by src/background.js and src/engine.js"
  - "Typed event bus (MEDIA_FOUND, SEGMENT_DONE, SAVE_COMPLETE, DRM_DETECTED, LIVE_TICK)"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase3.test.mjs"
last_verified: 2026-12-31
---

# Download Ledger, Checkpoints & TTL Cache

IndexedDB-backed download ledger, cross-session resume checkpoints, expiring TTL cache, and typed event bus (`src/shared/ledger.js`, exported as `globalThis.__LGH_LEDGER__`).

## Why this shape

Keying receipts by `canonicalizeUrl(url)::variant` (stripping signed CDN query tokens) guarantees re-scans detect previously downloaded items even after token rotation, while JSON export/import makes archives portable across machines.

## Shape & constraints

- Uses IndexedDB (`mega-grab-ledger`) in browser/extension contexts with an automatic in-memory fallback for Node.js tests.
- Only complete, un-cancelled runs write receipts.

## Connected to

- **owns:** `globalThis.__LGH_LEDGER__` (`canonicalizeUrl`, `makeReceiptKey`, `createEventBus`, `createLedger`, `defaultLedger`).
- **owned-by:** Loaded by `src/background.js` (Chrome `importScripts`, Firefox `background.scripts`) and injected into `MAIN` world.
- **joins:** `src/background.js`, `src/engine.js`.

## See

- Source: `src/shared/ledger.js`
