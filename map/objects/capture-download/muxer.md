---
type: object
cluster: capture-download
universe: live
status: verified
path: src/muxer.js
anchor: "window.__LGH_MUXER__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_MUXER__ ({ remuxTsToMp4, muxFmp4Tracks }) called by src/engine.js"
  - "Controlled by lgh_settings.remuxMp4 toggle"
does_not_hit:
  - src/background.js
  - src/bridge.js
  - src/ui.js
  - src/popup.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Media Muxer

Zero-dependency in-browser MPEG-TS → ISO BMFF (`.mp4`) remuxer and fMP4 dual-track merger (`src/muxer.js`, exported as `window.__LGH_MUXER__`).

## Why this shape

Browser extensions cannot bundle native `ffmpeg` binaries without breaking portability and MV3 CSP rules. A self-contained JS muxer remuxes H.264/AVC + AAC/MP3 TS segments and merges separate fMP4 video/audio init+`.m4s` tracks cleanly in memory with zero external dependencies.

## Shape & constraints

- Guarded by `if (window.__LGH_MUXER__) return;`.
- Public API: `window.__LGH_MUXER__ = { remuxTsToMp4, muxFmp4Tracks }`.
- Must fail safely with `{ ok: false, reason }` (never throw unhandled errors) when streams contain unsupported codecs so `src/engine.js` can fall back to saving raw `.ts`.
- Over 1,500 lines — grep for `function remuxTsToMp4` or `function muxFmp4Tracks` before editing.

## Connected to

- **owns:** Pure binary MPEG-TS demuxing, ADTS/ID3 audio parsing, ISO BMFF box writer, fMP4 track merger.
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (sole caller).
- **looks-like-but-is-not:** `src/stream-utils.js` (manifest/header/magic-byte helpers, not container remuxing).

## Surfaces

| Surface | Role |
|---|---|
| `src/engine.js` | Calls `remuxTsToMp4` and `muxFmp4Tracks` at the end of segment downloads |

## See

- Source: `src/muxer.js`
