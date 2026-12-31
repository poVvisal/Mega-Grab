---
type: object
cluster: capture-download
universe: live
status: verified
path: src/embed-extractors.js
anchor: "globalThis.__LGH_EMBEDS__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_EMBEDS__ consumed by src/engine.js for iframe & third-party player extraction"
  - "Vimeo, PandaVideo, Wistia, BunnyCDN, Mux, and Cloudflare Stream config/DOM formats"
does_not_hit:
  - src/muxer.js
  - src/popup.js
  - src/telegram/content.js
test_path: "scripts/check.mjs"
last_verified: 2026-12-31
---

# Embed Extractors

Tier 2 iframe and embedded player extractors for Vimeo, PandaVideo, Wistia, BunnyCDN Stream, Mux, and Cloudflare Stream (`src/embed-extractors.js`, exported as `window.__LGH_EMBEDS__`).

## Why this shape

Hosted video players expose structured player config JSON or predictable iframe URLs that generic `fetch`/`XHR` sniffing can miss before playback starts. Isolating provider-specific heuristics here lets site-specific breakages be patched without touching the core streaming engine.

## Shape & constraints

- Guarded by `if (typeof globalThis !== "undefined" && globalThis.__LGH_EMBEDS__) return;`.
- Exports `extractVimeoConfigMedia`, `extractWistiaMediaJson`, `detectEmbedFromUrl`, `extractM3u8FromHtml`, and `scanDocumentForEmbeds`.
- Returns normalized media descriptors consumed by `registerEmbedMediaResult` in `src/engine.js`.
- Runs in all frames of allowlisted tabs so nested third-party player iframes are discovered directly.

## Connected to

- **owns:** `window.__LGH_EMBEDS__` provider extractors.
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js` (`registerEmbedMediaResult`), `src/courses/adapters.js` (course pages often host these embeds).
- **looks-like-but-is-not:** `src/courses/adapters.js` (handles LMS curriculum/attachments, not generic video hosts).

## Surfaces

| Surface | Role |
|---|---|
| `src/engine.js` | Calls `window.__LGH_EMBEDS__` during page/iframe scans |

## See

- Source: `src/embed-extractors.js`
