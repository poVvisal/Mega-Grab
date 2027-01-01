---
type: object
cluster: capture-download
universe: live
status: verified
path: src/shared/track-selector.js
anchor: "globalThis.__LGH_TRACKS__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_TRACKS__ consumed by src/engine.js for HLS/DASH variant selection"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase3.test.mjs"
last_verified: 2026-12-31
---

# Quality Rules & Track Selector

Ordered fallback track selector for multi-variant HLS/DASH video and audio streams (`src/shared/track-selector.js`, exported as `globalThis.__LGH_TRACKS__`).

## Why this shape

Separating deterministic resolution, codec (`avc`/`hevc`/`vp9`/`av1`), and audio language fallback rules with a strict never-skip invariant keeps variant selection predictable and testable in Node.js.

## Shape & constraints

- Pure JS (no DOM, no `chrome.*`).
- Never-skip invariant: always returns a track when the candidate list is non-empty.

## Connected to

- **owns:** `globalThis.__LGH_TRACKS__` (`DEFAULT_RULES`, `normalizeCodec`, `selectVideoTrack`, `selectAudioTrack`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js`.

## See

- Source: `src/shared/track-selector.js`
