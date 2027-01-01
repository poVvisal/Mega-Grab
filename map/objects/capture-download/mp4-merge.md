---
type: object
cluster: capture-download
universe: live
status: verified
path: src/mp4-merge.js
anchor: "globalThis.__LGH_MP4_MERGE__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_MP4_MERGE__ consumed by src/engine.js for progressive video+audio MP4 merging"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase2.test.mjs"
last_verified: 2026-12-31
---

# Header-Splice MP4 Merger

Zero-dependency progressive MP4 video+audio header-splice merger (`src/mp4-merge.js`, exported as `globalThis.__LGH_MP4_MERGE__`).

## Why this shape

Platforms such as Reddit (`v.redd.it`) and single-file DASH serve separate progressive MP4 video and audio files rather than fragmented fMP4 segments. Splicing `trak` boxes and rewriting `stco`/`co64` offsets merges them cleanly with O(header) planning and automatic 64-bit `co64` promotion above 4 GiB.

## Shape & constraints

- Pure binary ISO BMFF manipulation (no DOM, no `chrome.*`).
- Exposes both `mergeMp4Buffers` (in-memory) and `planStreamingMp4Merge` (header-only plan).

## Connected to

- **owns:** `globalThis.__LGH_MP4_MERGE__` (`listBoxes`, `patchTrackBox`, `planStreamingMp4Merge`, `mergeMp4Buffers`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js`.

## See

- Source: `src/mp4-merge.js`
