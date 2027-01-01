---
type: object
cluster: capture-download
universe: live
status: verified
path: src/shared/subtitles.js
anchor: "globalThis.__LGH_SUBS__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_SUBS__ consumed by src/engine.js (downloadAndSaveSubtitle)"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase3.test.mjs"
last_verified: 2026-12-31
---

# Subtitle Converter & SDH Stripper

Zero-dependency TTML/DFXP XML to WebVTT/SRT converter and hearing-impaired (SDH) cue cleaner (`src/shared/subtitles.js`, exported as `globalThis.__LGH_SUBS__`).

## Why this shape

Course platforms and DASH streams frequently serve TTML/DFXP XML captions using clock, offset, or tick timestamps. Converting them in pure JS to standard `.vtt`/`.srt` with optional SDH stripping (`[music]`, `(sighs)`, `SPEAKER:`) makes captions immediately usable in every media player.

## Shape & constraints

- Pure JS (no DOM, no `chrome.*`).
- Supports `HH:MM:SS.mmm`, `HH:MM:SS:ff`, `12.5s`, `500ms`, and `10000000t` timestamps.

## Connected to

- **owns:** `globalThis.__LGH_SUBS__` (`parseTtmlTime`, `parseTtml`, `cuesToVtt`, `cuesToSrt`, `convertTtml`, `stripSdhText`, `stripSdhFromSubtitleFile`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (`downloadAndSaveSubtitle`).

## See

- Source: `src/shared/subtitles.js`
