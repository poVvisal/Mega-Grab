---
type: object
cluster: capture-download
universe: live
status: verified
path: src/dash.js
anchor: "globalThis.__LGH_DASH__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_DASH__ consumed by src/engine.js (handleCapturedManifestText, loadDashManifest)"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase2.test.mjs"
last_verified: 2026-12-31
---

# MPEG-DASH MPD Engine

Zero-dependency MPEG-DASH MPD XML parser, BaseURL resolver, and `sidx` box parser (`src/dash.js`, exported as `globalThis.__LGH_DASH__`).

## Why this shape

Pure JS XML and ISO BMFF `sidx` parsing works identically in browser `MAIN` world and Node.js unit tests without `DOMParser` or external dependencies.

## Shape & constraints

- Supports multi-period MPDs, BaseURL inheritance, `SegmentTemplate` (`$Number$`/`$Time$`), `SegmentTimeline` (including `r="-1"`), `SegmentList`, and `SegmentBase` + `sidx` v0/v1.
- Extracts video, audio, and subtitle tracks plus `<ContentProtection>` DRM status.

## Connected to

- **owns:** `globalThis.__LGH_DASH__` (`parseXml`, `parseIsoDuration`, `expandTemplate`, `parseSidxBox`, `parseMpd`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (`handleCapturedManifestText`, `loadDashManifest`).

## See

- Source: `src/dash.js`
