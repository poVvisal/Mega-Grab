---
type: object
cluster: capture-download
universe: live
status: verified
path: src/shared/filename-template.js
anchor: "globalThis.__LGH_TEMPLATES__ ="
public: true
depends_on: []
indirect_hits:
  - "window.__LGH_TEMPLATES__ consumed by src/engine.js and src/popup.js for filename templates & empty-state diagnostics"
does_not_hit:
  - src/muxer.js
  - src/telegram/content.js
test_path: "tests/phase4.test.mjs"
last_verified: 2026-12-31
---

# Filename Templates & Empty-State Diagnostics

Archive-grade filename template renderer and actionable empty-state diagnostics (`src/shared/filename-template.js`, exported as `globalThis.__LGH_TEMPLATES__`).

## Why this shape

Pure JS template expansion (`{platform}/{author}/{title} [{quality}].{ext}`) with per-segment OS sanitization and empty-bracket cleanup guarantees collision-safe, traversal-proof filenames across Windows, macOS, and Linux.

## Shape & constraints

- Pure JS (no DOM, no `chrome.*`).
- Never allows `..` path traversal segments.

## Connected to

- **owns:** `globalThis.__LGH_TEMPLATES__` (`DEFAULT_TEMPLATE`, `sanitizeSegment`, `formatFilename`, `diagnoseEmptyState`).
- **owned-by:** Injected into `MAIN` world by `src/background.js`.
- **joins:** `src/engine.js`, `src/popup.js`.

## See

- Source: `src/shared/filename-template.js`
