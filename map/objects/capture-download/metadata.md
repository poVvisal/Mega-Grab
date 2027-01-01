---
type: object
cluster: capture-download
universe: live
status: verified
path: src/shared/metadata.js
anchor: "globalThis.__LGH_META__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_META__ consumed by src/engine.js (saveMediaBlob) when lgh_settings.embedMetadata !== false"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase1.test.mjs"
last_verified: 2026-12-31
---

# Image Provenance Metadata Embedder

Zero-dependency JPEG EXIF/XMP and PNG `tEXt`/`iTXt` provenance metadata embedder (`src/shared/metadata.js`, adapted from `orphic` under MIT License, exported as `globalThis.__LGH_META__`).

## Why this shape

Archival image downloads lose origin context once saved to disk. Embedding redacted source URL, author, caption, and capture date directly inside JPEG APP1 (EXIF + XMP) and PNG text chunks preserves provenance with zero external dependencies.

## Shape & constraints

- Pure binary manipulation (no DOM, no `chrome.*`), runnable in `MAIN` world and Node.js.
- Redacts signed query parameters (`token`, `sig`, `oe`, `oh`, `X-Amz-*`, etc.) before writing.
- Recomputes IEEE CRC-32 for injected PNG `tEXt`/`iTXt` chunks before `IDAT`.

## Connected to

- **owns:** `globalThis.__LGH_META__` (`embedImageMetadata`, `redactUrl`, `crc32`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (`saveMediaBlob`).

## See

- Source: `src/shared/metadata.js`
