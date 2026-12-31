---
type: object
cluster: capture-download
universe: live
status: verified
path: src/stream-utils.js
anchor: "globalThis.__LGH_UTILS__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_UTILS__ consumed at runtime by src/engine.js"
  - "filterAllowedHeaders allowlist governs which request headers cross lgh-proxy-stream"
does_not_hit:
  - src/muxer.js
  - src/ui.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Stream Utilities

Pure Tier 1 stream classification, track pairing, HLS variant grouping, size estimation, binary validation, and header allowlisting (`src/stream-utils.js`, exported as `window.__LGH_UTILS__`).

## Why this shape

Separating deterministic parsing and validation logic from DOM/network hooks keeps `src/engine.js` smaller and makes the utilities runnable under `globalThis.__LGH_UTILS__` in Node.js without `chrome.*` or DOM mocks.

## Shape & constraints

- Must remain strictly pure (no `chrome.*`, no DOM access, no side effects).
- Guarded by `if (typeof globalThis !== "undefined" && globalThis.__LGH_UTILS__) return;`.
- Owns `classifyManifest`, `classifyDirectMediaTrack`, `pairTracks` (200 ms video+audio window), HLS variant grouping, `HEAD` size math, HTML/XML rejection, PNG/JPEG segment wrapper stripping, and `filterAllowedHeaders`.
- Loaded ahead of `src/engine.js` by `src/background.js` (`REQUIRED_RUNTIME_FILES` in `scripts/build.mjs`).

## Connected to

- **owns:** `window.__LGH_UTILS__` API contract.
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (caller).
- **looks-like-but-is-not:** `src/muxer.js` (binary container muxing, not manifest/header utilities).

## Surfaces

| Surface | Role |
|---|---|
| `src/engine.js` | Reads `window.__LGH_UTILS__` helpers |
| Node.js verification | Can load directly via `globalThis.__LGH_UTILS__` |

## See

- Source: `src/stream-utils.js`
